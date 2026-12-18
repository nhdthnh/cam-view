'use strict';
// Đầu ghi iCatch giả: cổng web 8082, 6 kênh, tài khoản test / test123. Kênh 6 im lặng (mất tín hiệu).
// Có "bản ghi" từ 2 giờ trước tới hiện tại. Gửi dồn cụm 5 khung như đầu ghi thật.
const http = require('http'), fs = require('fs'), path = require('path');
const clips = JSON.parse(fs.readFileSync(path.join(__dirname, 'clip.json'))).map((c) => ({ ...c, frames: c.frames.map((f) => Buffer.from(f, 'base64')) }));
function message(clip, chs, i, wall) {
  const subs = [];
  for (const ch of chs) for (let k = i; k < i + 5; k++) {
    const d = clip.frames[k % 100], h = Buffer.alloc(0x2c), step = (d.length + 3) & ~3;
    [k % 50 ? 1 : 0, ch, clip.w, clip.h, 25, (k * 40000) % 1e6].forEach((v, j) => h.writeUInt32LE(v, j * 4)); h.writeUInt32LE(d.length, 0x24); h.writeUInt32LE(step, 0x28);
    subs.push(Buffer.concat([h, d, Buffer.alloc(step - d.length)]));
  }
  const a = Buffer.alloc(0x2c + 160); a.writeUInt32LE(2, 0); a.writeUInt32LE(160, 0x24); a.writeUInt32LE(160, 0x28); subs.push(a);
  const body = Buffer.concat(subs), t = Buffer.alloc(0x120); t.writeUInt32LE(0x1234, 0); t.writeUInt32LE(wall, 0x0c); t.writeUInt32LE(25200, 0x10); t.writeUInt32LE(body.length, 0x18); t.writeUInt32LE(subs.length, 0x1c);
  return Buffer.concat([Buffer.from('--myboundary\r\nContent-Type: application/octet-stream\r\n\r\n'), t, body, Buffer.from('\r\n')]);
}
const web = http.createServer((q, r) => {
  if (q.url.startsWith('/fakeping')) return require('./mock-config')(q, r);
  if (!require('./mock-config').login(q.headers.authorization)) { r.writeHead(401, { 'WWW-Authenticate': 'Basic realm=""' }); return r.end(); }
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/') return r.end('<title>DVR</title><a href="m.html">JPEG</a> remote.iWatchDVR');
  if (u.pathname === '/m.html') return r.end([0, 1, 2, 3, 4, 5].map((i) => `<option value ="${i}">CH${i + 1}</option>`).join('\n'));
  if (u.pathname === '/dvr/cmd' && q.method === 'POST') return require('./mock-config')(q, r);
  if (u.pathname === '/dvr/msg') return require('./mock-config')(q, r);
  if (u.pathname !== '/cgi-bin/net_video.cgi') { r.writeHead(404); return r.end(); }
  const g = (k) => +u.searchParams.get(k), mask = g('iframe'), beg = g('beg'), end = g('end'), clip = clips[g('hq') ? 0 : 1], chs = [0, 1, 2, 3, 4].filter((c) => mask & (1 << c));
  r.useChunkedEncodingByDefault = false; r.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace;boundary=--myboundary', Connection: 'close' }); r.flushHeaders(); if (!chs.length) return;
  let i = 0, t; r.on('close', () => clearInterval(t));
  if (beg < 0) t = setInterval(() => { r.write(message(clip, chs, i, Math.floor(Date.now() / 1000))); i += 5; }, 200);
  else { const now = Date.now() / 1000; if (beg < now - 7200 || beg > now) return; const go = () => { while (!r.destroyed) { const w = beg + Math.floor(i / 25); if (w >= Math.min(end, now)) return r.end(); i += 5; if (!r.write(message(clip, chs, i - 5, w))) return r.once('drain', go); } }; go(); }
});
const mc = require('./mock-config'); mc.home = '127.0.0.1'; web.listen(8082, '127.0.0.1', () => console.log('mock iCatch ready'));
// Đổi IP: rời địa chỉ cũ rồi trả lời ở địa chỉ mới. Cổng hỏi ping giả luôn ở 8092.
mc.move = (ip) => { if (ip === mc.home) return; mc.home = ''; setTimeout(() => { web.close(); web.closeAllConnections(); setTimeout(() => web.listen(8082, ip, () => { mc.home = ip; console.log('MOVED', ip); }), 300); }, 100); };
http.createServer((q, r) => mc(q, r)).listen(8092, '127.0.0.1');
