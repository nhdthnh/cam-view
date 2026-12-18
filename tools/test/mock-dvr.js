'use strict';
// Đầu ghi giả để chạy thử: cổng web 8081 và RTSP 8554, tài khoản test / test123.
// Im lặng khi thiếu tài khoản hoặc sai đường dẫn, giống đầu ghi thật. Cần test/clip.json (xem clip-server.js).
const net = require('net'), http = require('http'), fs = require('fs'), path = require('path');
const AUTH = 'Basic ' + Buffer.from('test:test123').toString('base64');
const clips = JSON.parse(fs.readFileSync(path.join(__dirname, 'clip.json'))).map((c) => ({ ...c, frames: c.frames.map((f) => split(Buffer.from(f, 'base64'))) }));
function split(b) { const out = []; let s = -1; for (let i = 0; i + 2 < b.length; i++) if (!b[i] && !b[i + 1] && b[i + 2] === 1) { if (s >= 0) out.push(b.subarray(s, b[i - 1] === 0 ? i - 1 : i)); s = i + 3; i += 2; } out.push(b.subarray(s)); return out; }

if (require.main === module) http.createServer((q, r) => { const ok = q.headers.authorization === AUTH; r.writeHead(ok ? 200 : 401, ok ? {} : { 'WWW-Authenticate': 'Basic realm=""' }); r.end(ok ? '<title>Mock DVR</title>' : ''); }).listen(8081, '127.0.0.1');
// allow(url, yêu cầu): trả 0/1 là luồng chính/phụ, null là im lặng, chuỗi là câu trả lời khác.
const serve = (port, allow, done) => net.createServer((s) => {
  let t, buf = '', clip; s.on('error', () => {}); s.on('close', () => clearInterval(t));
  s.on('data', (d) => {
    buf += d; let e;
    while ((e = buf.indexOf('\r\n\r\n')) >= 0) {
      const q = buf.slice(0, e); buf = buf.slice(e + 4); const [m, url] = q.split(' '), cs = /CSeq: (\d+)/.exec(q)[1];
      const rep = (h = '', b = '') => s.write(`RTSP/1.0 200 OK\r\nCSeq: ${cs}\r\n${h}${b ? `Content-Length: ${Buffer.byteLength(b)}\r\n` : ''}\r\n${b}`);
      if (m === 'DESCRIBE') {
        const a = allow(url, q); if (a === null) return; if (typeof a === 'string') return s.write(a.replace('%', cs));
        clip = clips[a % clips.length];
        rep('', `v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=control:track1\r\nm=audio 0 RTP/AVP 8\r\na=rtpmap:8 PCMA/8000\r\na=control:track2\r\n`);
      } else if (m === 'SETUP') rep(`Session: 77;timeout=60\r\nTransport: RTP/AVP/TCP;unicast;interleaved=${url.endsWith('2') ? '2-3' : '0-1'}\r\n`);
      else if (m === 'PLAY') {
        rep(); let i = 0, seq = 0;
        const pkt = (ch, pt, mark, ts, d) => { const h = Buffer.alloc(16); h[0] = 0x24; h[1] = ch; h.writeUInt16BE(d.length + 12, 2); h[4] = 0x80; h[5] = pt | (mark ? 128 : 0); h.writeUInt16BE(seq++ & 65535, 6); h.writeUInt32BE(ts >>> 0, 8); s.write(Buffer.concat([h, d])); };
        t = setInterval(() => {
          const f = clip.frames[i % clip.frames.length], ts = 0xffff0000 + i * 3600; i++; // có cả trường hợp tràn số thời gian
          f.forEach((n, k) => {
            const lastNal = k === f.length - 1; if (n.length < 1400) return pkt(0, 96, lastNal, ts, n);
            for (let o = 1; o < n.length; o += 1400) { const end = o + 1400 >= n.length; pkt(0, 96, lastNal && end, ts, Buffer.concat([Buffer.from([(n[0] & 0xe0) | 28, (o === 1 ? 128 : 0) | (end ? 64 : 0) | (n[0] & 31)]), n.subarray(o, o + 1400)])); }
          });
          pkt(2, 8, false, i * 320, Buffer.alloc(320, 0xd5));
        }, 40);
      } else if (m === 'TEARDOWN') s.end(); else rep();
    }
  });
}).listen(port, '127.0.0.1', done);
if (require.main === module) serve(8554, (url, q) => { const p = /\/ch0([1-6])\/([01])$/.exec(url); return p && q.includes(AUTH) ? +p[2] : null; }, () => console.log('mock DVR ready'));
module.exports = { serve };
