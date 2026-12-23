'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const { RtspClient, annexB } = require('./lib/rtsp'), { Mp4Writer } = require('./lib/mp4'), ws = require('./lib/ws'), { IcatchClient, Reader } = require('./lib/icatch'), conf = require('./lib/config'), dvr = require('./lib/dvr'), { reopen, playKind, RtspReader } = require('./lib/brands'), { discover } = require('./lib/discover'), { HikClient, HikReader, setTrace, restBridges, keepOnly, setBinDir } = require('./lib/hiksdk'), brandcfg = require('./lib/brandcfg');
const { detect, checkLogin, fill } = require('./lib/detect'), vault = require('./lib/vault'), ptz = require('./lib/ptz'), talk = require('./lib/talk'), os = require('os');

const PORT = +process.env.CAMVIEW_PORT || 8686, update = require('./lib/update'), { pickDir } = require('./lib/pickdir');
// Khi là file exe: giao diện nằm trong exe, dữ liệu nằm cạnh exe (hoặc trong hồ sơ người dùng nếu chỗ đó không ghi được).
const sea = require('node:sea'), EXE = sea.isSea();
function exeData() { const d = path.join(path.dirname(process.execPath), 'data'); try { fs.mkdirSync(d, { recursive: true }); fs.accessSync(d, fs.constants.W_OK); return d; } catch { return path.join(process.env.LOCALAPPDATA || process.env.TEMP, 'CamView'); } }
const DATA = process.env.CAMVIEW_DATA || (EXE ? exeData() : path.join(__dirname, 'data')), MEDIA = path.join(DATA, 'media'), PUB = path.join(__dirname, 'public');
const SEGMENT = (+process.env.CAMVIEW_SEGMENT || 600) * 1000, MIN_FREE = 5e9;
const ORIGIN = `http://127.0.0.1:${PORT}`;
fs.mkdirSync(MEDIA, { recursive: true });
const CFG = path.join(DATA, 'config.json');
let cfg = { names: {} }; try { cfg = { names: {}, ...JSON.parse(fs.readFileSync(CFG, 'utf8')) }; } catch {}
setBinDir(path.join(DATA, 'bin')); brandcfg.setBackupDir(path.join(DATA, 'sao-luu-cau-hinh')); conf.setBackupDir(path.join(DATA, 'sao-luu-cau-hinh'));
const saveCfg = () => fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2)), users = require('./lib/users').make(cfg, saveCfg);

// Mỗi đầu ghi có số riêng, không dùng lại. Camera mang một số chung: (số đầu ghi - 1) * 100 + kênh, nên đầu ghi đầu tiên giữ nguyên 1, 2, 3...
if (cfg.device && !cfg.devices) { cfg.devices = [{ id: 1, ...cfg.device }]; cfg.nextId = 2; } delete cfg.device;
const devs = new Map((cfg.devices || []).map((d) => [d.id, { ...d, status: 'off', error: '' }]));
const camId = (id, ch) => (id - 1) * 100 + ch, devOf = (n) => Math.floor((n - 1) / 100) + 1, chOf = (n) => ((n - 1) % 100) + 1;
const saveDevs = () => { cfg.devices = [...devs.values()].map(({ pass, paths, status, error, retry, gate, ...keep }) => keep); saveCfg(); }; // đường dẫn ONVIF có thể chứa mật khẩu nên không lưu
let job = { phase: 'idle', message: '', log: [] }, attempt = 0, exporting = null;
const isIcatch = (d) => !!d && String(d.template).startsWith('icatch:');
const isSdk = (d) => d.brand === 'hiksdk', canPlay = (d) => isIcatch(d) || isSdk(d) || !!playKind(d), openReader = (d, ...a) => new (isIcatch(d) ? Reader : isSdk(d) ? HikReader : RtspReader)(d, ...a);
// Đường dẫn hình của một kênh. ONVIF cho sẵn từng đường dẫn, các hãng khác ghép từ mẫu.
const source = (d, ch, s) => (d.paths ? d.paths[ch - 1][s] : { port: d.rtspPort, path: fill(d.template, d.ids ? d.ids[ch - 1] : ch, s, d.user, d.pass) });
const streams = new Map(), recorders = new Map(), watchers = new Set(), closing = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Kênh không hiện trong CamView: kênh đầu ghi báo chưa gắn camera (empty), và kênh người dùng tự bỏ. hide[kênh] = false là người dùng muốn hiện lại.
const hiddenOf = (d) => { const h = d.hide || {}, e = d.empty || [], l = []; for (let c = 1; c <= d.channels; c++) if (h[c] ?? e.includes(c)) l.push(c); return l.length < d.channels ? l : []; };

// ---------- trạng thái ----------
function state(u) {
  const names = {}; for (const d of devs.values()) for (const [ch, t] of Object.entries(d.names || {})) if (t && +ch <= d.channels) names[camId(d.id, +ch)] = t;
  const all = [...devs.values()], see = (n) => users.sees(u, n), only = (o) => (u.admin ? o : Object.fromEntries(Object.entries(o).filter(([n]) => see(n)))), deny = (d) => (u.admin ? [] : Array.from({ length: d.channels }, (_, i) => i + 1).filter((c) => !see(camId(d.id, c))));
  return {
    version: update.VERSION, update: u.admin ? update.view() : null,
    me: { name: u.name, admin: u.admin, login: users.on(), rights: u.admin ? null : u.rights || {} },
    job: u.admin ? job : { phase: 'idle', message: '', log: [] }, names: only({ ...names, ...Object.fromEntries(Object.entries(cfg.names).filter((x) => x[1])) }),
    devices: all.filter((d) => u.admin || deny(d).length < d.channels).map((d) => ({ deny: deny(d), ptz: ptz.can(d), talk: talk.can(d), id: d.id, label: d.label || '', status: d.status, error: d.error, saved: !!(d.pass || d.secret), host: d.host, httpPort: d.httpPort, rtspPort: d.rtspPort, user: u.admin ? d.user : '', channels: d.channels, hidden: hiddenOf(d), kind: [d.name, d.model].filter(Boolean).join(' '), custom: d.custom || '', playback: canPlay(d), realtime: !isIcatch(d), config: isIcatch(d) || brandcfg.can(d) })),
    exporting: exporting && see(exporting.ch) && { ch: exporting.ch, pct: exporting.pct, from: exporting.from, to: exporting.to },
    recording: only(Object.fromEntries([...recorders].map(([ch, r]) => [ch, { since: r.since, live: !!r.mp4, error: r.error || '' }]))),
  };
}
let pushT = null;
function push() { if (!pushT) pushT = setTimeout(() => { pushT = null; for (const w of watchers) w.send(JSON.stringify(stateFor(w.req))); }, 60); }
// Cửa sổ chưa đăng nhập chỉ được biết là cần đăng nhập.
const stateFor = (req) => { const me = users.who(req); return me ? state(me.user) : { needLogin: true }; };

// ---------- luồng hình: mỗi camera chỉ mở 1 kết nối tới đầu ghi, chia cho mọi ô đang xem ----------
const turn = (d) => { const p = d.gate || Promise.resolve(); d.gate = p.then(() => sleep(180)); return p; }; // mở lần lượt để không dồn một đầu ghi
class Stream {
  constructor(n, sub) { this.n = n; this.id = devOf(n); this.ch = chOf(n); this.sub = sub; this.useSub = sub; this.subs = new Set(); this.gop = []; this.fails = 0; this.status = { state: 'connecting' }; this.run(); }
  tell(s) { this.status = s; for (const x of this.subs) x.onStatus(s); }
  add(x) {
    this.subs.add(x); clearTimeout(this.idle); x.onStatus(this.status);
    if (this.config) { x.onConfig(this.config); for (const f of this.gop) x.onVideo(f, this.config); }
  }
  remove(x) { this.subs.delete(x); if (!this.subs.size) { clearTimeout(this.idle); this.idle = setTimeout(() => this.close(), 3000); } }
  close() {
    this.dead = true; clearTimeout(this.retry); clearTimeout(this.idle); if (this.client) this.client.stop();
    const k = this.n + ':' + this.sub; if (streams.get(k) === this) streams.delete(k);
  }
  // Đầu ghi vừa kết nối lại hoặc đổi trạng thái.
  restart() {
    clearTimeout(this.retry); const c = this.client; this.client = null; if (c) { c.removeAllListeners(); c.on('end', () => {}); c.stop(); }
    this.gop = []; this.config = null; this.fails = 0; this.useSub = this.sub; for (const x of this.subs) if (x.onBreak) x.onBreak(); this.tell({ state: 'connecting' }); this.run();
  }
  async run() {
    const tok = (this.tok = {}), d = devs.get(this.id); if (this.dead || !d || d.status === 'connecting' || d.status === 'off') return;
    if (d.status !== 'ready') return this.tell({ state: 'error', text: 'Đầu ghi chưa kết nối' });
    await turn(d); if (this.dead || this.tok !== tok) return;
    const c = (this.client = isSdk(d) ? new HikClient({ d, ch: this.ch, sub: this.useSub }) : isIcatch(d)
      ? new IcatchClient({ host: d.host, port: d.httpPort, user: d.user, pass: d.pass, mask: 2 ** (this.ch - 1), hq: this.useSub ? 0 : 1, complete: d.template.slice(7), smooth: true })
      : new RtspClient({ host: d.host, user: d.user, pass: d.pass, preBasic: d.preBasic, ...source(d, this.ch, this.useSub ? 1 : 0) }));
    let got = false;
    c.on('config', (k) => { this.config = k; this.gop = []; for (const x of this.subs) x.onConfig(k); });
    c.on('video', (f) => {
      if (!got) { got = true; this.fails = 0; this.tell({ state: 'playing' }); }
      if (f.key) { this.gop = []; this.gopSize = 0; }
      this.gopSize += f.nals.reduce((a, n) => a + n.length, 0);
      if (this.gopSize < 12e6 && (f.key || this.gop.length)) this.gop.push(f); else this.gop = [];
      for (const x of this.subs) x.onVideo(f, this.config);
    });
    c.on('audio', (a) => { for (const x of this.subs) if (x.onAudio) x.onAudio(a); });
    c.on('end', (e) => {
      if (this.dead) return;
      this.gop = []; this.config = null; this.fails++;
      for (const x of this.subs) if (x.onBreak) x.onBreak();
      if (!got && this.useSub && !isIcatch(d) && this.fails >= 2) { this.useSub = false; this.fails = 0; } // camera không có luồng phụ
      this.tell({ state: 'error', text: e.message });
      this.retry = setTimeout(() => { this.tell({ state: 'connecting' }); this.run(); }, Math.min(20000, 1500 * 2 ** Math.min(this.fails, 4)));
    });
    try { await c.connect(); await c.describe(); await c.play(); } catch (e) { c.end(e); }
  }
}
function getStream(ch, sub) { const k = ch + ':' + sub; let s = streams.get(k); if (!s) streams.set(k, (s = new Stream(ch, sub))); return s; }

class Viewer {
  constructor(w, stream, sound = true) {
    this.w = w; this.wait = true; this.audio = false;
    w.on('message', (m) => { if (m === 'audio1') this.audio = sound; else if (m === 'audio0') this.audio = false; });
    w.on('close', () => stream.remove(this)); stream.add(this);
  }
  onStatus(s) { this.w.send(JSON.stringify(s)); }
  onConfig(c) { this.wait = true; this.w.send(JSON.stringify({ codec: c.codec, width: c.width, height: c.height, audio: c.audio, aac: c.aac })); }
  onVideo(f, c) {
    // Giao diện không theo kịp thì bỏ tới khung khoá kế tiếp, để hình không bị trễ dồn.
    if (this.w.backlog > 6e6) this.wait = true;
    if (this.wait && !f.key) return; this.wait = false;
    if (!f.bytes) { const h = Buffer.alloc(9); h[0] = f.key ? 1 : 2; h.writeDoubleBE(Math.round(f.ts / 0.09), 1); f.bytes = Buffer.concat([h, annexB(c, f)]); }
    this.w.send(f.bytes);
  }
  onAudio(a) { if (this.audio && this.w.backlog < 1e6) this.w.send(Buffer.concat([Buffer.from([a.law === 'A' ? 3 : a.law === 'M' ? 5 : 4]), a.data])); }
}

// ---------- xem lại từ ổ cứng đầu ghi ----------
class Playback {
  constructor(w, n, at, sound) {
    const d = devs.get(devOf(n)); this.n = n; this.w = w; this.speed = 1; this.q = []; this.v = new Viewer(w, { add() {}, remove: () => this.stop() }, sound);
    this.r = openReader(d, chOf(n), at, Math.floor(Date.now() / 1000) - 5); playbacks.add(this); this.v.onStatus({ state: 'connecting' });
    this.r.on('config', (c) => this.put({ c })); this.r.on('video', (f) => this.put({ f })); this.r.on('audio', (a) => this.put({ a })); this.r.on('done', (why) => this.put({ why: why || 'Đã xem tới hiện tại.' }));
    w.on('message', (m) => { if (m === 'pause') { this.paused = true; clearTimeout(this.t); this.t = null; } else if (m === 'play') { this.paused = false; this.due = 0; this.run(); } else if (m.startsWith('speed:')) this.speed = Math.min(16, Math.max(0.25, +m.slice(6) || 1)); });
  }
  put(x) { this.q.push(x); if (this.q.length > 200) this.r.hold(true); if (!this.t && !this.paused) this.run(); }
  run() {
    this.t = null;
    while (this.q.length && !this.paused && !this.dead) {
      const { c, f, a, why } = this.q[0], now = performance.now();
      if (a) { if (this.speed === 1) this.v.onAudio(a); this.q.shift(); continue; } // tua nhanh, chậm thì tắt tiếng
      if (f) {
        const wait = (this.due || now) - now; if (wait > 3) { this.t = setTimeout(() => this.run(), wait); return; }
        const n = this.q.find((x, i) => i && x.f); this.due = Math.max(this.due || now, now - 200) + Math.min(2000, n ? (n.f.ts - f.ts) / 90 : 40) / this.speed;
        this.v.onVideo(f, this.c); if (f.wall !== this.wall) { this.wall = f.wall; this.w.send(JSON.stringify({ time: f.wall })); }
      } else if (c) { this.c = c; this.v.onConfig(c); } else this.w.send(JSON.stringify({ ended: why }));
      this.q.shift(); if (this.q.length < 80) this.r.hold(false);
    }
  }
  stop() { this.dead = true; clearTimeout(this.t); this.r.stop(); playbacks.delete(this); }
}
const playbacks = new Set();
// Chép một đoạn từ đầu ghi về máy thành MP4.
// Khoảng dài được chia mỗi giờ một tệp, để tệp không quá lớn và lỡ dừng giữa chừng thì các giờ đã xong vẫn còn.
function exportClip(ch, beg, secs, dir = MEDIA) {
  const d = devs.get(devOf(ch)), end = beg + secs;
  if (exporting) throw new Error('Đang tải một đoạn khác, hãy chờ xong'); if (!canPlay(d) || d.status !== 'ready') throw new Error('Đầu ghi này chưa hỗ trợ tải bản ghi');
  const x = (exporting = { ch, pct: 0, from: beg, to: end }); let at = beg, files = 0, stopped = false, m = null, r = null, base = '', why = '';
  const close = () => { const w = m; m = null; if (!w) return Promise.resolve(); const b = base, p = w.finish().then((s) => fs.promises.rename(w.file, path.join(dir, `${b}_${Math.max(1, Math.round(s))}.mp4`))).then(() => { files++; }, (e) => { why = 'Không lưu được: ' + e.message; }).finally(() => closing.delete(p)); closing.add(p); return p; };
  const all = () => { if (exporting === x) exporting = null; notice(files ? `Đã lưu ${files} tệp vào ${dir}${stopped ? ' (đã dừng giữa chừng)' : ''}` : why || (stopped ? 'Đã dừng tải' : 'Đầu ghi không có bản ghi trong khoảng này.')); push(); };
  const part = () => {
    if (stopped) return; if (at >= end) return all(); const from = at, to = Math.min(end, from + 3600); let cfgNow = null;
    base = `CH${String(ch).padStart(2, '0')}_${stamp(from * 1000)}`; r = x.r = openReader(d, chOf(ch), from, to);
    r.on('config', (c) => { cfgNow = c; if (m && m.cfg && m.cfg.codec !== c.codec) close(); }); r.on('audio', (a) => { if (m && !stopped) m.addAudio(a); });
    r.on('video', (f) => {
      if (stopped) return; if (!m && f.key && cfgNow) { base = `CH${String(ch).padStart(2, '0')}_${stamp((f.wall || from) * 1000)}`; m = new Mp4Writer(path.join(dir, base + '.part'), cfgNow); m.cfg = cfgNow; } if (!m) return;
      if (m.error) { why = 'Không ghi được vào ổ đĩa'; stopped = true; r.stop(); return close().then(all); }
      m.add(f); const p = Math.min(99, Math.floor(((f.wall - beg) / secs) * 100)); if (p > x.pct) { x.pct = p; push(); }
      if (m.out.writableLength > 32e6) { r.hold(true); m.out.once('drain', () => r.hold(false)); }
    });
    r.on('done', (w) => { if (stopped) return; if (!files && !m && w && !/bản ghi/.test(w)) why = w; close().then(() => { at = to; x.pct = Math.max(x.pct, Math.floor(((to - beg) / secs) * 100)); push(); part(); }); });
  };
  x.cancel = () => { if (stopped) return; stopped = true; if (r) r.stop(); close().then(all); }; part(); push();
}
const notice = (text) => { for (const w of watchers) w.send(JSON.stringify({ notice: text })); };

// ---------- ghi hình trên máy tính ----------
const stamp = (t) => { const d = new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString(); return d.slice(0, 10).replace(/-/g, '') + '-' + d.slice(11, 19).replace(/:/g, ''); };
class Recorder {
  constructor(ch) { this.ch = ch; this.since = Date.now(); this.stream = getStream(ch, false); this.stream.add(this); }
  onStatus() {}
  onConfig() { this.cut(); }
  onBreak() { this.cut(); }
  onAudio(a) { if (this.mp4 && !this.error) this.mp4.addAudio(a); }
  onVideo(f, c) {
    if (this.error) return;
    if (f.key && (!this.mp4 || Date.now() - this.start > SEGMENT)) {
      this.cut(); this.start = Date.now(); this.base = `CH${String(this.ch).padStart(2, '0')}_${stamp(this.start)}`;
      this.mp4 = new Mp4Writer(path.join(MEDIA, this.base + '.part'), c); push();
      fs.promises.statfs(MEDIA).then((s) => { if (s.bavail * s.bsize < MIN_FREE) this.fail('Ổ đĩa còn dưới 5 GB, đã dừng ghi'); }).catch(() => {});
    }
    if (this.mp4) { if (this.mp4.error) this.fail('Không ghi được vào ổ đĩa'); else this.mp4.add(f); }
  }
  fail(text) { this.error = text; this.cut(); push(); }
  cut() {
    const m = this.mp4, b = this.base; this.mp4 = null; if (!m) return;
    const p = m.finish().then((s) => s && fs.promises.rename(m.file, path.join(MEDIA, `${b}_${Math.max(1, Math.round(s))}.mp4`)))
      .catch((e) => console.error('Ghi hình:', e.message)).finally(() => { closing.delete(p); push(); });
    closing.add(p);
  }
  stop() { this.cut(); this.stream.remove(this); recorders.delete(this.ch); push(); }
}
function library() {
  return fs.readdirSync(MEDIA).map((f) => {
    const m = /^CH(\d+)_(\d{8})-(\d{6})(?:_(\d+))?\.(mp4|jpg)$/.exec(f); if (!m) return null;
    return { file: f, ch: +m[1], day: m[2], time: m[3], secs: +m[4] || 0, type: m[5], size: fs.statSync(path.join(MEDIA, f)).size };
  }).filter(Boolean).sort((a, b) => (b.day + b.time).localeCompare(a.day + a.time));
}

// ---------- kết nối ----------
// Đóng mọi thứ đang dùng những camera thoả điều kiện.
function drop(hit) {
  if (exporting && hit(exporting.ch)) exporting.cancel(); for (const p of [...playbacks]) if (hit(p.n)) { p.stop(); p.w.shut(); }
  for (const r of [...recorders.values()]) if (hit(r.ch)) r.stop(); for (const s of [...streams.values()]) if (hit(s.n)) s.close();
}
const restart = (id) => { for (const s of [...streams.values()]) if (s.id === id) s.restart(); };
function writeReport(d, parts) {
  const secrets = [Buffer.from(`${d.user}:${d.pass}`).toString('base64'), d.pass, encodeURIComponent(d.pass)].filter(Boolean);
  let t = parts.map(([k, v]) => `===== ${k}\n${String(v).slice(0, 60000)}\n`).join('\n'); for (const s of secrets) t = t.split(s).join('***');
  fs.writeFileSync(path.join(DATA, 'chan-doan.txt'), t);
}
// Tên kênh đặt trên đầu ghi được dùng làm tên mặc định.
async function loadTitles(d) { if (!isIcatch(d)) { saveDevs(); return push(); } const t = await conf.titles(d).catch(() => null); if (t && devs.get(d.id) === d) { d.names = t; saveDevs(); push(); } }
// Kết nối theo thông tin trong d. old là lần kết nối trước tới cùng máy: dùng lại đường dẫn đã biết, không phải dò lại.
async function dial(d, old, say, live, rescan) {
  const parts = [], offline = () => Object.assign(new Error('Đầu ghi không trả lời. Hãy kiểm tra địa chỉ, nguồn và dây mạng.'), { offline: true });
  try {
    say('Kiểm tra tài khoản trên cổng web ' + d.httpPort); const page = await checkLogin(d);
    const known = old && old.template && !rescan && old.host === d.host && old.httpPort === d.httpPort && (old.brand || old.rtspPort === d.rtspPort) && (old.custom || '') === d.custom;
    if (known && !page && isIcatch(old)) throw offline();
    if (known && old.brand) { const r = await reopen(Object.assign(d, old.onvifPort ? { onvifPort: old.onvifPort } : {}), old.brand, say, true); if (r) return r; if (!page) throw offline(); }
    else if (known) return { template: old.template, name: old.name, preBasic: old.preBasic, ...(isIcatch(old) ? { channels: old.channels } : {}) };
    return await detect(d, d.custom, page, say, (k, v) => parts.push([k, v]), () => !live());
  } finally { if (parts.length) writeReport(d, parts); }
}
const tidy = () => keepOnly([...devs.values()].filter((x) => (isSdk(x) || ptz.viaBridge(x)) && x.pass));
function install(d, found) {
  const { titles, ...f } = found, was = devs.get(d.id); if (was) clearTimeout(was.retry); Object.assign(d, f, { status: 'ready', error: '' });
  d.names = titles ? Object.fromEntries(titles.map((t, i) => [i + 1, String(t || '').slice(0, 40)]).filter((x) => x[1])) : (was && was.host === d.host && was.names) || {};
  if (was && was.hide && was.host === d.host) d.hide = was.hide; if (was && was.ptzOn && was.host === d.host) d.ptzOn = was.ptzOn;
  devs.set(d.id, d); saveDevs(); drop((n) => devOf(n) === d.id && chOf(n) > d.channels); tidy(); restart(d.id); push(); loadTitles(d);
}
// Đầu ghi đã lưu: tự kết nối khi mở phần mềm. Máy không trả lời thì thử lại mỗi 30 giây; sai mật khẩu thì không thử lại để khỏi bị khoá.
async function wake(d) {
  clearTimeout(d.retry); const mine = () => devs.get(d.id) === d, fail = (e) => { d.status = 'error'; d.error = e.message; if (e.offline) d.retry = setTimeout(() => { if (!mine()) return; if (resting && !recorders.size) late.add(d); else wake(d); }, RETRY); restart(d.id); push(); };
  if (!d.pass && !d.secret) return fail(new Error('Chưa lưu mật khẩu. Bấm Sửa đầu ghi để nhập.')); d.status = 'connecting'; push();
  try {
    if (!d.pass) d.pass = await vault.open(d.secret); const { id, label, host, httpPort, rtspPort, user, pass, channels, custom, secret } = d, n = { id, label, host, httpPort, rtspPort, user, pass, channels, custom: custom || '', secret };
    const found = await dial(n, d, () => {}, mine); if (mine()) install(n, found);
  } catch (e) { if (mine()) fail(e); }
}
let resting = false, working = 0; const late = new Set();
const RETRY = +process.env.CAMVIEW_RETRY || 30000;
let awake = false; const wakeAll = () => { if (awake) return; awake = true; for (const d of devs.values()) if (d.status === 'off') wake(d); };
// Thêm đầu ghi mới, hoặc sửa đầu ghi b.id. Các đầu ghi khác vẫn chạy bình thường.
async function connect(b) {
  const turnNo = ++attempt, live = () => turnNo === attempt;
  const d = {
    label: String(b.label || '').trim().slice(0, 40), host: String(b.host || '').trim(), httpPort: +b.httpPort || 80, rtspPort: +b.rtspPort || 554, user: String(b.user || ''), pass: String(b.pass || ''),
    channels: Math.min(64, Math.max(1, +b.channels || 8)), custom: String(b.custom || '').trim(),
  };
  if (!/^[\w.-]+$/.test(d.host)) throw new Error('Địa chỉ đầu ghi không hợp lệ');
  if (d.custom && !/^\/[^\s]*$/.test(d.custom)) throw new Error('Đường dẫn RTSP phải bắt đầu bằng dấu / và không có khoảng trắng');
  const twin = [...devs.values()].find((x) => x.host === d.host && x.httpPort === d.httpPort && (x.custom || '') === d.custom), old = devs.get(+b.id) || twin;
  if (twin && old !== twin) throw new Error('Đầu ghi ở địa chỉ này đã có trong danh sách');
  if (old && !b.id && !d.label) d.label = old.label || '';
  if (old && old.status === 'ready' && !d.pass && !b.rescan && ['host', 'httpPort', 'rtspPort', 'user'].every((k) => old[k] === d[k]) && (old.custom || '') === d.custom && (old.brand || isIcatch(old) || old.channels === d.channels)) { old.label = d.label; saveDevs(); job = { phase: 'done', message: '', log: [] }; return push(); } // chỉ đổi tên
  const log = [], say = (l) => { if (live()) { log.push(l); push(); } }; job = { phase: 'detecting', message: '', log }; push();
  try {
    // Mật khẩu đã lưu chỉ được gửi tới đúng máy đã lưu nó.
    if (!d.pass && old && old.host === d.host && old.user === d.user) d.pass = old.pass || (old.secret ? await vault.open(old.secret) : '');
    const found = await dial(d, old, say, live, b.rescan); if (!live()) return;
    if (b.remember) d.secret = await vault.seal(d.pass).catch(() => undefined); if (!live()) return;
    if (old && devs.has(old.id)) d.id = old.id; else { d.id = cfg.nextId || 1; cfg.nextId = d.id + 1; }
    job = { phase: 'done', message: '', log: [] }; install(d, found);
  } catch (e) { if (live()) { job = { phase: 'error', message: e.message, log }; push(); } }
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const body = (req, max) => new Promise((ok, no) => {
  const c = []; let n = 0; req.on('error', no); req.on('end', () => ok(Buffer.concat(c)));
  req.on('data', (d) => { n += d.length; if (n > max) { no(new Error('Dữ liệu quá lớn')); req.destroy(); } else c.push(d); });
});
const json = (res, o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
function file(req, res, f, extra = {}) {
  let st; try { st = fs.statSync(f); } catch { res.writeHead(404); return res.end(); }
  const h = { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', ...extra };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''); let a = 0, z = st.size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { a = +m[1]; if (m[2]) z = Math.min(z, +m[2]); } else a = Math.max(0, st.size - +m[2]);
    if (a > z) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    h['Content-Range'] = `bytes ${a}-${z}/${st.size}`;
  }
  h['Content-Length'] = z - a + 1; res.writeHead(h['Content-Range'] ? 206 : 200, h);
  if (z < a) return res.end();
  const s = fs.createReadStream(f, { start: a, end: z }); s.on('error', () => res.destroy()); res.on('close', () => s.destroy()); s.pipe(res);
}
const channel = (v) => { const n = +v; const d = Number.isInteger(n) && n > 0 && devs.get(devOf(n)); if (!d || chOf(n) > d.channels) throw new Error('Camera không hợp lệ'); return n; };
const mediaFile = (v) => { const f = String(v); if (!/^CH\d+_[\d_-]+\.(mp4|jpg)$/.test(f)) throw new Error('Tên tệp không hợp lệ'); return path.join(MEDIA, f); };
// Phần cấu hình làm việc với một đầu ghi (dev) và số kênh của chính đầu ghi đó.
// Nhật ký lệnh cấu hình qua cổng riêng Hikvision: chỉ địa chỉ lệnh và mã lỗi, không có nội dung.
const CFGLOG = path.join(DATA, 'cau-hinh.txt'); let cfgLines = []; try { cfgLines = fs.readFileSync(CFGLOG, 'utf8').split('\n').filter(Boolean); } catch {} let cfgT = null;
setTrace((d, m, u, t) => { cfgLines = cfgLines.concat(`${new Date().toLocaleString('sv-SE')} ${d.label || 'đầu ghi'} ${m} ${u} -> ${t}`).slice(-600); cfgT ??= setTimeout(() => { cfgT = null; try { fs.writeFileSync(CFGLOG, cfgLines.join('\n') + '\n'); } catch {} }, 500); });
const managed = (dev) => { const d = devs.get(+dev); if (!d) throw new Error('Không có đầu ghi này'); if (!isIcatch(d) && !brandcfg.can(d)) throw new Error('Chưa hỗ trợ cấu hình loại đầu ghi này'); if (d.status !== 'ready') throw new Error('Đầu ghi chưa kết nối'); return d; };
const cf = (d) => (isIcatch(d) ? conf : brandcfg.conf), dv = (d) => (isIcatch(d) ? dvr : brandcfg.dvr);
const local = (d, v) => { const n = +v; if (!Number.isInteger(n) || n < 1 || n > d.channels) throw new Error('Camera không hợp lệ'); return n; };
// Giờ nhập tay được đổi thành độ lệch so với máy tính; để trống là lấy giờ máy tính.
const shiftOf = (at) => { if (at === undefined || at === null || at === '') return 0; const s = Math.round(Number(at) - Date.now() / 1000); if (!Number.isFinite(s) || Number(at) < 1.5e9 || Number(at) > 4e9) throw new Error('Ngày giờ không hợp lệ'); return s; };
const several = (b, v) => { const d = managed(b.dev), a = [...new Set(Array.isArray(v) ? v.map((x) => local(d, x)) : [])]; if (!a.length) throw new Error('Hãy chọn ít nhất một camera'); return a; };
const api = {
  cfgstream: async (b) => cf(managed(b.dev)).setStreams(managed(b.dev), several(b, b.chs), b.main, b.sub),
  cfgimage: async (b) => cf(managed(b.dev)).setImage(managed(b.dev), several(b, b.chs), Object(b.set)),
  cfgchannel: async (b) => { const d = managed(b.dev), chs = several(b, b.chs), r = await cf(d).setChannels(d, chs, b); if (b.title !== undefined) delete cfg.names[camId(d.id, chs[0])], saveCfg(); await loadTitles(d); return r; },
  cfgclock: async (b) => cf(managed(b.dev)).setClock(managed(b.dev), shiftOf(b.at)),
  cfgcamclock: async (b) => cf(managed(b.dev)).setCamClock(managed(b.dev), several(b, b.chs), shiftOf(b.at)),
  cfgntp: async (b) => cf(managed(b.dev)).setNtp(managed(b.dev), !!b.on, String(b.server || '').trim()),
  cfgnet: async (b) => cf(managed(b.dev)).setNetwork(managed(b.dev), local(managed(b.dev), b.ch), Object.fromEntries(['ip', 'mask', 'gw', 'dns'].map((k) => [k, String(b[k] || '').trim()]))),
  cfgtitles: async (b) => { const d = managed(b.dev), n = Object(b.names), chs = several(b, Object.keys(n)); const r = await cf(d).setTitles(d, n); for (const c of chs) delete cfg.names[camId(d.id, c)]; saveCfg(); await loadTitles(d); return r; },
  cfgundo: async (b) => { const d = managed(b.dev), r = await cf(d).undo(d, String(b.id)); await loadTitles(d); return r; },
  dvrdisk: async (b) => dv(managed(b.dev)).setDisk(managed(b.dev), +b.id, String(b.flag)),
  dvroldest: async (b) => dv(managed(b.dev)).oldest(managed(b.dev)),
  dvruser: async (b) => dv(managed(b.dev)).setUser(managed(b.dev), +b.id, b),
  dvradmin: async (b) => {
    const d = managed(b.dev), pass = String(b.pass || ''), { active, ...r } = await dv(d).setAdmin(d, String(b.old || ''), pass);
    if (active) { d.pass = pass; if (d.secret) { d.secret = await vault.seal(pass).catch(() => undefined); saveDevs(); } } return r;
  },
  dvrname: async (b) => dv(managed(b.dev)).setName(managed(b.dev), b.name),
  dvrnet: async (b) => { const d = managed(b.dev), r = await cf(d).setDvrNet(d, Object.fromEntries(['ip', 'mask', 'gw', 'dns'].map((k) => [k, String(b[k] || '').trim()]))), was = d.host; if (r.host !== was) { d.host = r.host; saveDevs(); restart(d.id); push(); } return r; },
  // Chỉ bỏ khỏi CamView, không gửi gì tới đầu ghi.
  // Vantech không cho biết camera nào quay được, quản trị tự bật từng camera.
  ptzon: async (b) => { const n = channel(b.ch), d = online(n), c = chOf(n); if (!ptz.canForce(d)) throw new Error('Đầu ghi này không bật bằng tay được'); d.ptzOn = (d.ptzOn || []).filter((x) => x !== c); if (b.on) d.ptzOn.push(c); saveDevs(); },
  hide: async (b) => {
    const d = devs.get(+b.dev); if (!d) throw new Error('Không có đầu ghi này'); const chs = (Array.isArray(b.chs) ? b.chs : []).map((c) => local(d, c)), was = d.hide; d.hide = { ...was }; for (const c of chs) d.hide[c] = !!b.on;
    if (b.on && !hiddenOf(d).length) { d.hide = was; throw new Error('Phải giữ lại ít nhất một camera. Muốn bỏ hết thì xoá đầu ghi khỏi CamView.'); }
    if (b.on) for (const c of chs) { const r = recorders.get(camId(d.id, c)); if (r) r.stop(); } saveDevs(); push();
  },
  discover: async () => ({ list: await discover() }),
  dvrreboot: async (b) => dv(managed(b.dev)).reboot(managed(b.dev)),
  connect: async (b) => { connect(b).catch((e) => { job = { phase: 'error', message: e.message, log: [] }; push(); }); },
  cancel: async () => { attempt++; job = { phase: 'idle', message: '', log: [] }; push(); },
  devremove: async (b) => {
    const d = devs.get(+b.id); if (!d) throw new Error('Không có đầu ghi này'); clearTimeout(d.retry); drop((n) => devOf(n) === d.id); devs.delete(d.id); tidy();
    for (const n of Object.keys(cfg.names)) if (devOf(+n) === d.id) delete cfg.names[n]; saveDevs(); push();
  },
  rename: async (b) => { cfg.names[channel(b.ch)] = String(b.name || '').trim().slice(0, 40); saveCfg(); push(); },
  record: async (b) => { const ch = channel(b.ch), r = recorders.get(ch); if (b.on && !r) recorders.set(ch, new Recorder(ch)); else if (!b.on && r) r.stop(); push(); },
  export: async (b) => { const beg = Math.floor(+b.at), to = b.to ? Math.min(Math.floor(+b.to), Math.floor(Date.now() / 1000) - 5) : beg + Math.min(3600, Math.max(10, Math.floor(+b.secs))), secs = to - beg; if (!(beg > 0) || !(secs >= 10)) throw new Error('Giờ kết thúc phải sau giờ bắt đầu ít nhất 10 giây, và trước bây giờ'); if (secs > 7 * 86400) throw new Error('Mỗi lần tải tối đa 7 ngày'); const ch = channel(b.ch), d = devs.get(devOf(ch)), busyNow = () => { if (exporting) throw new Error('Đang tải một đoạn khác, hãy chờ xong'); }; busyNow(); if (!canPlay(d) || d.status !== 'ready') throw new Error('Đầu ghi này chưa hỗ trợ tải bản ghi');
    const last = cfg.saveDir && fs.existsSync(cfg.saveDir) ? cfg.saveDir : MEDIA, dir = await pickDir('Chọn nơi lưu video tải về', 'Lưu vào đây', last); if (!dir) return { cancelled: true };
    const t = path.join(dir, `camview-${process.pid}.tmp`); try { fs.writeFileSync(t, ''); fs.unlinkSync(t); } catch { throw new Error('Không ghi được vào thư mục này, hãy chọn thư mục khác'); }
    busyNow(); cfg.saveDir = dir; saveCfg(); exportClip(ch, beg, secs, dir); return { dir, realtime: !isIcatch(devs.get(devOf(channel(b.ch)))) }; },
  exportstop: async (b, me) => { if (exporting && (me.admin || users.sees(me, exporting.ch))) exporting.cancel(); },
  openfolder: async () => { spawn('explorer.exe', [MEDIA], { detached: true, stdio: 'ignore' }).unref(); },
  remove: async (b) => { fs.unlinkSync(mediaFile(b.file)); },
  update: async () => { if (!EXE && !process.env.CAMVIEW_UPDATE_API) throw new Error('Bản chạy từ mã nguồn không tự cập nhật'); if (recorders.size || exporting) throw new Error('Đang ghi hình hoặc đang tải bản ghi. Hãy dừng rồi cập nhật.'); update.install(path.join(DATA, 'update'), quit).catch(() => {}); },
  updatecheck: async () => update.check(),
  quit: async (b, me) => { if (!me.admin && recorders.size) throw new Error('Đang ghi hình, chỉ quản trị mới tắt được CamView'); setTimeout(quit, 200); },
  ptz: async (b) => { const n = channel(b.ch), d = online(n); await ptzLog(d, n, `${b.act} ${+b.speed || ''}`, () => ptz.move(d, n, chOf(n), String(b.act), b.speed)); },
  ptzinfo: async (b) => { const n = channel(b.ch), d = online(n); return ptz.can(d) ? ptzLog(d, n, 'hỏi khả năng', () => ptz.info(d, chOf(n)), (r) => JSON.stringify(r.caps)) : { caps: {}, presets: [] }; },
  ptzpreset: async (b) => { const n = channel(b.ch), d = online(n); await ptzLog(d, n, `điểm nhớ ${b.op} ${+b.n}`, () => ptz.preset(d, chOf(n), String(b.op), b.n)); },
  userset: async (b, me) => { const r = await users.set(me, b); push(); return r; },
  userremove: async (b, me) => { users.remove(me, b.name); push(); },
  mypass: async (b, me) => { if (me.open) throw new Error('Chưa bật đăng nhập'); await users.login(me.name, b.old).then(users.logout); const u = users.find(me.name); await users.set(me, { ...u, was: u.name, pass: String(b.pass || '') || ' ' }); },
};
const online = (n) => { const d = devs.get(devOf(n)); if (!d || d.status !== 'ready') throw new Error('Đầu ghi chưa kết nối'); return d; };
// Lệnh người xem được dùng: quyền cần có, và camera phải nằm trong danh sách được xem. Lệnh không có ở đây chỉ dành cho quản trị.
// Nhật ký quay quét, để biết lệnh nào hỏng ở đâu. Giao diện gửi lại lệnh đều đặn khi giữ nút nên bỏ qua dòng trùng.
const PTZLOG = path.join(DATA, 'ptz.txt'); let lastLog = '';
async function ptzLog(d, n, what, fn, show) {
  let r, t; try { r = await fn(); t = 'được' + (show ? ' ' + show(r) : ''); } catch (e) { t = 'LỖI ' + e.message; }
  const l = `${d.brand || d.name || ''} camera ${n}: ${String(what).slice(0, 40)} -> ${t}`; if (l !== lastLog) { lastLog = l; let old = ''; try { old = fs.readFileSync(PTZLOG, 'utf8'); } catch {} try { fs.writeFileSync(PTZLOG, old.split('\n').filter(Boolean).slice(-300).concat(`${new Date().toLocaleString('sv-SE')} ${l}`, '').join('\n')); } catch {} }
  if (t.startsWith('LỖI')) throw new Error(t.slice(4)); return r;
}
const OPEN_API = { ptz: 'ptz', ptzinfo: 'ptz', ptzpreset: 'ptz', record: 'record', export: 'playback', exportstop: 'playback', quit: '', mypass: '' };
const NOPE = 'Tài khoản của bạn không có quyền này';
function allow(me, call, ch) { if (me.admin) return; if (!Object.hasOwn(OPEN_API, call) || (OPEN_API[call] && (!users.may(me, OPEN_API[call]) || !users.sees(me, ch)))) throw new Error(NOPE); }
// Mức dùng máy tính: phần trăm CPU từ lần hỏi trước, RAM, ổ lưu bản ghi.
let cpuWas = null;
async function machine() {
  const t = os.cpus().reduce((a, c) => { const s = Object.values(c.times).reduce((x, y) => x + y); return [a[0] + s - c.times.idle, a[1] + s]; }, [0, 0]), w = cpuWas; cpuWas = t; const s = await fs.promises.statfs(MEDIA).catch(() => null);
  return { cpu: w && t[1] > w[1] ? Math.round(((t[0] - w[0]) / (t[1] - w[1])) * 100) : null, ram: os.totalmem() - os.freemem(), ramAll: os.totalmem(), free: s && s.bavail * s.bsize };
}
const COOKIE = (t) => ({ 'Set-Cookie': `camview=${t}; Path=/; HttpOnly; SameSite=Strict${t ? '' : '; Max-Age=0'}` });
async function quit() { for (const w of watchers) w.send('{"quit":true}'); drop(() => true); keepOnly([]); await sleep(50); await Promise.allSettled([...closing]); process.exit(0); }

const server = http.createServer(async (req, res) => {
  // Chỉ nhận yêu cầu từ chính giao diện này, chặn trang web lạ gọi vào.
  if (req.headers.host !== `127.0.0.1:${PORT}` || (req.method !== 'GET' && req.headers.origin !== ORIGIN)) { res.writeHead(403); return res.end(); }
  try {
    const u = new URL(req.url, ORIGIN), p = u.pathname, call = p.startsWith('/api/') ? p.slice(5) : '';
    if (req.method === 'POST' && call === 'login') { const b = JSON.parse((await body(req, 1e4)).toString() || '{}'), t = await users.login(b.name, b.pass); for (const [k, v] of Object.entries(COOKIE(t))) res.setHeader(k, v); return json(res, { ok: true }); }
    const who = users.who(req), me = who && who.user; if (call === 'state') return json(res, { app: 'camview', ...(me ? state(me) : { needLogin: true }) });
    if (!me && (call || p.startsWith('/media/'))) return json(res, { error: 'Hãy đăng nhập lại' }, 401);
    if (req.method === 'POST' && call === 'logout') { users.logout(who.token); for (const [k, v] of Object.entries(COOKIE(''))) res.setHeader(k, v); return json(res, { ok: true }); }
    if (req.method === 'POST' && call === 'snapshot') {
      const ch = channel(u.searchParams.get('ch')); if (!users.sees(me, ch)) throw new Error(NOPE); const d = await body(req, 30e6); if (d[0] !== 0xff || d[1] !== 0xd8) throw new Error('Ảnh không hợp lệ');
      const f = `CH${String(ch).padStart(2, '0')}_${stamp(Date.now())}.jpg`; fs.writeFileSync(path.join(MEDIA, f), d); return json(res, { file: f });
    }
    if (req.method === 'POST' && Object.hasOwn(api, call)) {
      const b = JSON.parse((await body(req, 1e5)).toString() || '{}'); allow(me, call, +b.ch); let r; working++; try { r = { ...(await api[call](b, me)) }; } finally { working--; } if (r.first) res.setHeader('Set-Cookie', COOKIE(users.grant(String(b.name).trim()))['Set-Cookie']); return json(res, { ok: true, ...r });
    }
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    if (call === 'machine') return json(res, await machine());
    if (call === 'library') { if (!users.may(me, 'playback')) throw new Error(NOPE); return json(res, library().filter((x) => users.sees(me, x.ch))); }
    if (call && !me.admin) throw new Error(NOPE); if (call === 'users') return json(res, users.view());
    if (call === 'config') {
      const d = managed(u.searchParams.get('dev')), r = await cf(d).overview(d); if (d.brand === 'dahua') { const e = r.channels.filter((c) => c.empty).map((c) => c.ch); if (String(e) !== String(d.empty || [])) { d.empty = e; saveDevs(); push(); } } if (brandcfg.sdkOnly(d) && !Object.keys(d.names || {}).length) { d.names = Object.fromEntries(r.channels.filter((c) => c.title).map((c) => [c.ch, c.title.slice(0, 40)])); saveDevs(); push(); await sleep(150); } return json(res, r);
    }
    if (call === 'dvr') return json(res, await dv(managed(u.searchParams.get('dev'))).overview(managed(u.searchParams.get('dev'))));
    if (call === 'liveinfo') return json(res, await cf(managed(u.searchParams.get('dev'))).liveInfo(managed(u.searchParams.get('dev'))));
    if (call === 'image') return json(res, await cf(managed(u.searchParams.get('dev'))).getImage(managed(u.searchParams.get('dev')), local(managed(u.searchParams.get('dev')), u.searchParams.get('ch'))));
    if (p.startsWith('/media/')) { const f = mediaFile(p.slice(7)); if (!users.may(me, 'playback') || !users.sees(me, +(/^CH(\d+)_/.exec(path.basename(f)) || [])[1])) throw new Error(NOPE); return file(req, res, f, u.searchParams.has('dl') ? { 'Content-Disposition': `attachment; filename="${path.basename(f)}"` } : {}); }
    const f = { '/': 'index.html', '/app.js': 'app.js', '/config.js': 'config.js', '/dvr.js': 'dvr.js', '/views.js': 'views.js', '/panel.js': 'panel.js', '/mic.js': 'mic.js', '/app.css': 'app.css', '/icon.svg': 'icon.svg' }[p];
    const csp = { 'Content-Security-Policy': `default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:${PORT}` };
    if (f && EXE) { res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', ...csp }); return res.end(Buffer.from(sea.getRawAsset(f))); }
    if (f) return file(req, res, path.join(PUB, f), csp);
    res.writeHead(404); res.end();
  } catch (e) { if (!res.headersSent) json(res, { error: e.message }, 400); else res.destroy(); }
});
let quitT = null;
// Đường nói từ giao diện tới loa camera. Mỗi đầu ghi một người nói một lúc.
const talking = new Set();
async function speak(w, n, d) {
  let t = null, gone = false; const say = (o) => w.send(JSON.stringify(o)), fin = () => { gone = true; talking.delete(d.id); if (t) t.stop(); t = null; }; if (talking.has(d.id)) { say({ error: 'Đang có người nói qua đầu ghi này' }); return setTimeout(() => w.shut(), 200); }
  talking.add(d.id); w.on('close', fin); w.on('binary', (b) => { if (t && b.length <= 8192 && b.length % 2 === 0) t.send(b); });
  try { t = await talk.open(d, chOf(n), d.template === 'hiksdk' ? null : source(d, chOf(n), 0), (why) => { say({ error: why || 'Camera đóng đường nói' }); setTimeout(() => w.shut(), 200); }); if (gone) { if (t) t.stop(); } else if (t) say({ ready: true }); }
  catch (e) { say({ error: e.message }); setTimeout(() => w.shut(), 200); }
}
server.on('upgrade', (req, sock) => {
  sock.on('error', () => {});
  if (req.headers.host !== `127.0.0.1:${PORT}` || req.headers.origin !== ORIGIN || !req.headers['sec-websocket-key']) return sock.destroy();
  try {
    const u = new URL(req.url, ORIGIN), who = users.who(req), me = who && who.user, open = () => { const w = ws.accept(req, sock); if (who) users.track(who.token, w); return w; };
    if (u.pathname === '/ws/state') {
      const w = open(); w.req = req; watchers.add(w); rested(); w.on('message', (t) => { try { const m = JSON.parse(t); w.away = !!m.away; w.exit = Math.min(86400, Math.max(0, +m.exit || 0)); rested(); } catch {} }); clearTimeout(quitT); wakeAll(); w.send(JSON.stringify(stateFor(req)));
      w.on('close', () => { watchers.delete(w); rested(); if (wantOpen) armQuit(); });
    } else if (!me || !users.sees(me, +u.searchParams.get('ch'))) sock.destroy();
    else if (u.pathname === '/ws/live') {
      const ch = channel(u.searchParams.get('ch')), s = getStream(ch, u.searchParams.get('s') !== 'main'); new Viewer(open(), s, users.may(me, 'sound'));
    } else if (u.pathname === '/ws/talk') {
      const n = channel(u.searchParams.get('ch')); if (!users.may(me, 'talk')) throw new Error('talk'); speak(open(), n, online(n));
    } else if (u.pathname === '/ws/playback') {
      const ch = channel(u.searchParams.get('ch')), d = devs.get(devOf(ch)); if (!users.may(me, 'playback') || !canPlay(d) || d.status !== 'ready') throw new Error('playback'); const at = Math.floor(+u.searchParams.get('at')); if (!(at > 0)) throw new Error('at'); new Playback(open(), ch, at, users.may(me, 'sound'));
    } else sock.destroy();
  } catch { sock.destroy(); }
});
// Cửa sổ báo khi không còn ai xem. Mọi cửa sổ đều nghỉ thì bớt việc chạy ngầm, và hết thời gian người dùng chọn thì thoát hẳn.
const busy = () => recorders.size || exporting || talking.size || working; let restT = null;
function rested() {
  clearTimeout(restT); resting = watchers.size > 0 && [...watchers].every((w) => w.away);
  if (!resting) { for (const d of late) if (devs.get(d.id) === d) wake(d); late.clear(); return; }
  if (!busy()) setTimeout(() => resting && !busy() && restBridges(), 5000).unref(); const wait = [...watchers].map((w) => w.exit); if (wait.every((t) => t > 0)) restT = setTimeout(restQuit, Math.max(...wait) * 1000);
}
function restQuit() { if (!resting) return; if (busy()) restT = setTimeout(restQuit, 30000); else quit(); }
// Đóng cửa sổ thì tự thoát, trừ khi đang ghi hình.
function armQuit() { clearTimeout(quitT); quitT = setTimeout(() => { if (!watchers.size) { if (recorders.size) armQuit(); else quit(); } }, 30000); }

function openWindow() {
  const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const exe = ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].flatMap((x) => bases.map((b) => path.join(b, x))).find((x) => fs.existsSync(x));
  if (!exe) return console.log('Mở trình duyệt Edge hoặc Chrome và vào: ' + ORIGIN);
  // Tắt bảng dịch trang và tiện ích của trình duyệt: cửa sổ này chỉ để chạy CamView.
  spawn(exe, ['--app=' + ORIGIN, '--start-maximized', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-features=Translate,msEdgeTranslate', '--user-data-dir=' + path.join(DATA, 'window')], { detached: true, stdio: 'ignore' }).unref();
}
const wantOpen = EXE ? !process.argv.includes('--no-open') : process.argv.includes('--open');
// Chạy không có cửa sổ console nên lỗi lúc mở phải báo bằng hộp thoại.
function fatal(text) {
  console.error(text); if (!wantOpen) process.exit(1);
  spawn('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms;[void][Windows.Forms.MessageBox]::Show('${text}','CamView')`], { windowsHide: true, stdio: 'ignore' }).on('close', () => process.exit(1));
}
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  http.get(ORIGIN + '/api/state', (r) => {
    let s = ''; r.on('data', (d) => (s += d));
    r.on('end', () => {
      if (!s.includes('"app":"camview"')) { return fatal(`Không mở được CamView: cổng ${PORT} đang bị chương trình khác dùng.`); }
      if (wantOpen) openWindow(); setTimeout(() => process.exit(0), 500);
    });
  }).on('error', () => fatal(`Không mở được CamView: cổng ${PORT} đang bị chương trình khác dùng.`));
});
// Hỏi GitHub có bản mới không: lúc mở và mỗi 6 giờ. Bản chạy từ mã nguồn thì không hỏi.
update.onChange(push); if (EXE || process.env.CAMVIEW_UPDATE_API) { setTimeout(() => update.check(), 5000).unref(); setInterval(() => { if (!resting) update.check(); }, 6 * 3600e3).unref(); }
server.listen(PORT, '127.0.0.1', () => { console.log('CamView đang chạy tại ' + ORIGIN); if (wantOpen) { openWindow(); armQuit(); } });
process.on('SIGINT', quit);
