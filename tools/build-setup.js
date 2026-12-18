'use strict';
// Tạo bộ cài đặt Windows: node tools/build-setup.js [tệp ra]
// Dùng trình biên dịch C# có sẵn trong Windows (.NET Framework 4), không cần tải gì.
const VERSION = require('../lib/version');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), OUT = path.resolve(process.argv[2] || path.join(ROOT, '..', 'CamView-Setup.exe')), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'camsetup-'));
const at = (f) => path.join(TMP, f), CSC = path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');

execFileSync(process.execPath, [path.join(__dirname, 'build-exe.js'), at('CamView.exe')], { stdio: 'inherit' });
fs.writeFileSync(at('app.gz'), zlib.gzipSync(fs.readFileSync(at('CamView.exe')), { level: 9 }));
fs.writeFileSync(at('version.cs'), `using System.Reflection;\n[assembly: AssemblyVersion("${VERSION}.0")]\n[assembly: AssemblyFileVersion("${VERSION}.0")]\n[assembly: AssemblyInformationalVersion("${VERSION}")]\n`);
// asInvoker: không đòi quyền quản trị. Phần còn lại cho giao diện nút bấm mới và chữ nét trên màn hình phóng to.
fs.writeFileSync(at('app.manifest'), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>
<compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application></compatibility>
<application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware></windowsSettings></application>
<dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency>
</assembly>`);
const csc = (out, ...more) => execFileSync(CSC, ['/nologo', '/codepage:65001', '/optimize+', '/target:winexe', '/platform:anycpu', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/win32icon:' + path.join(ROOT, 'public', 'icon.ico'), '/win32manifest:' + at('app.manifest'), '/out:' + at(out), ...more, path.join(__dirname, 'setup.cs'), at('version.cs')], { stdio: 'inherit' });
csc('unins.exe', '/define:UNINST');
csc('setup.exe', `/resource:${at('app.gz')},app.gz`, `/resource:${at('unins.exe')},unins.exe`);
fs.copyFileSync(at('setup.exe'), OUT); fs.rmSync(TMP, { recursive: true, force: true });
console.log(`Đã tạo ${OUT} (${(fs.statSync(OUT).size / 1048576).toFixed(0)} MB)`);
