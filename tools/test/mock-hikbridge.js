'use strict';
// Thay cho hikbridge.exe khi chạy thử (CAMVIEW_HIKBRIDGE=đường dẫn tệp này): cùng lệnh và gói dữ liệu, hình phát dạng MPEG-PS từ clip.json.
const fs = require('fs'), path = require('path'), answer = require('./mock-cfg').hik(); console.log = () => {};
const clips = JSON.parse(fs.readFileSync(path.join(__dirname, 'clip.json'))).map((c) => c.frames.map((f) => Buffer.from(f, 'base64')));
const send = (type, id, d) => { d = Buffer.from(d); const h = Buffer.alloc(9); h[0] = type; h.writeInt32LE(id, 1); h.writeInt32LE(d.length, 5); process.stdout.write(Buffer.concat([h, d])); }, un = (s) => Buffer.from(s || '', 'base64').toString(), plays = new Map();
function pes(id, data, ts) { const p = ts === null ? Buffer.alloc(0) : Buffer.from([0x21 | (Math.floor(ts / 2 ** 30) & 7) << 1, (ts >>> 22) & 255, ((ts >>> 14) & 254) | 1, (ts >>> 7) & 255, ((ts << 1) & 254) | 1]), h = Buffer.from([0, 0, 1, id, 0, 0, 0x80, ts === null ? 0 : 0x80, p.length]); h.writeUInt16BE(data.length + 3 + p.length, 4); return Buffer.concat([h, p, data]); }
const PACK = Buffer.from([0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1, 0, 0, 3, 0xfa, 0xff, 0xff]), PSM = Buffer.from([0, 0, 1, 0xbc, 0, 18, 0xe0, 0xff, 0, 0, 0, 8, 0x1b, 0xe0, 0, 0, 0x90, 0xc0, 0, 0, 0, 0, 0, 0]);
function frame(f, ts, first) { const out = [PACK]; if (first) out.push(PSM); for (let o = 0; o < f.length; o += 5000) out.push(pes(0xe0, f.subarray(o, o + 5000), o ? null : ts)); out.push(pes(0xc0, Buffer.alloc(320, 0xd5), ts)); return Buffer.concat(out); }
function start(id, clip, count) {
  const p = { hold: false, i: 0 }; plays.set(id, p); p.t = setInterval(() => {
    if (p.hold) return; if (p.i >= count) { clearInterval(p.t); return send(2, id, 'END'); } const b = frame(clip[p.i % clip.length], (2 ** 32 - 90000 + p.i * 3600) % 2 ** 33, p.i % clip.length === 0); p.i++;
    for (let o = 0; o < b.length; o += 3001) send(1, id, b.subarray(o, o + 3001)); // cắt gói lệch để thử ghép lại
  }, 40);
}
const log = (t) => process.env.MOCKLOG && fs.appendFileSync(process.env.MOCKLOG, 'SDK ' + t.replace(/\t/g, ' ') + '\n');
send(0, 0, 'OK 6010b28'); let buf = '';
process.stdin.on('data', (d) => {
  buf += d; let k; while ((k = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, k), a = line.split('\t'), id = +a[1]; buf = buf.slice(k + 1);
    if (a[0] === 'login') send(0, id, un(a[4]) === 'test' && un(a[5]) === 'test123' ? 'OK 2 1 3 33 76 DS-7216 3' : 'ERR 1');
    else if (a[0] === 'xml') { const [m, u] = un(a[2]).split(' '), r = answer(m, u, un(a[3])); if (r.status === 200) send(0, id, 'OK ' + r.body); else send(0, id, 'ERR 23'); }
    else if (a[0] === 'live') { if (![1, 2, 33, 35].includes(+a[2])) send(2, id, 'ERR 4'); else start(id, clips[+a[3]], Infinity); } else if (a[0] === 'back') start(id, clips[0], 500);
    else if (a[0] === 'ptz' || a[0] === 'preset') { log(line); send(0, id, +a[2] === 2 ? 'ERR 23' : 'OK '); } else if (a[0] === 'talk') { log(line); if (+a[2] === 2) send(2, id, 'TYPE 0'); else send(1, id, 'U'); } else if (a[0] === 'say') log(`say ${Buffer.from(a[2], 'base64').length}`);
    else if (a[0] === 'hold') { const p = plays.get(id); if (p) p.hold = a[2] === '1'; } else if (a[0] === 'stop') { const p = plays.get(id); if (p) clearInterval(p.t); plays.delete(id); }
  }
}).on('end', () => process.exit());
