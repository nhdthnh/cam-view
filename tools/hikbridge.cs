// Cầu nối tới đầu ghi Hikvision qua cổng riêng (8000), dùng thư viện HCNetSDK có sẵn trong iVMS-4200 trên máy.
// hikbridge.exe <thư mục HCNetSDK>. Lệnh vào stdin, mỗi dòng các ô cách nhau bằng tab, chữ mã hoá base64.
// Ra stdout từng gói: loại (1 byte), số (4), độ dài (4), nội dung. Loại 0: trả lời, 1: dữ liệu hình, 2: hết hoặc lỗi.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Bridge {
  const string SDK = "HCNetSDK.dll";
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void DataProc(int handle, uint type, IntPtr buf, uint size, IntPtr user);
  [StructLayout(LayoutKind.Sequential)] struct Preview {
    public int channel; public uint streamType, linkMode; public IntPtr hwnd; public uint blocked, passback; public byte previewMode;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)] public byte[] streamId; public byte proto, res1, coding; public uint bufNum; public byte npq, metaData, dataType;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 213)] public byte[] res;
  }
  [StructLayout(LayoutKind.Sequential)] struct Time { public uint y, mo, d, h, mi, s; }
  [StructLayout(LayoutKind.Sequential)] struct XmlIn { public uint size; public IntPtr url; public uint urlLen; public IntPtr inBuf; public uint inLen, timeout; [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)] public byte[] res; }
  [StructLayout(LayoutKind.Sequential)] struct XmlOut { public uint size; public IntPtr outBuf; public uint outLen, got; public IntPtr status; public uint statusLen; [MarshalAs(UnmanagedType.ByValArray, SizeConst = 32)] public byte[] res; }
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool SetDllDirectory(string d);
  [DllImport(SDK)] static extern bool NET_DVR_SetSDKInitCfg(int type, byte[] data);
  [DllImport(SDK)] static extern bool NET_DVR_Init();
  [DllImport(SDK)] static extern bool NET_DVR_Cleanup();
  [DllImport(SDK)] static extern uint NET_DVR_GetLastError();
  [DllImport(SDK)] static extern uint NET_DVR_GetSDKBuildVersion();
  [DllImport(SDK)] static extern bool NET_DVR_SetConnectTime(uint ms, uint tries);
  [DllImport(SDK)] static extern bool NET_DVR_SetReconnect(uint ms, bool on);
  [DllImport(SDK)] static extern int NET_DVR_Login_V30(byte[] ip, ushort port, byte[] user, byte[] pass, byte[] info);
  [DllImport(SDK)] static extern bool NET_DVR_Logout(int user);
  [DllImport(SDK)] static extern int NET_DVR_RealPlay_V40(int user, ref Preview p, DataProc cb, IntPtr data);
  [DllImport(SDK)] static extern bool NET_DVR_StopRealPlay(int h);
  [DllImport(SDK)] static extern int NET_DVR_PlayBackByTime(int user, int channel, ref Time a, ref Time b, IntPtr hwnd);
  [DllImport(SDK)] static extern bool NET_DVR_SetPlayDataCallBack_V40(int h, DataProc cb, IntPtr data);
  [DllImport(SDK)] static extern bool NET_DVR_PlayBackControl_V40(int h, uint code, IntPtr a, uint al, IntPtr b, IntPtr bl);
  [DllImport(SDK)] static extern bool NET_DVR_StopPlayBack(int h);
  [DllImport(SDK)] static extern bool NET_DVR_STDXMLConfig(int user, ref XmlIn i, ref XmlOut o);

  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate void VoiceProc(int handle, IntPtr buf, uint size, byte flag, IntPtr user);
  [DllImport(SDK)] static extern bool NET_DVR_PTZControlWithSpeed_Other(int user, int channel, uint cmd, uint stop, uint speed);
  [DllImport(SDK)] static extern bool NET_DVR_PTZPreset_Other(int user, int channel, uint cmd, uint index);
  [DllImport(SDK)] static extern bool NET_DVR_GetCurrentAudioCompress(int user, byte[] info);
  [DllImport(SDK)] static extern int NET_DVR_StartVoiceCom_MR_V30(int user, uint channel, VoiceProc cb, IntPtr data);
  [DllImport(SDK)] static extern bool NET_DVR_VoiceComSendData(int h, byte[] data, uint size);
  [DllImport(SDK)] static extern bool NET_DVR_StopVoiceCom(int h);

  class Play { public int id, handle = -1; public bool back, talk, stopped; public DataProc cb; public VoiceProc voice; }
  static readonly Dictionary<int, Play> plays = new Dictionary<int, Play>();
  static readonly Stream stdout = Console.OpenStandardOutput();
  static int login = -1;

  static void Send(byte type, int id, byte[] d) {
    var h = new byte[9]; h[0] = type; BitConverter.GetBytes(id).CopyTo(h, 1); BitConverter.GetBytes(d.Length).CopyTo(h, 5);
    try { lock (stdout) { stdout.Write(h, 0, 9); stdout.Write(d, 0, d.Length); stdout.Flush(); } } catch { Environment.Exit(0); }
  }
  static void Say(byte type, int id, string s) { Send(type, id, Encoding.UTF8.GetBytes(s)); }
  static void Fail(byte type, int id) { Say(type, id, "ERR " + NET_DVR_GetLastError()); }
  static string Text(string b64) { return Encoding.UTF8.GetString(Convert.FromBase64String(b64)); }
  static byte[] Z(string s) { return Encoding.UTF8.GetBytes(s + "\0"); }
  static byte[] Fixed(string s, int n) { var b = new byte[n]; var t = Encoding.Default.GetBytes(s); Array.Copy(t, b, Math.Min(t.Length, n - 1)); return b; }

  static void Login(int id, string host, ushort port, string user, string pass) {
    IPAddress ip; if (!IPAddress.TryParse(host, out ip)) { try { ip = Array.Find(Dns.GetHostAddresses(host), a => a.AddressFamily == AddressFamily.InterNetwork); } catch { } if (ip == null) { Say(0, id, "ERR 7"); return; } }
    var info = new byte[1024]; login = NET_DVR_Login_V30(Z(ip.ToString()), port, Z(user), Z(pass), info); if (login < 0) { Fail(0, id); return; }
    // số kênh analog, kênh analog đầu, số kênh IP, kênh IP đầu, mã loại máy, số sê-ri
    Say(0, id, "OK " + info[52] + " " + info[53] + " " + (info[55] + info[68] * 256) + " " + info[66] + " " + BitConverter.ToUInt16(info, 62) + " " + Encoding.ASCII.GetString(info, 0, 48).TrimEnd('\0').Replace(' ', '_') + " " + info[67]); // ô cuối: kênh nói đầu tiên của camera IP
  }
  static void Xml(int id, string url, string body) {
    const int MAX = 2 << 20; var u = Encoding.UTF8.GetBytes(url + "\r\n"); var w = Encoding.UTF8.GetBytes(body); IntPtr pw = Marshal.AllocHGlobal(w.Length + 1); Marshal.Copy(w, 0, pw, w.Length); Marshal.WriteByte(pw, w.Length, 0); IntPtr pu = Marshal.AllocHGlobal(u.Length + 1), po = Marshal.AllocHGlobal(MAX), ps = Marshal.AllocHGlobal(16384);
    try {
      Marshal.Copy(u, 0, pu, u.Length); Marshal.WriteByte(pu, u.Length, 0);
      var i = new XmlIn { url = pu, urlLen = (uint)u.Length, inBuf = w.Length > 0 ? pw : IntPtr.Zero, inLen = (uint)w.Length, timeout = 8000, res = new byte[32] }; i.size = (uint)Marshal.SizeOf(i); var o = new XmlOut { outBuf = po, outLen = MAX, status = ps, statusLen = 16384, res = new byte[32] }; o.size = (uint)Marshal.SizeOf(o);
      if (!NET_DVR_STDXMLConfig(login, ref i, ref o)) { Fail(0, id); return; }
      var r = new byte[Math.Min(o.got, MAX)]; Marshal.Copy(po, r, 0, r.Length); var ok = new byte[3 + r.Length]; ok[0] = (byte)'O'; ok[1] = (byte)'K'; ok[2] = (byte)' '; r.CopyTo(ok, 3); Send(0, id, ok);
    } finally { Marshal.FreeHGlobal(pw); Marshal.FreeHGlobal(pu); Marshal.FreeHGlobal(po); Marshal.FreeHGlobal(ps); }
  }
  static DataProc Pump(Play p) {
    return (h, type, buf, size, user) => {
      if (p.stopped) return; if (p.back && type == 100) { Say(2, p.id, "END"); return; } if ((type != 1 && type != 2) || size == 0) return;
      var d = new byte[size]; Marshal.Copy(buf, d, 0, (int)size); Send(1, p.id, d);
    };
  }
  static Time At(string s) { var t = s.Split(','); return new Time { y = uint.Parse(t[0]), mo = uint.Parse(t[1]), d = uint.Parse(t[2]), h = uint.Parse(t[3]), mi = uint.Parse(t[4]), s = uint.Parse(t[5]) }; }
  static void Open(Play p, string[] a) {
    p.cb = Pump(p); int ch = int.Parse(a[2]);
    if (!p.back) {
      var v = new Preview { channel = ch, streamType = uint.Parse(a[3]), linkMode = 0, blocked = 1, streamId = new byte[32], res = new byte[213], bufNum = 1 };
      p.handle = NET_DVR_RealPlay_V40(login, ref v, p.cb, IntPtr.Zero); if (p.handle < 0) { Fail(2, p.id); return; }
    } else {
      Time x = At(a[3]), y = At(a[4]); p.handle = NET_DVR_PlayBackByTime(login, ch, ref x, ref y, IntPtr.Zero); if (p.handle < 0) { Fail(2, p.id); return; }
      if (!NET_DVR_SetPlayDataCallBack_V40(p.handle, p.cb, IntPtr.Zero) || !NET_DVR_PlayBackControl_V40(p.handle, 1, IntPtr.Zero, 0, IntPtr.Zero, IntPtr.Zero)) { Fail(2, p.id); p.stopped = true; }
    }
    if (p.stopped) Shut(p);
  }
  // Đường nói tới camera. Trả chữ U hoặc A là chuẩn G.711 camera đang nhận.
  static void Talk(Play p, uint chan) {
    var c = new byte[64]; bool known = NET_DVR_GetCurrentAudioCompress(login, c); if (known && c[0] != 1 && c[0] != 2) { Say(2, p.id, "TYPE " + c[0]); return; }
    p.voice = (h, buf, size, flag, user) => { }; p.handle = NET_DVR_StartVoiceCom_MR_V30(login, chan, p.voice, IntPtr.Zero); if (p.handle < 0) { Fail(2, p.id); return; }
    if (p.stopped) Shut(p); else Say(1, p.id, known && c[0] == 2 ? "A" : "U");
  }
  static void Voice(string[] a) { Play p; lock (plays) plays.TryGetValue(int.Parse(a[1]), out p); if (p == null || !p.talk || p.stopped || p.handle < 0) return; var d = Convert.FromBase64String(a[2]); NET_DVR_VoiceComSendData(p.handle, d, (uint)d.Length); }
  static void Shut(Play p) {
    int h; lock (p) { p.stopped = true; h = p.handle; p.handle = -1; } if (h < 0) return; // đang mở dở thì Open tự đóng khi xong
    if (p.talk) NET_DVR_StopVoiceCom(h); else if (p.back) NET_DVR_StopPlayBack(h); else NET_DVR_StopRealPlay(h);
  }
  static void Run(string[] a) {
    int id = int.Parse(a[1]); Play p;
    try {
      switch (a[0]) {
        case "login": Login(id, Text(a[2]), ushort.Parse(a[3]), Text(a[4]), Text(a[5])); break;
        case "xml": Xml(id, Text(a[2]), a.Length > 3 ? Text(a[3]) : ""); break;
        case "live": case "back": lock (plays) p = plays[id]; Open(p, a); break;
        case "ptz": if (NET_DVR_PTZControlWithSpeed_Other(login, int.Parse(a[2]), uint.Parse(a[3]), uint.Parse(a[4]), uint.Parse(a[5]))) Say(0, id, "OK "); else Fail(0, id); break;
        case "preset": if (NET_DVR_PTZPreset_Other(login, int.Parse(a[2]), uint.Parse(a[3]), uint.Parse(a[4]))) Say(0, id, "OK "); else Fail(0, id); break;
        case "talk": lock (plays) p = plays[id]; Talk(p, uint.Parse(a[2])); break;
        case "hold": lock (plays) plays.TryGetValue(id, out p); if (p != null && p.handle >= 0) NET_DVR_PlayBackControl_V40(p.handle, a[2] == "1" ? 3u : 4u, IntPtr.Zero, 0, IntPtr.Zero, IntPtr.Zero); break;
        case "stop": lock (plays) { if (plays.TryGetValue(id, out p)) plays.Remove(id); } if (p != null) { Shut(p); GC.KeepAlive(p.cb); GC.KeepAlive(p.voice); lock (old) old.Add(p); } break;
      }
    } catch (Exception e) { Say((byte)(a[0] == "live" || a[0] == "back" || a[0] == "talk" ? 2 : 0), id, "EXC " + e.GetType().Name + " " + e.Message); }
  }
  static readonly List<Play> old = new List<Play>(); // giữ hàm gọi lại, thư viện có thể còn gọi thêm một lần sau khi đóng

  static int Main(string[] args) {
    string dir = args[0]; SetDllDirectory(dir); Directory.SetCurrentDirectory(dir); ThreadPool.SetMinThreads(40, 8);
    try {
      NET_DVR_SetSDKInitCfg(2, Fixed(dir, 384)); foreach (var f in Directory.GetFiles(dir, "lib*.dll")) { var n = Path.GetFileName(f).ToLower(); if (n.StartsWith("libcrypto")) NET_DVR_SetSDKInitCfg(3, Fixed(f, 260)); else if (n.StartsWith("libssl")) NET_DVR_SetSDKInitCfg(4, Fixed(f, 260)); }
      if (!NET_DVR_Init()) { Fail(0, 0); return 1; } NET_DVR_SetConnectTime(6000, 1); NET_DVR_SetReconnect(10000, true); Say(0, 0, "OK " + NET_DVR_GetSDKBuildVersion().ToString("x"));
    } catch (Exception e) { Say(0, 0, "EXC " + e.GetType().Name + " " + e.Message); return 1; }
    var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII); string line;
    while ((line = input.ReadLine()) != null) {
      var a = line.Split('\t'); if (a.Length < 2) continue; if (a[0] == "say") { try { Voice(a); } catch { } continue; } // gửi ngay tại đây để tiếng không bị đảo thứ tự
      if (a[0] == "live" || a[0] == "back" || a[0] == "talk") lock (plays) plays[int.Parse(a[1])] = new Play { id = int.Parse(a[1]), back = a[0] == "back", talk = a[0] == "talk" };
      ThreadPool.QueueUserWorkItem(_ => Run(a));
    }
    var t = new Thread(() => { if (login >= 0) NET_DVR_Logout(login); NET_DVR_Cleanup(); }) { IsBackground = true }; t.Start(); t.Join(3000); Environment.Exit(0); return 0;
  }
}
