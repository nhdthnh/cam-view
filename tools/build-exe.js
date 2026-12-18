'use strict';
// Đóng gói CamView thành một file exe: node tools/build-exe.js
// Không cần tải gì: dùng chính node.exe đang cài (từ bản 25.5) và công cụ có sẵn của Windows.
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), OUT = path.resolve(process.argv[2] || path.join(ROOT, '..', 'CamView.exe')), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'camview-'));
const at = (f) => path.join(TMP, f);

// 1. Gộp server.js và lib/*.js vào một tệp.
const mods = ['server.js', ...fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => f.endsWith('.js')).map((f) => 'lib/' + f)];
fs.writeFileSync(at('main.js'), `'use strict';
const sysRequire = require, cache = {}, defs = {
${mods.map((m) => `${JSON.stringify(m)}: function (module, exports, require, __dirname) {\n${fs.readFileSync(path.join(ROOT, m), 'utf8')}\n}`).join(',\n')}
};
function load(name) { if (!cache[name]) { const m = (cache[name] = { exports: {} }); defs[name](m, m.exports, (r) => (r.startsWith('./') ? load('lib/' + r.replace(/^\\.\\/(lib\\/)?/, '') + '.js') : sysRequire(r)), __dirname); } return cache[name].exports; }
load('server.js');
`);

// 2. Lấy node.exe, bỏ chữ ký số cũ (không còn đúng sau khi sửa), thay biểu tượng, chuyển sang chương trình không có màn đen.
const exe = fs.readFileSync(process.execPath), pe = exe.readUInt32LE(0x3c), opt = pe + 24; if (exe.readUInt16LE(opt) !== 0x20b) throw new Error('Cần Node.js 64-bit');
const sec = opt + 112 + 4 * 8, sigAt = exe.readUInt32LE(sec), sigLen = exe.readUInt32LE(sec + 4); exe.writeBigUInt64LE(0n, sec);
fs.writeFileSync(at('base.exe'), sigAt && sigAt + sigLen >= exe.length - 8 ? exe.subarray(0, sigAt) : exe);
fs.writeFileSync(at('icon.ps1'), `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System; using System.IO; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Res {
  delegate bool NameProc(IntPtr m, IntPtr t, IntPtr n, IntPtr p); delegate bool LangProc(IntPtr m, IntPtr t, IntPtr n, ushort l, IntPtr p);
  [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr LoadLibraryEx(string f, IntPtr h, uint x);
  [DllImport("kernel32")] static extern bool FreeLibrary(IntPtr m);
  [DllImport("kernel32", CharSet=CharSet.Unicode)] static extern bool EnumResourceNamesW(IntPtr m, IntPtr t, NameProc p, IntPtr a);
  [DllImport("kernel32", CharSet=CharSet.Unicode)] static extern bool EnumResourceLanguagesW(IntPtr m, IntPtr t, IntPtr n, LangProc p, IntPtr a);
  [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr BeginUpdateResourceW(string f, bool d);
  [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool UpdateResourceW(IntPtr h, IntPtr t, IntPtr n, ushort l, byte[] d, uint c);
  [DllImport("kernel32", SetLastError=true)] static extern bool EndUpdateResourceW(IntPtr h, bool d);
  static void Ok(bool b) { if (!b) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()); }
  public static void Run(string exe, string ico) {
    var old = new List<object[]>(); IntPtr m = LoadLibraryEx(exe, IntPtr.Zero, 2); Ok(m != IntPtr.Zero);
    foreach (int t in new[] { 3, 14, 16 }) EnumResourceNamesW(m, (IntPtr)t, (a, b, n, p) => {
      string s = ((long)n >> 16) == 0 ? null : Marshal.PtrToStringUni(n); long id = (long)n;
      EnumResourceLanguagesW(m, b, n, (a2, b2, n2, l, p2) => { old.Add(new object[] { t, s, id, l }); return true; }, IntPtr.Zero); return true; }, IntPtr.Zero);
    FreeLibrary(m); IntPtr h = BeginUpdateResourceW(exe, false); Ok(h != IntPtr.Zero);
    foreach (var o in old) { IntPtr n = o[1] == null ? (IntPtr)(long)o[2] : Marshal.StringToHGlobalUni((string)o[1]); Ok(UpdateResourceW(h, (IntPtr)(int)o[0], n, (ushort)o[3], null, 0)); }
    byte[] i = File.ReadAllBytes(ico); int c = BitConverter.ToUInt16(i, 4); var g = new MemoryStream(); g.Write(i, 0, 6);
    for (int k = 0; k < c; k++) { int e = 6 + 16 * k, len = BitConverter.ToInt32(i, e + 8), off = BitConverter.ToInt32(i, e + 12); var d = new byte[len]; Array.Copy(i, off, d, 0, len); Ok(UpdateResourceW(h, (IntPtr)3, (IntPtr)(k + 1), 1033, d, (uint)len)); g.Write(i, e, 12); g.Write(BitConverter.GetBytes((ushort)(k + 1)), 0, 2); }
    Ok(UpdateResourceW(h, (IntPtr)14, (IntPtr)1, 1033, g.ToArray(), (uint)g.Length)); Ok(EndUpdateResourceW(h, false));
  }
}
'@
[Res]::Run($args[0], $args[1])
`);
// Trình diệt virus thường giữ tệp vừa tạo vài giây để quét: thử lại thay vì dừng.
for (let k = 1; ; k++) { try { execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', at('icon.ps1'), at('base.exe'), path.join(ROOT, 'public/icon.ico')], { stdio: k < 6 ? 'pipe' : 'inherit' }); break; } catch (e) { if (k >= 6) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000 * k); } }

// 3. Nhét mã nguồn và giao diện vào exe.
const pub = fs.readdirSync(path.join(ROOT, 'public')), bridges = ['hikbridge64.exe', 'hikbridge32.exe']; const { compile } = require('../lib/hiksdk'); for (const b of bridges) compile(path.join(__dirname, 'hikbridge.cs'), at(b), b.includes('64'));
fs.writeFileSync(at('sea.json'), JSON.stringify({ main: at('main.js'), output: at('CamView.exe'), executable: at('base.exe'), disableExperimentalSEAWarning: true, assets: Object.fromEntries([...pub.map((f) => [f, path.join(ROOT, 'public', f)]), ...bridges.map((b) => [b, at(b)])]) }));
execFileSync(process.execPath, ['--build-sea', at('sea.json')], { stdio: 'inherit' });
const done = fs.readFileSync(at('CamView.exe')); done.writeUInt16LE(2, done.readUInt32LE(0x3c) + 24 + 68); // 2 = chương trình cửa sổ, không có màn đen
fs.writeFileSync(OUT, done); fs.rmSync(TMP, { recursive: true, force: true });
console.log(`Đã tạo ${OUT} (${(done.length / 1048576).toFixed(0)} MB)`);
