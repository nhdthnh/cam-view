'use strict';
// Đầu ghi Hikvision chỉ mở cổng riêng (thường là 8000): đi qua tools/hikbridge.cs và thư viện HCNetSDK của iVMS-4200 cài trên máy.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), net = require('net'), { spawn, execFileSync } = require('child_process'), { EventEmitter } = require('events');
const { RtspClient } = require('./rtsp'), sea = require('node:sea');
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
let binDir = ''; const setBinDir = (d) => { binDir = d; };

// ---------- tìm iVMS-4200 ----------
function findSdk() {
  if (process.env.CAMVIEW_HIKBRIDGE) return { dir: '.', x64: true }; // chỉ dùng khi chạy thử
  const look = (d, depth) => {
    let list; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return null; }
    if (list.some((f) => f.name.toLowerCase() === 'hcnetsdk.dll') && list.some((f) => f.name.toLowerCase() === 'hcnetsdkcom')) return d;
    if (depth) for (const f of list) if (f.isDirectory()) { const r = look(path.join(d, f.name), depth - 1); if (r) return r; } return null;
  };
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    let list = []; try { list = fs.readdirSync(base).filter((n) => /ivms|hikvision|hikcentral/i.test(n)); } catch {}
    for (const n of list) { const dir = look(path.join(base, n), 3); if (dir) { const fd = fs.openSync(path.join(dir, 'HCNetSDK.dll')), h = Buffer.alloc(4096); fs.readSync(fd, h, 0, 4096, 0); fs.closeSync(fd); return { dir, x64: h.readUInt16LE(h.readUInt32LE(0x3c) + 4) === 0x8664 }; } }
  }
  return null;
}
function bridgeExe(x64) {
  const name = `hikbridge${x64 ? 64 : 32}.exe`; fs.mkdirSync(binDir, { recursive: true });
  if (sea.isSea()) { const d = Buffer.from(sea.getRawAsset(name)), f = path.join(binDir, name); let same = false; try { same = fs.readFileSync(f).equals(d); } catch {} if (!same) fs.writeFileSync(f, d); return f; }
  const src = path.join(__dirname, '../tools/hikbridge.cs'), f = path.join(binDir, name); let fresh = false; try { fresh = fs.statSync(f).mtimeMs > fs.statSync(src).mtimeMs; } catch {} if (!fresh) compile(src, f, x64); return f;
}
const compile = (src, out, x64) => execFileSync(path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/codepage:65001', '/optimize+', '/target:winexe', `/platform:${x64 ? 'x64' : 'x86'}`, '/out:' + out, src], { windowsHide: true });

// ---------- mỗi đầu ghi một tiến trình, đăng nhập một lần ----------
const CODES = { 2: 'Tài khoản này không có quyền.', 4: 'Đầu ghi không có kênh này', 5: 'Đầu ghi đã đủ số người kết nối', 7: 'Không kết nối được tới đầu ghi', 8: 'Mất kết nối tới đầu ghi', 9: 'Mất kết nối tới đầu ghi', 10: 'Đầu ghi trả lời quá chậm', 23: 'Đầu ghi không hỗ trợ', 28: 'Đầu ghi không đủ tài nguyên', 52: 'Đầu ghi đã đủ số người đăng nhập', 91: 'Kênh này không hỗ trợ', 250: 'Đầu ghi chưa được kích hoạt' };
function problem(text) {
  const n = +(/^ERR (\d+)/.exec(text) || [])[1], e = new Error(n === 1 || n === 47 ? 'Đầu ghi báo sai tên đăng nhập hoặc mật khẩu.' : n === 152 || n === 153 ? 'Đầu ghi đang khoá tài khoản do sai mật khẩu nhiều lần. Hãy chờ khoảng 30 phút.' : CODES[n] || (n ? `Đầu ghi báo lỗi Hikvision ${n}` : 'Thư viện Hikvision lỗi: ' + text));
  e.code = n; e.denied = [1, 47, 152, 153, 250].includes(n); e.offline = [7, 8, 9, 10].includes(n); return e;
}
const live = new Map(), refused = new Map();
const keyOf = (d) => crypto.createHash('sha256').update(JSON.stringify([d.host, d.httpPort, d.user, d.pass])).digest('hex');
class Bridge {
  constructor(d, sdk) {
    this.n = 1; this.wait = new Map(); this.plays = new Map(); this.buf = []; this.size = 0; this.need = 9;
    const fake = process.env.CAMVIEW_HIKBRIDGE; this.p = fake ? spawn(process.execPath, [fake], { stdio: ['pipe', 'pipe', 'ignore'] }) : spawn(bridgeExe(sdk.x64), [sdk.dir], { cwd: sdk.dir, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.p.on('error', (e) => this.close(new Error('Không chạy được cầu nối Hikvision: ' + e.message))); this.p.on('exit', () => this.close(new Error('Cầu nối Hikvision đã dừng'))); this.p.stdin.on('error', () => {});
    this.p.stdout.on('data', (x) => this.feed(x)); const up = new Promise((ok, no) => this.wait.set(0, { ok, no }));
    this.ready = up.then(() => this.ask('login', b64(d.host), d.httpPort, b64(d.user), b64(d.pass))).then((t) => { const [an, a0, ip, i0, type, serial, talk] = t.split(' '); return { firstTalk: +talk || 0, analog: +an, first: +a0, ip: +ip, firstIp: +i0, type: +type, serial }; }); this.ready.catch(() => {});
  }
  feed(x) {
    this.buf.push(x); this.size += x.length; if (this.size < this.need) return; let b = this.buf.length > 1 ? Buffer.concat(this.buf) : x, o = 0;
    while (b.length - o >= 9) {
      const len = b.readInt32LE(o + 5); if (b.length - o < 9 + len) { this.need = 9 + len; break; } this.need = 9; const type = b[o], id = b.readInt32LE(o + 1), d = b.subarray(o + 9, o + 9 + len); o += 9 + len;
      if (type === 0) { const w = this.wait.get(id); this.wait.delete(id); if (w) { const t = d.toString('utf8'); if (t.startsWith('OK')) w.ok(t.slice(3)); else w.no(problem(t)); } }
      else { const p = this.plays.get(id); if (p) { if (type === 1) p.onData(d); else p.onEnd(d.toString('utf8')); } }
    }
    b = b.subarray(o); this.buf = b.length ? [b] : []; this.size = b.length;
  }
  write(...a) { if (!this.dead) this.p.stdin.write(a.join('\t') + '\n'); }
  ask(cmd, ...a) { const id = this.n++; return new Promise((ok, no) => { if (this.dead) return no(this.dead); this.wait.set(id, { ok, no }); this.write(cmd, id, ...a); }); }
  play(h, cmd, ...a) { const id = this.n++; this.plays.set(id, h); this.write(cmd, id, ...a); return id; }
  stop(id) { if (this.plays.delete(id)) this.write('stop', id); }
  close(e) {
    if (this.dead) return; this.dead = e || new Error('Đã đóng'); for (const [k, b] of live) if (b === this) live.delete(k);
    for (const w of this.wait.values()) w.no(this.dead); this.wait.clear(); for (const h of [...this.plays.values()]) h.onEnd('GONE'); this.plays.clear(); try { this.p.stdin.end(); } catch {} const t = setTimeout(() => this.p.kill(), 5000); t.unref();
  }
}
// Sai mật khẩu thì nhớ lại và không gửi nữa, để các luồng tự thử lại không làm đầu ghi khoá tài khoản.
async function bridge(d) {
  const k = keyOf(d); if (refused.has(k) && !d.fresh) throw refused.get(k); let b = live.get(k);
  if (!b) { const sdk = findSdk(); if (!sdk) throw Object.assign(new Error('Đầu ghi này chỉ mở cổng riêng của Hikvision. Hãy cài iVMS-4200 trên máy này rồi thử lại, hoặc mở cổng web và cổng RTSP của đầu ghi.'), { noSdk: true }); b = new Bridge(d, sdk); live.set(k, b); }
  try { await b.ready; refused.delete(k); return b; } catch (e) { if (e.denied) refused.set(k, e); b.close(e); throw e; }
}
// Gửi một yêu cầu ISAPI qua cổng riêng, trả về cùng dạng với gửi qua web.
let trace = () => {}; const setTrace = (f) => { trace = f; };
async function isapi(d, method, url, body) {
  const b = await bridge(d); try { const r = { status: 200, body: await b.ask('xml', b64(`${method} ${url}`), b64(body || '')) }; trace(d, method, url, 'được'); return r; }
  catch (e) { trace(d, method, url, 'lỗi ' + (e.code || e.message)); if (e.offline || e.denied || b.dead) throw e; if (e.code === 2) return { status: 403, body: '' }; if (method !== 'GET') throw new Error('Đầu ghi từ chối lưu: ' + e.message); return { status: 404, body: '' }; }
}
// Đóng các tiến trình không còn đầu ghi nào dùng.
// Không ai xem thì đóng các tiến trình đang rảnh, lần sau cần sẽ tự đăng nhập lại.
function restBridges() { for (const b of [...live.values()]) if (!b.plays.size && !b.wait.size) b.close(); }
function keepOnly(devices) { const keep = new Set(devices.map(keyOf)); for (const [k, b] of [...live]) if (!keep.has(k)) b.close(); }

const isOpen = (d) => new Promise((ok) => { const s = net.connect({ host: d.host, port: d.httpPort }), end = (v) => { s.destroy(); ok(v); }; s.setTimeout(5000, () => end(false)); s.on('connect', () => end(true)); s.on('error', () => end(false)); });
async function hiksdk(d, log, lib) { // lib: hàm đọc XML của brands.js
  if (!(await isOpen(d))) return null; if (log) log(`Cổng ${d.httpPort} không phải cổng web, thử cổng riêng của Hikvision`);
  const b = await bridge({ host: d.host, httpPort: d.httpPort, user: d.user, pass: d.pass, fresh: true }), i = await b.ready, names = async (url, tag) => { try { return lib((await b.ask('xml', b64('GET ' + url))), tag); } catch { return null; } };
  const [info, an, ip] = await Promise.all([names('/ISAPI/System/deviceInfo', 'DeviceInfo'), i.analog ? names('/ISAPI/System/Video/inputs/channels', 'VideoInputChannel') : null, i.ip ? names('/ISAPI/ContentMgmt/InputProxy/channels', 'InputProxyChannel') : null]);
  const ids = [], isapi = [], titles = []; for (let k = 0; k < i.analog; k++) { ids.push(i.first + k); isapi.push(k + 1); titles.push(((an || []).find((x) => x.id === k + 1) || {}).name || ''); }
  // Kênh IP: chỉ lấy những kênh đã gắn camera. Một số máy đánh số tiếp sau kênh analog.
  const shift = ip && ip.length && i.analog && Math.min(...ip.map((x) => x.id)) > i.analog ? i.analog : 0;
  for (let k = 0; k < i.ip; k++) { const x = ip && ip.find((y) => y.id === k + 1 + shift); if (ip && ip.length && !x) continue; ids.push((i.firstIp || 33) + k); isapi.push(x ? x.id : k + 1 + shift); titles.push((x && x.name) || ''); }
  if (!ids.length) throw new Error('Đăng nhập được nhưng đầu ghi không báo camera nào.'); const model = (info && info[0] && info[0].model) || ''; if (log) log(`Nhận ra Hikvision ${model}, ${ids.length} camera`);
  return { brand: 'hiksdk', template: 'hiksdk', name: 'Hikvision', model, preBasic: false, channels: Math.min(64, ids.length), ids: ids.slice(0, 64), isapi: isapi.slice(0, 64), titles: titles.slice(0, 64) };
}

// ---------- MPEG-PS -> khung hình ----------
class HikClient extends RtspClient {
  // o: d, ch, sub; khi xem lại có thêm beg, end (giây)
  constructor(o) { super({ path: '', ...o }); this.tracks = { video: { h265: false } }; this.ach = -1; this.ps_ = Buffer.alloc(0); this.es = []; this.pts = null; this.idle = o.beg ? 8000 : 12000; this.got = false; }
  async connect() {
    this.b = await bridge(this.d); if (this.done) return; const ch = this.d.ids[this.ch - 1], f = (t) => { const x = new Date(t * 1000); return [x.getFullYear(), x.getMonth() + 1, x.getDate(), x.getHours(), x.getMinutes(), x.getSeconds()].join(); };
    this.id = this.beg ? this.b.play(this, 'back', ch, f(this.beg), f(this.until)) : this.b.play(this, 'live', ch, this.sub ? 1 : 0); this.alive();
  }
  async describe() {} async play() {}
  alive() { clearTimeout(this.idleT); if (!this.held) this.idleT = setTimeout(() => this.end(Object.assign(new Error(this.got ? 'Đầu ghi ngừng gửi hình' : 'Camera không gửi hình (mất kết nối hoặc chưa gắn)'), { silent: true })), this.idle); }
  hold(on) { if (this.held === on || !this.b) return; this.held = on; this.b.write('hold', this.id, on ? 1 : 0); this.alive(); }
  onEnd(t) { if (t === 'END') this.frame(); const e = t === 'END' ? new Error('hết đoạn') : t === 'GONE' ? new Error('Mất kết nối tới đầu ghi') : problem(t); if (t === 'END') e.silent = true; this.end(e); }
  end(e) { if (this.done) return; clearTimeout(this.idleT); if (this.b && this.id) this.b.stop(this.id); super.end(e); }
  stop() { this.end(new Error('stopped')); }
  onData(x) {
    if (this.done) return; this.alive(); const b = this.ps_.length ? Buffer.concat([this.ps_, x]) : x; let o = 0;
    while (b.length - o >= 14) {
      if (b[o] || b[o + 1] || b[o + 2] !== 1 || b[o + 3] < 0xb9) { const k = b.indexOf(Buffer.from([0, 0, 1, 0xba]), o + 1); if (k < 0) { o = Math.max(o, b.length - 3); break; } o = k; continue; } // lệch nhịp: tìm đầu gói kế
      const id = b[o + 3]; if (id === 0xb9) { o += 4; continue; } const len = id === 0xba ? 14 + (b[o + 13] & 7) : 6 + b.readUInt16BE(o + 4); if (b.length - o < len) break;
      const p = b.subarray(o, o + len); o += len; if (id === 0xbc) this.map(p); else if (id >= 0xe0 && id < 0xf0) this.video(p); else if (id >= 0xc0 && id < 0xe0) this.sound(p);
    }
    this.ps_ = o >= b.length ? Buffer.alloc(0) : Buffer.from(b.subarray(o));
  }
  map(p) { // bảng kê loại luồng trong gói
    let o = 10 + p.readUInt16BE(8); if (o + 2 > p.length) return; const end = Math.min(p.length - 4, o + 2 + p.readUInt16BE(o)); o += 2;
    while (o + 4 <= end) { const type = p[o], id = p[o + 1]; if (id >= 0xe0 && id < 0xf0) { const h = type === 0x24; if (h !== this.tracks.video.h265) { this.tracks.video.h265 = h; this.ps = {}; } this.odd = type !== 0x1b && type !== 0x24 ? type : 0; } else if (id >= 0xc0 && id < 0xe0) { this.law = { 0x90: 'A', 0x91: 'U' }[type]; this.ach = this.law ? 0 : -1; } o += 4 + p.readUInt16BE(o + 2); }
    if (this.odd) this.end(new Error('Chưa hỗ trợ chuẩn hình của camera này (mã ' + this.odd.toString(16) + '), hãy đổi sang H.264'));
  }
  video(p) {
    const body = p.subarray(Math.min(p.length, 9 + p[8])); if (p[7] & 0x80 && p.length >= 14) { const t = (p[9] >> 1 & 7) * 2 ** 30 + (p[10] << 22 | p[11] >> 1 << 15 | p[12] << 7 | p[13] >> 1); if (this.pts !== null && t !== this.pts) { this.frame(); let dt = t - this.pts; if (dt < -(2 ** 32)) dt += 2 ** 33; this.ts += dt; } this.pts = t; }
    this.es.push(Buffer.from(body));
  }
  frame() {
    if (!this.es.length) return; const b = Buffer.concat(this.es); this.es = []; let s = -1;
    for (let i = b.indexOf('\0\0\x01', 0, 'latin1'); i >= 0; i = b.indexOf('\0\0\x01', i + 3, 'latin1')) { if (s >= 0) this.nal(trim(b, s, i)); s = i + 3; } if (s >= 0) this.nal(trim(b, s, b.length));
    if (this.auVcl) { this.got = true; this.flush(); }
  }
  sound(p) { if (this.law) this.emit('audio', { law: this.law, data: Buffer.from(p.subarray(Math.min(p.length, 9 + p[8]))) }); }
}
const trim = (b, s, e) => { while (e > s && b[e - 1] === 0) e--; return b.subarray(s, e); };

// Xem lại: cùng cách dùng với Reader của iCatch.
class HikReader extends EventEmitter {
  constructor(d, ch, beg, end) { super(); Object.assign(this, { d, ch, at: beg, end, empty: 0, ts: 0 }); this.next(); }
  next() {
    if (this.dead) return; if (this.at >= this.end) return this.finish(''); const from = this.at, seg = Math.min(this.end, from + 3600); let first = null, prev = 0, last = 0;
    const c = (this.c = new HikClient({ d: this.d, ch: this.ch, beg: from, until: seg })); if (this.held) c.held = true;
    c.on('config', (k) => this.emit('config', k)); c.on('audio', (a) => { if (!this.dead) this.emit('audio', a); });
    c.on('video', (f) => { if (this.dead || c.done) return; if (first === null) first = prev = f.ts; if (from + (f.ts - first) / 90000 > seg + 1) { last = seg; return c.end(new Error('hết đoạn')); } const step = f.ts - prev; prev = f.ts; this.ts += step > 0 && step < 180000 ? step : 3600; last = Math.min(seg, from + Math.floor((f.ts - first) / 90000)); this.emit('video', { ...f, ts: this.ts, wall: last }); });
    c.on('end', (e) => {
      if (this.dead || this.c !== c) return; this.c = null; const got = first !== null; if (!got && !e.silent && e.code !== 17) return this.finish(e.message); this.empty = got && last > from ? 0 : this.empty + 1; if (this.empty >= 2) return this.finish(this.ts ? 'Hết bản ghi ở đoạn này.' : 'Đầu ghi không có bản ghi ở thời điểm này.');
      this.at = got && last < seg - 2 && e.message !== 'hết đoạn' ? last + 1 : seg; setTimeout(() => this.next(), 300);
    });
    c.connect().catch((e) => c.end(e));
  }
  hold(on) { if (this.c) this.c.hold(on); this.held = on; }
  finish(why) { if (!this.dead) { this.dead = true; this.emit('done', why); } }
  stop() { this.dead = true; if (this.c) this.c.stop(); }
}
module.exports = { bridge, setTrace, restBridges, isapi, hiksdk, HikClient, HikReader, keepOnly, setBinDir, compile };
