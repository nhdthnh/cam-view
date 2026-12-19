// Bộ cài đặt CamView và phần gỡ cài đặt (biên dịch với UNINST). Đóng gói bằng tools/build-setup.js.
// Chỉ cài cho tài khoản Windows đang dùng nên không cần quyền quản trị.
using System;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("CamView")]
[assembly: AssemblyProduct("CamView")]
[assembly: AssemblyCompany("ThanhNhuDinh")]
[assembly: AssemblyCopyright("Copyright © 2026 ThanhNhuDinh")]

static class App {
    public const string Exe = "CamView.exe", Unins = "Go cai dat CamView.exe", Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CamView", Origin = "http://127.0.0.1:8686", Author = "ThanhNhuDinh", Copyright = "Bản quyền © 2026 ThanhNhuDinh";
    static string In(Environment.SpecialFolder f) { return Path.Combine(Environment.GetFolderPath(f), "CamView.lnk"); }
    public static string Desktop { get { return In(Environment.SpecialFolder.DesktopDirectory); } }
    public static string Menu { get { return In(Environment.SpecialFolder.Programs); } }
    public static string Startup { get { return In(Environment.SpecialFolder.Startup); } }

    static string Call(string method, string path) {
        var q = (HttpWebRequest)WebRequest.Create(Origin + path); q.Proxy = null; q.Timeout = 3000; q.Method = method; q.Headers["Origin"] = Origin;
        if (method == "POST") { var b = Encoding.ASCII.GetBytes("{}"); using (var s = q.GetRequestStream()) s.Write(b, 0, b.Length); }
        using (var r = q.GetResponse()) using (var t = new StreamReader(r.GetResponseStream())) return t.ReadToEnd();
    }
    // null = không chạy
    public static string State() { try { string s = Call("GET", "/api/state"); return s.Contains("\"app\":\"camview\"") ? s : null; } catch { return null; } }
    public static bool AskQuit(IWin32Window w, bool silent) {
        string s = State(); if (s == null) return true;
        bool rec = !s.Contains("\"recording\":{}");
        if (silent) { if (rec) return false; }
        else if (MessageBox.Show(w, rec ? "CamView đang ghi hình. Tiếp tục sẽ dừng ghi và đóng CamView." : "CamView đang mở và sẽ được đóng lại để tiếp tục.", "CamView", MessageBoxButtons.OKCancel, rec ? MessageBoxIcon.Warning : MessageBoxIcon.Information) != DialogResult.OK) return false;
        try { Call("POST", "/api/quit"); } catch { }
        for (int i = 0; i < 40 && State() != null; i++) Thread.Sleep(500);
        return true;
    }
    // Tệp exe có thể còn bị giữ vài giây sau khi chương trình thoát.
    public static void Retry(Action a) { for (int i = 0; ; i++) { try { a(); return; } catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException) || i >= 12) throw; Thread.Sleep(500); } } }
    public static bool Same(string a, string b) { try { return string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase); } catch { return false; } }
}

static class Link {
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    interface IShellLinkW {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder f, int c, IntPtr d, uint g);
        void GetIDList(out IntPtr p); void SetIDList(IntPtr p);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int c); void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string s);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int c); void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string s);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int c); void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string s);
        void GetHotkey(out short k); void SetHotkey(short k); void GetShowCmd(out int c); void SetShowCmd(int c);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int c, out int i); void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string s, int i);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string s, uint r); void Resolve(IntPtr h, uint f); void SetPath([MarshalAs(UnmanagedType.LPWStr)] string s);
    }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
    interface IPersistFile { void GetClassID(out Guid g); [PreserveSig] int IsDirty(); void Load([MarshalAs(UnmanagedType.LPWStr)] string f, uint m); void Save([MarshalAs(UnmanagedType.LPWStr)] string f, bool r); void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string f); void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string f); }
    public static void Create(string lnk, string exe) {
        Directory.CreateDirectory(Path.GetDirectoryName(lnk));
        var l = (IShellLinkW)new ShellLink(); l.SetPath(exe); l.SetWorkingDirectory(Path.GetDirectoryName(exe)); l.SetDescription("Xem camera và đầu ghi"); l.SetIconLocation(exe, 0);
        ((IPersistFile)l).Save(lnk, true);
    }
    public static string Target(string lnk) { try { var l = (IShellLinkW)new ShellLink(); ((IPersistFile)l).Load(lnk, 0); var s = new StringBuilder(1024); l.GetPath(s, s.Capacity, IntPtr.Zero, 4); return s.ToString(); } catch { return ""; } }
    // Chỉ xoá shortcut của chính bản này.
    public static void Remove(string lnk, string exe) { if (File.Exists(lnk) && App.Same(Target(lnk), exe)) File.Delete(lnk); }
}

class Base : Form {
    protected Panel Body = new Panel { Location = new Point(0, 72), Size = new Size(520, 262) };
    protected Button Ok = new Button { Location = new Point(316, 348), Size = new Size(92, 28), FlatStyle = FlatStyle.System }, Cancel = new Button { Text = "Hủy", Location = new Point(416, 348), Size = new Size(88, 28), FlatStyle = FlatStyle.System };
    protected Label Head = new Label { Location = new Point(72, 14), Size = new Size(430, 24), Font = new Font("Segoe UI", 12.5f) }, Sub = new Label { Location = new Point(73, 41), Size = new Size(430, 20), ForeColor = Color.FromArgb(90, 90, 90) };
    protected ProgressBar Bar = new ProgressBar { Location = new Point(24, 48), Size = new Size(472, 18), Visible = false };
    protected Label Step = new Label { Location = new Point(21, 22), Size = new Size(475, 20), Visible = false };
    protected Label Text2 = new Label { Location = new Point(21, 20), Size = new Size(475, 110), Visible = false };
    protected bool Busy, Done;
    protected Base(string title) {
        SuspendLayout(); AutoScaleDimensions = new SizeF(96, 96); AutoScaleMode = AutoScaleMode.Dpi; Font = new Font("Segoe UI", 9f);
        Text = title; ClientSize = new Size(520, 388); FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen; BackColor = SystemColors.Control;
        Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        var top = new Panel { Size = new Size(520, 72), BackColor = Color.White };
        top.Controls.Add(new PictureBox { Image = Icon.ToBitmap(), Location = new Point(24, 20), Size = new Size(32, 32), SizeMode = PictureBoxSizeMode.Zoom }); top.Controls.Add(Head); top.Controls.Add(Sub);
        Body.Controls.AddRange(new Control[] { Bar, Step, Text2 }); var credit = new Label { Text = "© ThanhNhuDinh", Location = new Point(22, 355), AutoSize = true, ForeColor = Color.FromArgb(140, 140, 140), Font = new Font("Segoe UI", 7.5f) };
        Controls.AddRange(new Control[] { top, Body, Ok, Cancel, credit });
        AcceptButton = Ok; CancelButton = Cancel; Cancel.Click += (s, e) => Close(); FormClosing += (s, e) => { if (Busy) e.Cancel = true; };
    }
    protected void Say(string head, string sub) { Head.Text = head; Sub.Text = sub; }
    protected void Report(string text, int pct) { if (InvokeRequired) { Invoke((Action)(() => Report(text, pct))); return; } Step.Text = text; Bar.Value = pct; }
    protected void Only(params Control[] show) { foreach (Control c in Body.Controls) c.Visible = Array.IndexOf(show, c) >= 0; }
    protected void Work(Action job, Action ok, Action fail) {
        Busy = true; Ok.Enabled = Cancel.Enabled = false; Only(Bar, Step);
        new Thread(() => {
            Exception err = null; try { job(); } catch (Exception e) { err = e; }
            Invoke((Action)(() => { Busy = false; Ok.Enabled = Cancel.Enabled = true; if (err == null) { ok(); return; } fail(); MessageBox.Show(this, err.Message, "CamView", MessageBoxButtons.OK, MessageBoxIcon.Error); }));
        }) { IsBackground = true }.Start();
    }
    protected void Finish(string head, string text) { Done = true; Say(head, ""); Text2.Text = text; Only(Text2); Cancel.Visible = false; Ok.Location = Cancel.Location; Ok.Text = "Đóng"; }
}

#if UNINST
class Remover : Base {
    readonly string dir; readonly CheckBox wipe = new CheckBox { Location = new Point(24, 92), Size = new Size(472, 22) };
    Remover(string d) : base("Gỡ cài đặt CamView") {
        dir = d; Say("Gỡ CamView khỏi máy này", dir); Ok.Text = "Gỡ cài đặt";
        string data = Path.Combine(dir, "data"); int n = 0; long size = 0;
        try { foreach (var f in new DirectoryInfo(Path.Combine(data, "media")).GetFiles()) { n++; size += f.Length; } } catch { }
        Text2.Size = new Size(475, 64); Text2.Visible = true;
        Text2.Text = "Chương trình và các shortcut sẽ được xóa. Đăng nhập đã lưu, video, ảnh chụp và bản sao lưu cấu hình được giữ lại, trừ khi bạn đánh dấu ô dưới đây.";
        wipe.Text = "Xóa luôn dữ liệu của tôi" + (n > 0 ? " (có " + n + " video và ảnh, " + (size / 1048576) + " MB), không lấy lại được" : ", không lấy lại được"); wipe.Visible = Directory.Exists(data);
        Body.Controls.Add(wipe); ResumeLayout(true);
        Ok.Click += (s, e) => {
            if (Done) { Close(); return; } if (!App.AskQuit(this, false)) return; bool w = wipe.Checked;
            Work(() => Run(dir, w, Report), () => Finish("Đã gỡ CamView", Directory.Exists(data) ? "Dữ liệu của bạn vẫn còn trong:\r\n" + data : "Không còn dữ liệu nào của CamView trong thư mục cài đặt."), () => Only(Text2, wipe));
        };
    }
    static void Run(string dir, bool wipe, Action<string, int> say) {
        string exe = Path.Combine(dir, App.Exe), data = Path.Combine(dir, "data"); say("Đang xóa chương trình...", 20);
        App.Retry(() => File.Delete(exe)); say("Đang xóa shortcut...", 50);
        foreach (var l in new[] { App.Desktop, App.Menu, App.Startup }) Link.Remove(l, exe);
        say("Đang dọn dữ liệu...", 70);
        string gone = wipe ? data : Path.Combine(data, "window"); // window: bộ nhớ tạm của cửa sổ
        try { App.Retry(() => { if (Directory.Exists(gone)) Directory.Delete(gone, true); }); } catch { if (wipe) throw new Exception("Chưa xóa hết dữ liệu. Hãy đóng cửa sổ CamView rồi thử lại."); }
        App.Retry(() => File.Delete(Path.Combine(dir, App.Unins)));
        using (var k = Registry.CurrentUser.OpenSubKey(App.Key)) if (k == null || !App.Same((string)k.GetValue("InstallLocation", ""), dir)) dir = null;
        if (dir != null) Registry.CurrentUser.DeleteSubKeyTree(App.Key, false);
        string root = Path.GetDirectoryName(exe); try { if (Directory.Exists(data)) Directory.Delete(data); } catch { } try { Directory.Delete(root); } catch { } // chỉ xoá được khi đã trống
        say("Xong", 100);
    }
    [STAThread] static int Main(string[] a) {
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        bool silent = Array.IndexOf(a, "/S") >= 0, wipe = Array.IndexOf(a, "/DATA") >= 0; string self = Assembly.GetExecutingAssembly().Location, dir = Path.GetDirectoryName(self);
        foreach (var x in a) if (x.StartsWith("/FROM=")) dir = x.Substring(6);
        bool moved = Array.Exists(a, x => x.StartsWith("/FROM="));
        if (!File.Exists(Path.Combine(dir, App.Unins))) { if (!silent) MessageBox.Show("Không thấy bản CamView đã cài trong " + dir, "CamView"); return 1; }
        // Chạy từ bản sao tạm để xoá được chính tệp gỡ cài đặt.
        if (!moved) {
            string t = Path.Combine(Path.GetTempPath(), "CamView-go-cai-dat.exe"); File.Copy(self, t, true);
            var p = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(t, "\"/FROM=" + dir + "\"" + (silent ? " /S" : "") + (wipe ? " /DATA" : "")) { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
            return 0;
        }
        if (!silent) { Application.Run(new Remover(dir)); return 0; }
        if (!App.AskQuit(null, true)) return 2; try { Run(dir, wipe, (s, n) => { }); return 0; } catch { return 1; }
    }
}
#else
class Opt { public string Dir; public bool Desktop = true, Menu = true, Auto, Keep = true; }

class Installer : Base {
    readonly TextBox path = new TextBox { Location = new Point(24, 40), Size = new Size(376, 24) };
    readonly CheckBox desk = Box("Tạo shortcut ngoài màn hình Desktop", 104, true), menu = Box("Thêm vào menu Start", 130, true), auto = Box("Tự mở CamView khi bật máy", 156, false), keep = Box("Dùng lại đăng nhập và bản sao lưu cấu hình của bản đang có", 182, true), run = Box("Mở CamView ngay", 140, true);
    static CheckBox Box(string t, int y, bool on) { return new CheckBox { Text = t, Location = new Point(24, y), Size = new Size(472, 22), Checked = on }; }
    static string Old { get { return Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location), "data"); } }
    static string Installed { get { try { using (var k = Registry.CurrentUser.OpenSubKey(App.Key)) if (k != null) return (string)k.GetValue("InstallLocation"); } catch { } return File.Exists(Path.Combine(Usual, App.Exe)) ? Usual : null; } }
    static string Usual { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "CamView"); } }
    static string DefaultDir { get { return Installed ?? Usual; } }

    public Installer() : base("Cài đặt CamView") {
        bool again = Installed != null; string dir = DefaultDir, exe = Path.Combine(dir, App.Exe);
        Say(again ? "Cập nhật CamView" : "Cài đặt CamView", "Phiên bản " + Application.ProductVersion + ", cài cho tài khoản Windows này"); Ok.Text = again ? "Cập nhật" : "Cài đặt"; path.Text = dir;
        if (again) { desk.Checked = App.Same(Link.Target(App.Desktop), exe); menu.Checked = App.Same(Link.Target(App.Menu), exe); auto.Checked = App.Same(Link.Target(App.Startup), exe); }
        bool old = File.Exists(Path.Combine(Old, "config.json")) && !File.Exists(Path.Combine(dir, "data", "config.json")); keep.Checked = old;
        var l1 = new Label { Text = "Thư mục cài đặt (cần khoảng 100 MB, cộng thêm chỗ cho video nếu ghi hình)", Location = new Point(21, 18), Size = new Size(475, 18) }; var l2 = new Label { Text = "Tùy chọn", Location = new Point(21, 82), Size = new Size(475, 18) };
        var pick = new Button { Text = "Chọn...", Location = new Point(408, 38), Size = new Size(88, 27), FlatStyle = FlatStyle.System };
        pick.Click += (s, e) => { using (var d = new FolderBrowserDialog { Description = "Chọn nơi cài CamView" }) if (d.ShowDialog(this) == DialogResult.OK) path.Text = App.Same(Path.GetFileName(d.SelectedPath.TrimEnd('\\')) + "x", "CamViewx") ? d.SelectedPath : Path.Combine(d.SelectedPath, "CamView"); };
        var page = new System.Collections.Generic.List<Control> { l1, path, pick, l2, desk, menu, auto }; if (old) page.Add(keep);
        Body.Controls.AddRange(page.ToArray()); run.Visible = false; Body.Controls.Add(run); ResumeLayout(true);
        Ok.Click += (s, e) => {
            if (Done) { string x = Path.Combine(path.Text, App.Exe); if (run.Checked) System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(x) { WorkingDirectory = path.Text }); Close(); return; }
            var o = new Opt { Dir = path.Text, Desktop = desk.Checked, Menu = menu.Checked, Auto = auto.Checked, Keep = keep.Checked };
            try { Check(o); } catch (Exception x) { MessageBox.Show(this, x.Message, "CamView", MessageBoxButtons.OK, MessageBoxIcon.Warning); return; }
            path.Text = o.Dir; if (!App.AskQuit(this, false)) return;
            Work(() => Run(o, Report), () => { Finish(again ? "Đã cập nhật CamView" : "Đã cài CamView", "Mở CamView từ " + (o.Desktop ? "biểu tượng ngoài Desktop" : o.Menu ? "menu Start" : "thư mục cài đặt") + ".\r\n\r\nMuốn gỡ: vào Cài đặt Windows, Ứng dụng, Ứng dụng đã cài đặt, chọn CamView."); run.Visible = true; }, () => Only(page.ToArray()));
        };
    }
    static void Check(Opt o) {
        string d; try { d = Path.GetFullPath(Environment.ExpandEnvironmentVariables(o.Dir.Trim().Trim('"'))).TrimEnd('\\'); if (!System.Text.RegularExpressions.Regex.IsMatch(o.Dir.Trim().Trim('"'), @"^([A-Za-z]:\\|\\\\|%)")) throw new Exception(); } catch { throw new Exception("Đường dẫn thư mục cài đặt không hợp lệ."); }
        if (d.Length < 4) throw new Exception("Hãy chọn một thư mục, không cài thẳng vào gốc ổ đĩa.");
        try { Directory.CreateDirectory(d); string t = Path.Combine(d, "thu-ghi.tmp"); File.WriteAllText(t, ""); File.Delete(t); } catch { throw new Exception("Không ghi được vào thư mục này. Hãy chọn thư mục khác, ví dụ thư mục mặc định."); }
        o.Dir = d;
    }
    static Stream Res(string n) { return Assembly.GetExecutingAssembly().GetManifestResourceStream(n); }
    static void Run(Opt o, Action<string, int> say) {
        string exe = Path.Combine(o.Dir, App.Exe), tmp = exe + ".moi", un = Path.Combine(o.Dir, App.Unins); long size;
        say("Đang chép CamView.exe...", 0);
        using (var r = Res("app.gz")) {
            var tail = new byte[4]; r.Seek(-4, SeekOrigin.End); r.Read(tail, 0, 4); size = BitConverter.ToUInt32(tail, 0); r.Position = 0;
            using (var z = new GZipStream(r, CompressionMode.Decompress)) using (var w = File.Create(tmp)) { var b = new byte[1 << 20]; int n; long got = 0; while ((n = z.Read(b, 0, b.Length)) > 0) { w.Write(b, 0, n); got += n; say("Đang chép CamView.exe...", (int)(got * 85 / size)); } if (got != size) throw new Exception("Bộ cài bị hỏng, hãy chép lại file cài đặt."); }
        }
        try { App.Retry(() => { File.Delete(exe); File.Move(tmp, exe); }); } catch { try { File.Delete(tmp); } catch { } throw new Exception("Không thay được CamView.exe. Hãy thoát CamView rồi thử lại."); }
        using (var r = Res("unins.exe")) using (var w = File.Create(un)) r.CopyTo(w);
        string data = Path.Combine(o.Dir, "data"), cfg = Path.Combine(Old, "config.json"); Directory.CreateDirectory(data);
        if (o.Keep && File.Exists(cfg) && !File.Exists(Path.Combine(data, "config.json"))) {
            say("Đang chép đăng nhập đã lưu...", 88); File.Copy(cfg, Path.Combine(data, "config.json")); string b = Path.Combine(Old, "sao-luu-cau-hinh"); if (Directory.Exists(b)) CopyAll(b, Path.Combine(data, "sao-luu-cau-hinh"));
        }
        say("Đang tạo shortcut...", 92);
        Put(App.Desktop, exe, o.Desktop); Put(App.Menu, exe, o.Menu); Put(App.Startup, exe, o.Auto);
        using (var k = Registry.CurrentUser.CreateSubKey(App.Key)) {
            k.SetValue("DisplayName", "CamView"); k.SetValue("DisplayVersion", Application.ProductVersion); k.SetValue("Publisher", App.Author); k.SetValue("Contact", App.Author); k.SetValue("Comments", "CamView - " + App.Copyright); k.SetValue("RegOwner", App.Author); k.SetValue("DisplayIcon", exe); k.SetValue("InstallLocation", o.Dir);
            k.SetValue("UninstallString", "\"" + un + "\""); k.SetValue("QuietUninstallString", "\"" + un + "\" /S"); k.SetValue("EstimatedSize", (int)(size / 1024), RegistryValueKind.DWord); k.SetValue("NoModify", 1, RegistryValueKind.DWord); k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
        say("Xong", 100);
    }
    static void Put(string lnk, string exe, bool on) { if (on) Link.Create(lnk, exe); else Link.Remove(lnk, exe); }
    static void CopyAll(string a, string b) { Directory.CreateDirectory(b); foreach (var f in Directory.GetFiles(a)) File.Copy(f, Path.Combine(b, Path.GetFileName(f)), true); foreach (var d in Directory.GetDirectories(a)) CopyAll(d, Path.Combine(b, Path.GetFileName(d))); }

    // Cài không hỏi: /S [/D=thư mục] [/NODESKTOP] [/NOSTART] [/AUTO] [/UPDATE] [/RUN]
    [STAThread] static int Main(string[] a) {
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        if (Array.IndexOf(a, "/S") < 0) { Application.Run(new Installer()); return 0; }
        var o = new Opt { Dir = DefaultDir, Desktop = Array.IndexOf(a, "/NODESKTOP") < 0, Menu = Array.IndexOf(a, "/NOSTART") < 0, Auto = Array.IndexOf(a, "/AUTO") >= 0 }; foreach (var x in a) if (x.StartsWith("/D=")) o.Dir = x.Substring(3);
        // /UPDATE: CamView tự gọi khi cập nhật. Cài vào đúng chỗ cũ, giữ nguyên shortcut, chờ CamView thoát. /RUN: xong thì mở lại CamView.
        bool upd = Array.IndexOf(a, "/UPDATE") >= 0, start = Array.IndexOf(a, "/RUN") >= 0;
        if (upd) { string exe = Path.Combine(o.Dir, App.Exe); o.Desktop = App.Same(Link.Target(App.Desktop), exe); o.Menu = App.Same(Link.Target(App.Menu), exe); o.Auto = App.Same(Link.Target(App.Startup), exe); o.Keep = false; }
        int code = 0;
        try { Check(o); if (upd) { for (int i = 0; i < 60 && App.State() != null; i++) Thread.Sleep(500); if (App.State() != null) code = 2; } else if (!App.AskQuit(null, true)) code = 2; if (code == 0) Run(o, (s, n) => { }); } catch { code = 1; }
        string app = Path.Combine(o.Dir, App.Exe); if (start && File.Exists(app)) try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(app) { WorkingDirectory = o.Dir }); } catch { }
        return code;
    }
}
#endif
