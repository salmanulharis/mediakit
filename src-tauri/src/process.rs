//! Child processes: no shell, no console window, bounded output, and nothing left behind.
//! Every child joins one Job Object, so Windows ends them if MediaKit exits or crashes.
use std::{
    ffi::OsStr,
    io::{BufRead, BufReader, Read},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
    thread,
    time::Duration,
};

const STDERR_LIMIT: usize = 16 * 1024;

#[cfg(windows)]
mod reaper {
    use super::*;
    use std::os::windows::{io::AsRawHandle, process::CommandExt};
    use windows_sys::Win32::System::{JobObjects::*, Threading::*};

    struct Job(isize);
    static JOB: OnceLock<Job> = OnceLock::new();

    fn job() -> isize {
        JOB.get_or_init(|| unsafe {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                h,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of_val(&info) as u32,
            );
            Job(if h.is_null() || ok == 0 {
                0
            } else {
                h as isize
            })
        })
        .0
    }
    pub fn prepare(c: &mut Command) {
        // Below-normal priority keeps the rest of the computer responsive.
        c.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    /// Fails instead of running a process that could outlive the app.
    pub fn adopt(c: &Child) -> std::io::Result<()> {
        let j = job();
        if j == 0 || unsafe { AssignProcessToJobObject(j as _, c.as_raw_handle() as _) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
}
#[cfg(not(windows))]
mod reaper {
    use super::*;
    pub fn prepare(_: &mut Command) {}
    pub fn adopt(_: &Child) -> std::io::Result<()> {
        Ok(())
    }
}

/// Cancels the process that is currently running for one job or inspection.
#[derive(Default)]
pub struct Cancel {
    flag: AtomicBool,
    child: Mutex<Option<Child>>,
}
impl Cancel {
    pub fn cancel(&self) {
        self.flag.store(true, Ordering::SeqCst);
        self.kill();
    }
    pub fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::SeqCst)
    }
    fn kill(&self) {
        if let Some(c) = self.child.lock().unwrap().as_mut() {
            let _ = c.kill();
        }
    }
}

/// Keeps Windows from going to sleep until the calling thread ends. The screen may still turn off.
pub fn stay_awake() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Power::*;
        SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
    }
}

pub struct Finished {
    pub ok: bool,
    pub code: Option<i32>,
    pub stderr: String,
    pub timed_out: bool,
}

fn launch<S: AsRef<OsStr>>(
    exe: &Path,
    args: &[S],
    folder: Option<&Path>,
    cancel: &Cancel,
) -> std::io::Result<(std::process::ChildStdout, std::process::ChildStderr)> {
    let mut cmd = Command::new(exe);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // The AV1 encoder prints its settings as if they were errors unless told not to.
        .env("SVT_LOG", "1");
    if let Some(f) = folder {
        cmd.current_dir(f);
    }
    reaper::prepare(&mut cmd);
    // A program with a missing part then fails at once, instead of waiting behind a Windows message.
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Diagnostics::Debug::*;
        static QUIET: std::sync::Once = std::sync::Once::new();
        QUIET.call_once(|| unsafe {
            SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
        });
    }
    let mut child = cmd.spawn()?;
    if let Err(e) = reaper::adopt(&child) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(e);
    }
    let pipes = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
    *cancel.child.lock().unwrap() = Some(child);
    if cancel.is_cancelled() {
        cancel.kill(); // cancelled between the request and the start
    }
    Ok(pipes)
}

/// Runs to completion. `read` consumes stdout on this thread while stderr drains on another, so pipes never block.
fn run<S: AsRef<OsStr>>(
    exe: &Path,
    args: &[S],
    folder: Option<&Path>,
    cancel: &Arc<Cancel>,
    timeout: Option<Duration>,
    read: impl FnOnce(std::process::ChildStdout),
) -> std::io::Result<Finished> {
    let (out, err) = launch(exe, args, folder, cancel)?;
    let errors = thread::spawn(move || {
        let (mut r, mut tail, mut buf) = (err, Vec::new(), [0u8; 4096]);
        while let Ok(n) = r.read(&mut buf) {
            if n == 0 {
                break;
            }
            tail.extend_from_slice(&buf[..n]);
            if tail.len() > STDERR_LIMIT * 2 {
                tail.drain(..tail.len() - STDERR_LIMIT);
            }
        }
        String::from_utf8_lossy(&tail).trim().to_string()
    });
    let (done, wait) = mpsc::channel::<()>();
    let guard = timeout.map(|t| {
        let c = cancel.clone();
        thread::spawn(move || {
            let late = wait.recv_timeout(t) == Err(mpsc::RecvTimeoutError::Timeout);
            if late {
                c.kill();
            }
            late
        })
    });
    read(out);
    let stderr = errors.join().unwrap_or_default();
    let _ = done.send(());
    let timed_out = guard.is_some_and(|g| g.join().unwrap_or(false));
    let status = cancel
        .child
        .lock()
        .unwrap()
        .take()
        .map(|mut c| c.wait())
        .transpose()?;
    Ok(Finished {
        ok: status.is_some_and(|s| s.success()),
        code: status.and_then(|s| s.code()),
        stderr,
        timed_out,
    })
}

pub fn capture<S: AsRef<OsStr>>(
    exe: &Path,
    args: &[S],
    folder: Option<&Path>,
    cancel: &Arc<Cancel>,
    timeout: Duration,
    limit: u64,
) -> std::io::Result<(Vec<u8>, Finished)> {
    let mut data = Vec::new();
    let f = run(exe, args, folder, cancel, Some(timeout), |mut o| {
        let _ = o.by_ref().take(limit).read_to_end(&mut data);
        let _ = std::io::copy(&mut o, &mut std::io::sink());
    })?;
    Ok((data, f))
}

/// Hands over the output in blocks as it arrives.
pub fn bytes<S: AsRef<OsStr>>(
    exe: &Path,
    args: &[S],
    cancel: &Arc<Cancel>,
    mut each: impl FnMut(&[u8]),
) -> std::io::Result<Finished> {
    run(exe, args, None, cancel, None, |mut o| {
        let mut b = vec![0u8; 64 * 1024];
        while let Ok(n) = o.read(&mut b) {
            if n == 0 || cancel.is_cancelled() {
                break;
            }
            each(&b[..n]);
        }
    })
}

/// `folder` is where relative file names point.
pub fn lines<S: AsRef<OsStr>>(
    exe: &Path,
    args: &[S],
    folder: Option<&Path>,
    cancel: &Arc<Cancel>,
    mut each: impl FnMut(&str),
) -> std::io::Result<Finished> {
    run(exe, args, folder, cancel, None, |o| {
        for l in BufReader::new(o).lines().map_while(Result::ok) {
            each(&l);
        }
    })
}
