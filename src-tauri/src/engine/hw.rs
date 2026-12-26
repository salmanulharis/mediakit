//! Finds out which graphics encoders really work. FFmpeg lists encoders it was built with, not ones this
//! computer can run, so each candidate encodes half a second of generated video. Decoding always stays on the CPU.
use super::Engine;
use crate::process::{capture, Cancel};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, sync::Arc, time::Duration};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hardware {
    /// Encoder name, such as `hevc_amf`.
    pub id: String,
    /// `amf`, `nvenc` or `qsv`.
    pub api: String,
    pub family: String,
    pub works: bool,
    pub ten_bit: bool,
}
#[derive(Serialize, Deserialize)]
struct Cache {
    key: String,
    list: Vec<Hardware>,
}

/// Names and driver versions of the display adapters.
#[cfg(windows)]
fn adapters() -> Vec<(String, String)> {
    use windows_sys::Win32::System::Registry::*;
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let read = |n: u32, value: &str| {
        let key = wide(&format!(
            r"SYSTEM\CurrentControlSet\Control\Class\{{4d36e968-e325-11ce-bfc1-08002be10318}}\{n:04}"
        ));
        let mut buf = [0u16; 256];
        let mut len = std::mem::size_of_val(&buf) as u32;
        let r = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                key.as_ptr(),
                wide(value).as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                buf.as_mut_ptr().cast(),
                &mut len,
            )
        };
        (r == 0).then(|| {
            String::from_utf16_lossy(&buf[..len as usize / 2])
                .trim_end_matches('\0')
                .to_string()
        })
    };
    (0..12)
        .filter_map(|n| {
            Some((
                read(n, "DriverDesc")?,
                read(n, "DriverVersion").unwrap_or_default(),
            ))
        })
        .collect()
}
#[cfg(not(windows))]
fn adapters() -> Vec<(String, String)> {
    vec![]
}

fn try_encoder(e: &Engine, id: &str, pix: &str) -> bool {
    let filter = format!("format={pix}");
    let args = [
        "-v",
        "error",
        "-nostdin",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=640x360:r=30:d=0.5",
        "-vf",
        &filter,
        "-c:v",
        id,
        "-f",
        "null",
        "-",
    ];
    capture(
        &e.ffmpeg,
        &args,
        None,
        &Arc::new(Cancel::default()),
        Duration::from_secs(20),
        1 << 16,
    )
    .is_ok_and(|(_, f)| f.ok && !f.timed_out)
}

/// Checked once per engine, adapter and driver, then remembered on disk.
pub fn detect(e: &Engine, cache: &Path) -> Vec<Hardware> {
    let found = adapters();
    let key = format!("{}|{found:?}", e.stamp);
    if let Some(c) = fs::read(cache)
        .ok()
        .and_then(|b| serde_json::from_slice::<Cache>(&b).ok())
        .filter(|c| c.key == key)
    {
        return c.list;
    }
    let mut list = vec![];
    for (api, names) in [
        ("amf", &["AMD", "Radeon"][..]),
        ("nvenc", &["NVIDIA"]),
        ("qsv", &["Intel"]),
    ] {
        if !found
            .iter()
            .any(|(n, _)| names.iter().any(|x| n.contains(x)))
        {
            continue;
        }
        for family in ["h264", "hevc", "av1"] {
            let id = format!("{family}_{api}");
            if !e.encoders.contains(&id) {
                continue;
            }
            let works = try_encoder(e, &id, "nv12");
            let ten_bit = works && family != "h264" && try_encoder(e, &id, "p010le");
            list.push(Hardware {
                id,
                api: api.into(),
                family: family.into(),
                works,
                ten_bit,
            });
        }
    }
    let _ = fs::write(
        cache,
        serde_json::to_vec(&Cache {
            key,
            list: list.clone(),
        })
        .unwrap_or_default(),
    );
    list
}
