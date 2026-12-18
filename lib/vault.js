'use strict';
const { spawn } = require('child_process');
// Mã hoá bằng Windows DPAPI: chỉ đúng tài khoản Windows này mới giải mã được.
function run(fn, input) {
  const s = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${fn}($b,$null,'CurrentUser'))`;
  return new Promise((ok, no) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', s], { windowsHide: true }); let o = '';
    p.stdout.on('data', (d) => (o += d)); p.on('error', no); p.stdin.on('error', () => {});
    p.on('close', (c) => (c ? no(new Error('Không dùng được kho bảo mật của Windows, hãy nhập lại mật khẩu')) : ok(o.trim())));
    p.stdin.end(input);
  });
}
exports.seal = (t) => run('Protect', Buffer.from(t).toString('base64'));
exports.open = async (t) => Buffer.from(await run('Unprotect', t), 'base64').toString();
