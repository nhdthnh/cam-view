'use strict';
// Hộp chọn thư mục của Windows, hiện trên cửa sổ CamView. Trả đường dẫn, hoặc '' nếu người dùng bấm Huỷ.
const { spawn } = require('child_process');
const CS = `
using System; using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class Dlg { }
[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IItem {
  void BindToHandler(IntPtr a, ref Guid b, ref Guid c, out IntPtr d); void GetParent(out IItem p); void GetDisplayName(uint k, [MarshalAs(UnmanagedType.LPWStr)] out string s); }
[ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDlg {
  [PreserveSig] int Show(IntPtr o); void SetFileTypes(uint n, IntPtr t); void SetFileTypeIndex(uint i); void GetFileTypeIndex(out uint i); void Advise(IntPtr e, out uint c); void Unadvise(uint c);
  void SetOptions(uint o); void GetOptions(out uint o); void SetDefaultFolder(IItem i); void SetFolder(IItem i); void GetFolder(out IItem i); void GetCurrentSelection(out IItem i);
  void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string s); void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string s); void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string s);
  void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string s); void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string s); void GetResult(out IItem i); }
public static class Pick {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHCreateItemFromParsingName(string p, IntPtr b, ref Guid g, out IItem i);
  public static string Run(string title, string ok, string start) {
    IntPtr owner = GetForegroundWindow(); var d = (IDlg)new Dlg(); uint o; d.GetOptions(out o); d.SetOptions(o | 0x20 | 0x40 | 0x800); d.SetTitle(title); d.SetOkButtonLabel(ok);
    IItem i; Guid g = typeof(IItem).GUID; if (start != "" && SHCreateItemFromParsingName(start, IntPtr.Zero, ref g, out i) == 0) d.SetFolder(i);
    int r = d.Show(owner); if (r == unchecked((int)0x800704C7)) return ""; Marshal.ThrowExceptionForHR(r); string s; d.GetResult(out i); i.GetDisplayName(0x80058000, out s); return s;
  }
}`;
// Nội dung đi qua đường nhập và biến môi trường, không ghép vào lệnh.
const PS = "$ErrorActionPreference='Stop';$c=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()));Add-Type -TypeDefinition $c;$r=[Pick]::Run($env:CV_TITLE,$env:CV_OK,$env:CV_START);[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($r))";
let open = false;
function pickDir(title, ok, start) {
  if (process.env.CAMVIEW_PICKDIR !== undefined) return Promise.resolve(process.env.CAMVIEW_PICKDIR); // chỉ dùng khi chạy thử
  if (open) return Promise.reject(new Error('Hộp chọn nơi lưu đang mở, hãy chọn ở đó')); open = true;
  return new Promise((yes, no) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', PS], { windowsHide: true, env: { ...process.env, CV_TITLE: title, CV_OK: ok, CV_START: start || '' } }); let o = '', er = '';
    p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (er += d)); p.on('error', no); p.stdin.on('error', () => {});
    p.on('close', (c) => (c ? no(new Error('Không mở được hộp chọn thư mục. ' + er.trim().split('\n')[0].slice(0, 200))) : yes(Buffer.from(o.trim(), 'base64').toString('utf8')))); p.stdin.end(Buffer.from(CS).toString('base64'));
  }).finally(() => { open = false; });
}
module.exports = { pickDir };
