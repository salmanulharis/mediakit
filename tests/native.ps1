# Drives native windows that belong to one MediaKit process. Never touches windows of other processes.
param([int]$AppPid, [string]$Do, [string]$Text)
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class W {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, P p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  static string Class(IntPtr h) { var s = new StringBuilder(128); GetClassName(h, s, 128); return s.ToString(); }
  public static IntPtr Find(uint pid, string cls) { IntPtr r = IntPtr.Zero; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h) && Class(h) == cls) { r = h; return false; } return true; }, IntPtr.Zero); return r; }
  public static IntPtr Edit(IntPtr d) { IntPtr r = IntPtr.Zero; EnumChildWindows(d, (h, l) => { if (Class(h) == "Edit" && IsWindowVisible(h)) { int id = GetDlgCtrlID(h), up = GetDlgCtrlID(GetParent(h)); if (id == 1148 || id == 1152 || up == 1148 || id == 1001) { r = h; return false; } } return true; }, IntPtr.Zero); return r; }
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
}
'@
if ($Do -eq 'dialog') {
  for ($i = 0; $i -lt 150; $i++) {
    $d = [W]::Find($AppPid, '#32770')
    if ($d -ne [IntPtr]::Zero) { $e = [W]::Edit($d); if ($e -ne [IntPtr]::Zero) {
      Start-Sleep -Milliseconds 400
      # Replacing the selection tells the dialog that the text changed, which a save dialog needs.
      [void][W]::PostMessage($e, 0x00B1, [IntPtr]::Zero, [IntPtr](-1)); Start-Sleep -Milliseconds 100; [void][W]::SendMessage($e, 0x00C2, [IntPtr]1, $Text); Start-Sleep -Milliseconds 200
      # A folder dialog may first open the typed folder and needs a second press to choose it.
      for ($n = 0; $n -lt 5; $n++) { [void][W]::PostMessage($d, 0x0111, [IntPtr]1, [IntPtr]::Zero); Start-Sleep -Milliseconds 700; if ([W]::Find($AppPid, '#32770') -eq [IntPtr]::Zero) { 'ok'; exit 0 } }
      'dialog stayed open'; exit 1 } }
    Start-Sleep -Milliseconds 200
  }
  'no dialog'; exit 1
}
$w = [W]::Find($AppPid, 'Tauri Window')
if ($Do -eq 'restore') { [void][W]::ShowWindow($w, 9) }
"zoomed=$([W]::IsZoomed($w)) iconic=$([W]::IsIconic($w))"
