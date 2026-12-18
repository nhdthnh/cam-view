'use strict';
const net = require('net'), { EventEmitter } = require('events'), { RtspClient } = require('./rtsp');
// Giao thức iCatch / iWatchDVR (Vantech V1): GET /cgi-bin/net_video.cgi trên cổng web.
// Trả lời là các gói: "\r\n\r\n" + đầu gói 0x120 byte (số hiệu 0x1234, giờ 0x0C, độ dài 0x18, số khung 0x1C),
// rồi từng khung: đầu khung 0x2C byte (loại, kênh, rộng, cao, hình/s, bộ đếm µs 0x14, cỡ 0x24, bước 0x28) + Annex B.
const MAGIC = Buffer.from([13, 10, 13, 10, 0x34, 0x12, 0, 0]), TOP = 0x120, SUB = 0x2c;

function splitNals(b) {
  const out = []; let s = -1, i = 0;
  while ((i = b.indexOf('\0\0\x01', i, 'latin1')) >= 0) {
    if (s >= 0) { let e = i; while (e > s && b[e - 1] === 0) e--; out.push(b.subarray(s, e)); }
    s = i += 3;
  }
  if (s >= 0) out.push(b.subarray(s)); return out;
}

// Dùng lại phần ghép khung và đọc SPS của RtspClient, cùng các sự kiện 'config', 'video', 'end'.
class IcatchClient extends RtspClient {
  // o: host, port, user, pass, mask, hq, complete, beg, end, idle, smooth
  constructor(o) {
    super({ path: '', ...o }); this.beg = o.beg ?? -1; this.until = o.until ?? -1;
    this.tracks = { video: { h265: false } }; this.ach = -1; this.chunks = []; this.size = 0; this.need = 1; this.head = false; this.queue = [];
  }
  connect() {
    return new Promise((ok, no) => {
      const s = (this.sock = net.connect({ host: this.host, port: this.port })), idle = this.idle || 12000; s.setNoDelay(true);
      s.setTimeout(idle, () => { const e = new Error(this.head ? 'Camera không gửi hình (mất tín hiệu hoặc chưa gắn)' : 'Đầu ghi không trả lời'); e.silent = this.head; no(e); this.end(e); });
      s.once('connect', () => {
        const q = `hq=${this.hq}&iframe=${this.mask}&pframe=${this.mask}&audio=0&complete=${this.complete}&beg=${this.beg}&end=${this.until}&ivs=0`;
        s.write(`GET /cgi-bin/net_video.cgi?${q} HTTP/1.1\r\nHost: ${this.host}:${this.port}\r\nAuthorization: Basic ${Buffer.from(`${this.user}:${this.pass}`).toString('base64')}\r\nAccept: */*\r\nConnection: close\r\n\r\n`);
        ok();
      });
      s.on('data', (d) => { try { this.feed(d); } catch (e) { this.end(e); } });
      s.on('error', (x) => { const e = new Error({ ECONNREFUSED: 'Đầu ghi từ chối kết nối', ECONNRESET: 'Đầu ghi ngắt kết nối', EHOSTUNREACH: 'Không tìm thấy đầu ghi trong mạng', ETIMEDOUT: 'Đầu ghi không phản hồi' }[x.code] || x.message); no(e); this.end(e); });
      s.on('close', () => { const e = new Error('Đầu ghi đóng kết nối'); e.silent = this.head; no(e); this.end(e); });
    });
  }
  async describe() {}
  async play() {}
  stop() { clearTimeout(this.paceT); this.end(new Error('stopped')); }
  feed(d) {
    this.chunks.push(d); this.size += d.length;
    while (!this.done && this.size >= this.need) {
      let b = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
      const rest = this.head ? this.take(b) : this.http(b);
      this.chunks = rest.length ? [rest] : []; this.size = rest.length;
      if (rest.length === b.length) break; // chưa đủ dữ liệu
    }
  }
  http(b) {
    const e = b.indexOf('\r\n\r\n'); if (e < 0) { this.need = b.length + 1; return b; }
    this.header = b.toString('latin1', 0, e); const code = +(/^HTTP\/\S+ (\d+)/.exec(this.header) || [])[1];
    if (code === 401) throw new Error('Đầu ghi báo sai tên đăng nhập hoặc mật khẩu.');
    if (code !== 200) throw new Error(`Đầu ghi trả mã ${code || 'lạ'}`);
    // Giữ lại \r\n\r\n phòng khi gói đầu đứng ngay sau phần đầu HTTP.
    this.head = true; this.need = 5; return b.subarray(e);
  }
  take(b) {
    const i = b.indexOf(MAGIC); if (i < 0) { const keep = Math.max(0, b.length - 7); this.need = b.length - keep + 1; return b.subarray(keep); }
    const o = i + 4; this.need = o + TOP; if (b.length < this.need) return b;
    const len = b.readUInt32LE(o + 0x18), n = b.readUInt32LE(o + 0x1c);
    if (len > 32e6 || n > 4096) { this.need = 1; return b.subarray(o + 4); }
    this.need = o + TOP + len; if (b.length < this.need) return b;
    if (!this.sample) this.sample = b.subarray(o, o + TOP + Math.min(len, 160)).toString('hex');
    this.packet(b.subarray(o, this.need), n); const r = b.subarray(this.need); this.need = 1; return r;
  }
  packet(p, n) {
    const wall = p.readUInt32LE(0x0c); let o = TOP;
    while (n-- > 0 && o + SUB <= p.length) {
      const type = p.readUInt32LE(o), size = p.readUInt32LE(o + 0x24), step = p.readUInt32LE(o + 0x28), from = o + SUB;
      if (from + size > p.length) return;
      const info = { type, ch: p.readUInt32LE(o + 4), width: p.readUInt32LE(o + 8), height: p.readUInt32LE(o + 12), fps: p.readUInt32LE(o + 16), us: p.readUInt32LE(o + 20), wall };
      if (this.onChunk) this.onChunk(info, p.subarray(from, from + size));
      else if (type === 0 || type === 1 || type === 11 || type === 12) this.frame(info, p.subarray(from, from + size));
      o = from + Math.max(step, size);
    }
  }
  frame(x, d) {
    const h5 = x.type > 10; if (h5 !== this.tracks.video.h265) { this.tracks.video.h265 = h5; this.ps = {}; }
    // Bộ đếm µs có thể quay vòng mỗi giây hoặc ở 32 bit. Giá trị vô lý thì dùng số hình/s.
    const usual = 1e6 / (x.fps > 0 && x.fps <= 60 ? x.fps : 25); let us = usual;
    if (this.lastUs !== undefined) { us = x.us - this.lastUs; if (us <= 0) us = us + 1e6 > 0 && this.lastUs < 1e6 ? us + 1e6 : us >>> 0; if (us < 1000 || us > 5e6) us = usual; this.ts += Math.round(us * 0.09); }
    this.lastUs = x.us; this.wall = x.wall;
    for (const n of splitNals(d)) this.nal(n);
    if (x.type === 0 || x.type === 11) this.auKey = true;
    if (this.auVcl) this.flush();
  }
  // Đầu ghi gửi dồn từng cụm khung. Giãn đều theo mốc thời gian để hình không giật.
  emit(name, v) {
    if (!this.smooth || (name !== 'video' && name !== 'config')) { if (name === 'end') clearTimeout(this.paceT); return super.emit(name, v); }
    this.queue.push([name, v]); if (!this.paceT) this.pace(); return true;
  }
  pace() {
    this.paceT = null;
    while (this.queue.length && !this.done) {
      const [name, v] = this.queue[0];
      if (name === 'video') {
        const now = performance.now(), at = v.ts / 90;
        if (this.anchor === undefined || now - at - this.anchor > 25 || at + this.anchor - now > 4000) this.anchor = now - at;
        const last = this.queue[this.queue.length - 1][1]; if (last.ts / 90 - at > 1500) this.anchor -= 8; // trễ nhiều: phát nhanh hơn chút
        const wait = at + this.anchor - now; if (wait > 3) { this.paceT = setTimeout(() => this.pace(), wait); return; }
      }
      this.queue.shift(); super.emit(name, v);
    }
  }
}

// Đọc bản ghi trên ổ cứng đầu ghi theo từng đoạn 5 phút. Phát 'config', 'video' {..., wall}, 'done' (lý do).
class Reader extends EventEmitter {
  constructor(d, ch, beg, end) { super(); this.d = d; this.ch = ch; this.at = beg; this.end = end; this.empty = 0; this.ts = 0; this.next(); }
  next() {
    if (this.dead) return; if (this.at >= this.end) return this.finish('');
    const seg = Math.min(this.end, this.at + 300), from = this.at; let last = 0, got = false, prev = 0;
    const c = (this.c = new IcatchClient({ host: this.d.host, port: this.d.httpPort, user: this.d.user, pass: this.d.pass, mask: 2 ** (this.ch - 1), hq: 1, complete: this.d.template.slice(7), beg: from, until: seg, idle: 6000 }));
    const go = (e) => {
      if (this.dead || this.c !== c) return; this.c = null;
      if (!got && !e.silent && !e.over) return this.finish(e.message);
      this.empty = got ? 0 : this.empty + 1; if (this.empty >= 2) return this.finish(this.ts ? 'Hết bản ghi ở đoạn này.' : 'Đầu ghi không có bản ghi ở thời điểm này.');
      this.at = got && last > from && last < seg - 2 ? last + 1 : seg; setTimeout(() => this.next(), 150);
    };
    c.on('config', (k) => this.emit('config', k));
    c.on('video', (f) => {
      if (c.wall > seg + 1) { const e = new Error('hết đoạn'); e.over = true; return c.end(e); }
      got = true; last = c.wall; const d = f.ts - prev; prev = f.ts; this.ts += d > 0 && d < 180000 ? d : 3600;
      this.emit('video', { ...f, ts: this.ts, wall: c.wall });
    });
    c.on('end', go); c.connect().catch(() => {});
  }
  hold(on) { const s = this.c && this.c.sock; if (!s || this.held === on) return; this.held = on; if (on) { s.setTimeout(0); s.pause(); } else { s.setTimeout(6000); s.resume(); } }
  finish(why) { if (!this.dead) { this.dead = true; this.emit('done', why); } }
  stop() { this.dead = true; if (this.c) this.c.stop(); }
}

// Nhận dạng: xin hình mọi kênh trong vài giây, xem kênh nào có hình và dữ liệu có giải mã được không.
async function probe(d, channels, log, report) {
  const all = Array.from({ length: Math.min(channels, 32) }, (_, i) => 2 ** i).reduce((a, b) => a + b, 0); let best = null, err = null;
  for (const complete of [1, 0]) {
    const c = new IcatchClient({ host: d.host, port: d.httpPort, user: d.user, pass: d.pass, mask: all, hq: 0, complete, idle: 5000 }), seen = {}; let split = false;
    c.onChunk = (x, data) => {
      const s = (seen[x.ch + 1] ??= { types: {}, size: '', fps: x.fps, nal: {} }); s.types[x.type] = (s.types[x.type] || 0) + 1; if (x.type === 2) return; s.size = `${x.width}x${x.height}`;
      for (const n of splitNals(data)) { const t = x.type > 10 ? (n[0] >> 1) & 63 : n[0] & 31; s.nal[t] = (s.nal[t] || 0) + 1; if (x.type < 10 && t >= 2 && t <= 4) split = true; }
    };
    const why = await new Promise((ok) => { const t = setTimeout(() => ok(''), 6000); c.on('end', (e) => { clearTimeout(t); ok(e.message); }); c.connect().catch(() => {}); }); c.stop();
    report(`icatch complete=${complete}`, `${c.header || ''}\nkết thúc: ${why}\nkênh: ${JSON.stringify(seen)}\nmẫu đầu gói: ${c.sample || ''}`);
    const live = Object.keys(seen).filter((k) => seen[k].size); if (why) err = why;
    if (live.length) { log(`Nhận được hình của ${live.length} camera`); if (!split) return complete; best ??= complete; }
  }
  if (best !== null) return best; throw new Error('Đã đăng nhập được nhưng đầu ghi chưa gửi hình. ' + (err || ''));
}
module.exports = { IcatchClient, Reader, probe };
