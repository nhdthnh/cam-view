'use strict';
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const icon = (id, title, fn) => { const b = el('button', 'icon'); b.innerHTML = `<svg><use href="#i-${id}"/></svg>`; b.title = title; b.setAttribute('aria-label', title); b.onclick = (e) => { e.stopPropagation(); fn(b); }; return b; };
const pad = (n) => String(n).padStart(2, '0');
let toastT; const toast = (t) => { const x = $('#toast'); x.textContent = t; x.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => x.classList.remove('show'), 3500); };
async function post(name, data = {}) {
  const r = await fetch('/api/' + name, { method: 'POST', body: JSON.stringify(data) }), j = await r.json();
  if (!r.ok) { toast(j.error || 'Không thực hiện được'); throw new Error(j.error); } return j;
}
// Mỗi tài khoản có view và cách xếp riêng.
const prefKey = localStorage.camviewUser ? 'camview:' + localStorage.camviewUser : 'camview';
const pref = { layout: '4', quality: 'auto', fit: 'contain', pause: 'blur', order: [], views: [], view: 0, folded: [], ...JSON.parse(localStorage[prefKey] || '{}') };
const savePref = () => (localStorage[prefKey] = JSON.stringify(pref));
let S = null, page = 0, solo = 0, selected = 0, tiles = new Map(), soundCh = 0, tourT = null, view = 'live';
// Số camera dùng chung cho mọi đầu ghi: (số đầu ghi - 1) * 100 + kênh.
const devIdOf = (n) => Math.floor((n - 1) / 100) + 1, chanOf = (n) => ((n - 1) % 100) + 1, devById = (id) => S.devices.find((d) => d.id === id), devOf = (n) => devById(devIdOf(n));
const can = (right) => !!S && (S.me.admin || !!S.me.rights[right]), shut = (d, c) => d.hidden.includes(c) || d.deny.includes(c);
const hiddenCams = (d) => d.hidden.filter((c) => !d.deny.includes(c)).map((c) => (d.id - 1) * 100 + c), camsOf = (d) => Array.from({ length: d.channels }, (_, i) => i + 1).filter((c) => !shut(d, c)).map((c) => (d.id - 1) * 100 + c), allCams = () => S.devices.flatMap(camsOf);
const devName = (d) => d.label || d.host, camName = (n) => (S && S.names[n]) || 'Camera ' + chanOf(n);
const fullName = (n) => { const d = devOf(n); return !d ? `${camName(n)} (đầu ghi đã xoá)` : S.devices.length > 1 ? `${devName(d)} · ${camName(n)}` : camName(n); };

// ---------- âm thanh G.711 ----------
let actx = null, gain = null, playAt = 0;
const alaw = (a) => { a ^= 0x55; let t = (a & 15) << 4; const s = (a & 0x70) >> 4; t += s ? 0x108 : 8; if (s > 1) t <<= s - 1; return (a & 128 ? t : -t) / 32768; };
const ulaw = (u) => { u = ~u & 255; const t = ((((u & 15) << 3) + 0x84) << ((u & 0x70) >> 4)) - 0x84; return (u & 128 ? -t : t) / 32768; };
function playAudio(law, d) {
  if (!actx || !d.length) return;
  const b = actx.createBuffer(1, d.length, 8000), c = b.getChannelData(0), f = law === 3 ? alaw : ulaw;
  for (let i = 0; i < d.length; i++) c[i] = f(d[i]);
  schedule(b);
}
function schedule(b) {
  const now = actx.currentTime; if (playAt < now + 0.02 || playAt > now + 0.6) playAt = now + 0.08;
  const s = actx.createBufferSource(); s.buffer = b; s.connect(gain); s.start(playAt); playAt += b.duration;
}

// AAC: dùng bộ giải mã có sẵn của trình duyệt.
function aacDecoder(a) {
  if (!window.AudioDecoder) return null; const d = new AudioDecoder({ error: () => {}, output: (x) => { if (actx) { const b = actx.createBuffer(1, x.numberOfFrames, x.sampleRate); x.copyTo(b.getChannelData(0), { planeIndex: 0, format: 'f32-planar' }); schedule(b); } x.close(); } });
  try { d.configure({ codec: 'mp4a.40.' + a.type, sampleRate: a.rate, numberOfChannels: a.channels, description: Uint8Array.from(a.config.match(/../g), (h) => parseInt(h, 16)) }); } catch { return null; } return d;
}
// ---------- một ô camera: WebSocket -> bộ giải mã phần cứng -> canvas ----------
class Tile {
  constructor(ch) {
    this.ch = ch; this.frames = 0; this.zoom = 1; this.x = this.y = 0;
    const r = (this.root = el('div', 'tile')); r.draggable = true;
    this.canvas = el('canvas'); this.g = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.cap = el('div', 'cap'); this.stat = el('div', 'stat'); this.msg = el('div', 'msg', 'Đang kết nối…');
    const tools = el('div', 'tools');
    this.bSound = icon('sound', 'Nghe âm thanh', () => setSound(soundCh === ch ? 0 : ch)); this.bSound.hidden = true; this.vol = volSlider(); this.vol.hidden = true;
    this.bRec = icon('rec', 'Ghi hình', () => toggleRec(ch));
    this.zooms = [icon('zout', 'Thu nhỏ hình (Ctrl −)', () => this.zoomBy(1 / 1.5)), icon('zin', 'Phóng to hình (Ctrl +)', () => this.zoomBy(1.5))];
    this.zv = el('button', 'zv'); this.zv.hidden = true; this.zv.title = 'Về cỡ thường (Ctrl 0)'; this.zv.onclick = (e) => { e.stopPropagation(); this.zoomBy(0); };
    tools.append(...this.zooms, this.vol, this.bSound, icon('shot', 'Chụp ảnh', () => this.shot()), this.bRec, icon('one', 'Xem riêng / về lưới', () => setSolo(ch)));
    this.bOut = icon('close', 'Bỏ khỏi view', () => takeOut(ch)); tools.append(this.bOut);
    r.append(this.canvas, this.msg, this.cap, this.stat, this.zv, tools, sizer(this));
    r.onclick = () => select(ch); r.ondblclick = (e) => { if (!e.target.closest('button')) setSolo(ch); };
    r.addEventListener('wheel', (e) => { e.preventDefault(); const b = r.getBoundingClientRect(); if (e.deltaY) this.zoomBy(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - b.left, e.clientY - b.top); }, { passive: false });
    r.onpointerdown = (e) => { if (this.zoom > 1 && e.button === 0 && !e.target.closest('button')) { this.drag = [e.clientX - this.x, e.clientY - this.y]; r.setPointerCapture(e.pointerId); } };
    r.onpointermove = (e) => { if (this.drag) { this.x = e.clientX - this.drag[0]; this.y = e.clientY - this.drag[1]; this.place(); } };
    r.onpointerup = r.onpointercancel = () => (this.drag = null);
    r.ondragstart = (e) => { if (this.zoom > 1 || this.sizing) return e.preventDefault(); e.dataTransfer.setData('text/plain', ch); };
    dropZone(r, () => ({ c: ch }));
  }
  // f: số lần phóng thêm, 0 là về cỡ thường. px, py: điểm giữ yên, mặc định là giữa ô.
  zoomBy(f, px = this.root.clientWidth / 2, py = this.root.clientHeight / 2) {
    let z = Math.min(10, Math.max(1, this.zoom * f)); if (z < 1.02) z = 1;
    this.x = px - ((px - this.x) * z) / this.zoom; this.y = py - ((py - this.y) * z) / this.zoom; this.zoom = z; this.place();
  }
  place() {
    const w = this.root.clientWidth, h = this.root.clientHeight; if (this.w && this.h) { this.x *= w / this.w; this.y *= h / this.h; } this.w = w; this.h = h; // ô đổi cỡ thì giữ nguyên chỗ đang xem
    this.zv.hidden = this.zoom === 1; this.zv.textContent = this.zoom.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + '×'; this.x = Math.min(0, Math.max(w - w * this.zoom, this.x)); this.y = Math.min(0, Math.max(h - h * this.zoom, this.y));
    this.canvas.style.transform = this.zoom > 1 ? `translate(${this.x}px,${this.y}px) scale(${this.zoom})` : ''; this.root.draggable = this.zoom === 1;
  }
  open(stream) {
    if (this.stream === stream && this.ws) return;
    this.close(); this.stream = stream;
    const w = (this.ws = new WebSocket(this.url(stream))); w.binaryType = 'arraybuffer';
    w.onmessage = (e) => { if (this.ws !== w) return; if (typeof e.data === 'string') this.info(JSON.parse(e.data)); else this.data(e.data); };
    w.onclose = () => { if (this.ws !== w) return; this.ws = null; this.say('error', 'Mất kết nối, đang thử lại…'); this.again = setTimeout(() => this.open(stream), 2000); };
  }
  url(stream) { return `ws://${location.host}/ws/live?ch=${this.ch}&s=${stream}`; }
  close() {
    clearTimeout(this.again); clearTimeout(this.retryT); const w = this.ws; this.ws = null; if (w) { w.onclose = null; w.close(); }
    this.reset(); if (this.frame) { this.frame.close(); this.frame = null; } this.stream = null;
  }
  reset() { if (this.aac && this.aac.state !== 'closed') this.aac.close(); this.aac = null; if (this.dec && this.dec.state !== 'closed') this.dec.close(); this.dec = null; this.needKey = true; }
  say(state, text) { this.state = state; this.msg.textContent = text || ''; this.msg.hidden = !text; markCam(this.ch, state); }
  hears() { return soundCh === this.ch; }
  info(m) {
    if (m.codec) { this.cfg = m; this.setup(); this.bSound.hidden = !m.audio || !can('sound'); this.vol.hidden = soundCh !== this.ch || this.bSound.hidden; if (this.ch === P.ch) panelSync(); if (soundCh === this.ch) this.ws.send('audio1'); }
    else if (m.state === 'error') { this.reset(); this.say('error', 'Không có hình. ' + m.text + '. Đang thử lại…'); }
    else if (m.state === 'connecting') this.say('connecting', 'Đang kết nối…');
  }
  setup() {
    this.reset(); if (!window.VideoDecoder) return this.say('error', 'Trình duyệt này quá cũ, hãy dùng Edge hoặc Chrome mới.');
    const d = (this.dec = new VideoDecoder({
      output: (f) => { if (this.dec !== d) return f.close(); if (this.frame) this.frame.close(); else requestAnimationFrame(() => this.draw()); this.frame = f; },
      // Card màn hình hết chỗ giải mã (thường khi mở nhiều ô): H.264 chuyển sang giải bằng phần mềm; vẫn hỏng thì báo rõ và tự thử lại sau 10 giây, không bỏ hẳn.
      error: (e) => {
        if (this.dec !== d) return; this.dec = null; this.needKey = true; const avc = /^avc/.test(this.cfg.codec);
        if (e.name === 'NotSupportedError' && !(avc && !this.soft)) return this.say('error', this.unsupported());
        this.errAt = performance.now(); this.broken = (this.broken || 0) + 1; if (avc && !this.soft && (this.broken >= 2 || e.name === 'NotSupportedError')) { this.soft = true; this.broken = 0; }
        if (this.broken < 5) return this.setup();
        this.say('error', `Không giải mã được hình (${/^hev/.test(this.cfg.codec) ? 'H.265' : 'H.264'}: ${e.message || e.name}). ${/^hev/.test(this.cfg.codec) ? 'Máy này chỉ giải H.265 bằng card màn hình; mở ít ô hơn hoặc đổi luồng phụ sang H.264.' : 'Hãy mở ít ô hơn.'} Tự thử lại sau 10 giây…`);
        clearTimeout(this.retryT); this.retryT = setTimeout(() => { if (this.ws && this.cfg) { this.broken = 0; this.soft = false; this.setup(); } }, 10000);
      },
    }));
    const { codec, width, height } = this.cfg; // phải báo cỡ hình: với H.265, Edge không tự đọc mà coi là 1280x720 rồi cắt mất phần còn lại
    try { d.configure({ codec, optimizeForLatency: true, ...(this.soft ? { hardwareAcceleration: 'prefer-software' } : {}), ...(width > 0 && height > 0 ? { codedWidth: width, codedHeight: height } : {}) }); } catch { this.dec = null; this.say('error', this.unsupported()); }
  }
  unsupported() { return /^hev/.test(this.cfg.codec) ? 'Máy này chưa giải mã được H.265. Hãy đổi luồng của camera sang H.264.' : 'Không hỗ trợ chuẩn hình ' + this.cfg.codec; }
  data(buf) {
    const v = new DataView(buf), t = v.getUint8(0);
    if (t > 2) { if (!this.hears()) return; if (t !== 5) return playAudio(t, new Uint8Array(buf, 1)); if (!this.aac || this.aac.state !== 'configured') this.aac = this.cfg.aac && aacDecoder(this.cfg.aac); if (this.aac) this.aac.decode(new EncodedAudioChunk({ type: 'key', timestamp: performance.now() * 1000, data: new Uint8Array(buf, 1) })); return; }
    const d = this.dec; if (!d || d.state !== 'configured') return;
    if (d.decodeQueueSize > 30) this.needKey = true; // tụt lại quá xa: bỏ tới khung khoá kế
    if (this.needKey && t !== 1) return; this.needKey = false;
    try { d.decode(new EncodedVideoChunk({ type: t === 1 ? 'key' : 'delta', timestamp: v.getFloat64(1), data: new Uint8Array(buf, 9) })); } catch { this.setup(); }
  }
  draw() {
    const f = this.frame; this.frame = null; if (!f) return;
    if (this.canvas.width !== f.displayWidth || this.canvas.height !== f.displayHeight) { this.canvas.width = f.displayWidth; this.canvas.height = f.displayHeight; }
    this.g.drawImage(f, 0, 0); f.close(); this.frames++; if (!this.broken || performance.now() - this.errAt > 5000) { this.broken = 0; clearTimeout(this.retryT); }
    if (this.state !== 'playing') this.say('playing', '');
  }
  shot() {
    if (this.state !== 'playing') return toast('Camera chưa có hình để chụp');
    this.canvas.toBlob(async (b) => { const r = await fetch('/api/snapshot?ch=' + this.ch, { method: 'POST', body: b }); toast(r.ok ? `Đã lưu ảnh ${fullName(this.ch)}` : 'Không lưu được ảnh'); }, 'image/jpeg', 0.93);
  }
  label() {
    const dv = devOf(this.ch); this.cap.replaceChildren(camName(this.ch), ...(dv && S.devices.length > 1 ? [el('small', '', devName(dv))] : [])); this.root.title = fullName(this.ch); const r = S.recording[this.ch];
    this.bRec.hidden = !can('record'); this.bRec.setAttribute('aria-pressed', !!r); this.bRec.classList.toggle('rec', !!r); this.bSound.setAttribute('aria-pressed', soundCh === this.ch); this.vol.hidden = soundCh !== this.ch || this.bSound.hidden;
    this.root.classList.toggle('sel', selected === this.ch && !solo);
  }
  tick(sec) {
    const r = S.recording[this.ch], t = r ? Math.floor((Date.now() - r.since) / 1000) : 0; this.stat.textContent = '';
    if (r) this.stat.append(el('b', '', r.error ? 'LỖI GHI' : r.live ? `GHI ${pad(Math.floor(t / 60))}:${pad(t % 60)}` : 'CHỜ GHI'));
    this.stat.append(this.state === 'playing' ? `${this.canvas.height}p ${Math.round(this.frames / sec)} hình/s` : ''); this.frames = 0;
  }
}

// ---------- lưới ----------
const LAYOUTS = { 1: [1, 1], 4: [2, 4], '1+5': [3, 6], '1+7': [4, 8], 9: [3, 9], '1+12': [4, 13], 16: [4, 16], 25: [5, 25], 36: [6, 36], 64: [8, 64] }, BIG = { '1+5': 2, '1+7': 3, '1+12': 2 };
const order = () => { const v = curView(); if (v) return reading(v.items).map((i) => i.c); const all = allCams(), o = pref.order.filter((c) => all.includes(c)); for (const c of all) if (!o.includes(c)) o.push(c); return o; };
function swap(a, b) { if (!a || a === b) return; const o = order(), i = o.indexOf(a), j = o.indexOf(b); if (i < 0 || j < 0) return; [o[i], o[j]] = [o[j], o[i]]; pref.order = o; savePref(); layout(); }
function closeTiles() { for (const t of tiles.values()) { t.close(); t.root.remove(); } tiles.clear(); }
function layout() {
  if (!ready() || view !== 'live' || asleep) return;
  const v = curView(), grid = $('#grid'), o = order(), [cols, per] = LAYOUTS[pref.layout], pages = v ? 1 : Math.max(1, Math.ceil(o.length / per)); page = (page + pages) % pages; if (solo && !o.includes(solo)) solo = 0;
  const show = solo ? [solo] : v ? o : o.slice(page * per, page * per + per), n = solo ? 1 : v ? v.n : cols;
  for (const [ch, t] of tiles) if (!show.includes(ch)) { t.close(); t.root.remove(); tiles.delete(ch); markCam(ch, ''); }
  for (const c of grid.querySelectorAll('.cell')) c.remove();
  grid.style.gridTemplate = `repeat(${n}, minmax(0, 1fr)) / repeat(${n}, minmax(0, 1fr))`;
  grid.classList.toggle('fill', pref.fit === 'fill'); grid.classList.toggle('edit', !!v && !solo);
  show.forEach((ch, i) => {
    let t = tiles.get(ch); if (!t) tiles.set(ch, (t = new Tile(ch)));
    const it = v && !solo && v.items.find((x) => x.c === ch), big = it ? it.w * 2 >= v.n : !solo && BIG[pref.layout] && i === 0; t.root.style.gridArea = it ? area(it) : big ? `span ${BIG[pref.layout]} / span ${BIG[pref.layout]}` : ''; t.bOut.hidden = !v;
    if (grid.children[i] !== t.root) grid.insertBefore(t.root, grid.children[i] || null);
    t.place(); t.label();
    t.open(pref.quality !== 'auto' ? pref.quality : show.length === 1 || big ? 'main' : 'sub');
  });
  if (v && !solo) grid.append(...emptyCells(v));
  const at = pref.views.indexOf(v), steps = solo ? o.length : v ? pref.views.length : pages;
  $('#back').hidden = !solo; $('#page').textContent = solo ? fullName(solo) : v ? `${at + 1} / ${steps}` : `${page + 1} / ${pages}`; $('#prev').disabled = $('#next').disabled = steps < 2;
  for (const b of $('#layouts').children) b.setAttribute('aria-pressed', !solo && (v ? b.dataset.k === String(v.n * v.n) : b.dataset.k === pref.layout));
  if (soundCh && !show.includes(soundCh)) setSound(0);
}
function select(ch) { selected = ch; for (const t of tiles.values()) t.label(); drawCams(); }
function setSolo(ch) { for (const t of tiles.values()) t.zoomBy(0); solo = solo === ch ? 0 : ch; selected = ch; layout(); drawCams(); }
function go(d) { if (solo) { const o = order(); solo = selected = o[(o.indexOf(solo) + d + o.length) % o.length]; drawCams(); } else if (curView()) return openView(pref.views[(pref.views.indexOf(curView()) + d + pref.views.length) % pref.views.length].id); else page += d; layout(); }
function setSound(ch) {
  const old = tiles.get(soundCh); if (old && old.ws && old.ws.readyState === 1) old.ws.send('audio0'); soundCh = ch;
  if (ch) { if (!actx) { actx = new AudioContext(); gain = actx.createGain(); gain.gain.value = volume(); gain.connect(actx.destination); } actx.resume(); const t = tiles.get(ch); if (t && t.ws && t.ws.readyState === 1) t.ws.send('audio1'); }
  for (const t of tiles.values()) t.label();
}
// Bấm một camera trong danh sách: giữ nguyên lưới, lật tới trang có camera đó và viền sáng ô. Đang xem riêng thì đổi sang camera vừa bấm.
function focusCam(ch) {
  if (solo) { if (solo !== ch) setSolo(ch); return; }
  if (!curView()) { const p = Math.floor(order().indexOf(ch) / LAYOUTS[pref.layout][1]); if (p !== page) { page = p; layout(); } } select(ch);
}
$('#back').onclick = () => { if (solo) setSolo(solo); };
const toggleRec = (ch) => post('record', { ch, on: !S.recording[ch] }).catch(() => {});
for (const k of ['1', '4', '1+5', '1+7', '9', '1+12', '16', '25', '36', '64']) { const b = el('button', '', k); b.dataset.k = k; b.title = `Chia ${k} ô`; b.onclick = () => { if (curView()) return gridTo(k); pref.layout = k; solo = 0; page = 0; savePref(); layout(); }; $('#layouts').append(b); }
$('#prev').onclick = () => go(-1); $('#next').onclick = () => go(1);
$('#tour').onclick = (e) => { const b = e.currentTarget; if (tourT) { clearInterval(tourT); tourT = null; } else tourT = setInterval(() => { if (!asleep) go(1); }, (pref.tour || 10) * 1000); b.setAttribute('aria-pressed', !!tourT); };
$('#tourSecs').value = pref.tour || 10; $('#tourSecs').onchange = (e) => { pref.tour = +e.target.value; savePref(); if (tourT) { $('#tour').onclick({ currentTarget: $('#tour') }); $('#tour').onclick({ currentTarget: $('#tour') }); } };
for (const k of ['quality', 'fit']) { $('#' + k).value = pref[k]; $('#' + k).onchange = (e) => { pref[k] = e.target.value; savePref(); layout(); }; }
const full = () => (document.fullscreenElement ? document.exitFullscreen() : $('#live').requestFullscreen()); $('#full').onclick = full;
addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, video, #panel button, dialog *') || e.ctrlKey || e.altKey || $('#app').hidden || view !== 'live') return;
  if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'f' || e.key === 'F') full(); else if (e.key === 'Escape' && solo) setSolo(solo);
});
// Ctrl + − 0: phóng hình trong ô đang rê chuột, không có thì ô đang chọn. Chặn Edge phóng cả giao diện khi đang xem hình.
let hover = null; addEventListener('pointerover', (e) => (hover = e.target.closest ? e.target.closest('.tile') : null)); document.addEventListener('pointerleave', () => (hover = null));
const watching = () => !$('#app').hidden && (view === 'live' || view === 'library' && !!dvr);
const zoomTile = () => { const l = view === 'live' ? [...tiles.values()] : dvr ? [dvr] : []; return l.find((t) => t.root === hover) || l.find((t) => t.ch === (solo || selected)) || (l.length === 1 ? l[0] : null); };
addEventListener('keydown', (e) => {
  if (!e.ctrlKey || e.altKey || !watching()) return; const f = { '+': 1.5, '=': 1.5, '-': 1 / 1.5, _: 1 / 1.5, 0: 0 }[e.key]; if (f === undefined) return;
  e.preventDefault(); const t = zoomTile(); if (t) t.zoomBy(f);
});
addEventListener('wheel', (e) => { if (e.ctrlKey && watching()) e.preventDefault(); }, { passive: false });
addEventListener('resize', () => { for (const t of [...tiles.values(), ...(dvr ? [dvr] : [])]) t.place(); });
// Cửa sổ không ở trên cùng (hoặc bị thu nhỏ) quá 5 giây thì ngừng lấy hình để nhẹ mạng, giữ lại hình cuối. Việc ghi hình về máy vẫn tiếp tục.
let asleep = false, awayT = null, dvrHeld = false;
const isAway = () => !document.pictureInPictureElement && (document.hidden || pref.pause === 'blur' && !document.hasFocus());
function fallAsleep() {
  awayT = null; if (!isAway()) return; asleep = true; $('#asleep').hidden = false; $('#live').classList.add('asleep');
  for (const t of tiles.values()) { t.close(); t.say('', ''); } if (dvr && !dPaused) { dvrHeld = true; setPause(true); }
  tellAway();
}
function checkAway() {
  if (isAway()) { if (!asleep && !awayT) awayT = setTimeout(fallAsleep, 5000); return; }
  clearTimeout(awayT); awayT = null; if (!asleep) return; asleep = false; $('#asleep').hidden = true; $('#live').classList.remove('asleep'); if (dvrHeld && dvr) setPause(false); dvrHeld = false; tellAway(); layout();
}
// Báo phần mềm nền là không còn ai xem, hết thời gian đã chọn thì nó thoát hẳn. Không thoát khi đang sửa dở, đang nói hoặc đang tuần tra.
const editing = () => !$('#login').hidden || !!document.querySelector('dialog[open]') || (view === 'config' && [...document.querySelectorAll('#config [data-was]')].some((i) => i.value !== i.dataset.was) || view === 'config' && [...document.querySelectorAll('#config input[type=password]')].some((i) => i.value)) || patrols.size > 0 || !!talkNow;
let stateWs = null, told = '';
function tellAway() { const m = JSON.stringify({ away: asleep, exit: asleep && !editing() ? (pref.quitAfter ?? 3) * 60 : 0 }); if (m !== told && stateWs && stateWs.readyState === 1) { told = m; stateWs.send(m); } }
function drawQuitAfter() { const n = pref.quitAfter ?? 3; $('#quitAfter').value = n; $('#asleepQuit').textContent = n ? `Không quay lại trong ${n} phút thì CamView tự thoát (trừ khi đang ghi hình).` : ''; }
$('#quitAfter').onchange = (e) => { pref.quitAfter = +e.target.value; savePref(); drawQuitAfter(); tellAway(); }; drawQuitAfter();
document.addEventListener('visibilitychange', checkAway); for (const e of ['focus', 'blur', 'pageshow']) addEventListener(e, () => setTimeout(checkAway));
$('#pause').value = pref.pause; $('#pause').onchange = (e) => { pref.pause = e.target.value; savePref(); checkAway(); }; setTimeout(checkAway);

// ---------- danh sách camera ----------
const camState = {}, unfolded = new Set();
const hideCam = (chs, on) => post('hide', { dev: devIdOf(chs[0]), chs: chs.map(chanOf), on }).catch(() => {});
// Dòng cuối mỗi đầu ghi: các kênh đang ẩn, bấm để xem và hiện lại.
function hiddenRows(d) {
  const list = hiddenCams(d); if (!list.length) return []; const open = unfolded.has(d.id), more = el('li', 'more'), b = el('button', 'name', `${list.length} kênh đang ẩn`); b.title = open ? 'Thu gọn' : 'Xem các kênh đang ẩn'; b.setAttribute('aria-expanded', open); b.onclick = () => { if (open) unfolded.delete(d.id); else unfolded.add(d.id); drawCams(); }; more.append(b);
  return [more, ...(open ? list : []).map((ch) => { const li = el('li', 'more'), n = el('span', 'name', camName(ch)), s = el('button', 'back', 'Hiện lại'); s.onclick = () => hideCam([ch], false); li.append(n, s); return li; })];
}
const camRow = (n) => $('#cams').querySelector(`li[data-n="${n}"]`);
function markCam(ch, s) { camState[ch] = s; const li = camRow(ch); if (li) { li.classList.remove('playing', 'error', 'connecting'); if (s) li.classList.add(s); } }
function drawCams() {
  if ($('#cams input')) return; // đang đổi tên
  if (dragging) { redrawCams = true; return; }
  panelSync(); const v = curView(), top = $('#cams').scrollTop, q = plain($('#find').value), hit = (c) => !q || plain(fullName(c) + ' ' + devOf(c).host).includes(q), only = $('#findOn').value, pass = (c) => hit(c) && (only === 'all' || (only === 'rec' ? !!S.recording[c] : devOf(c).status === 'ready' && camState[c] !== 'error'));
  $('#cams').replaceChildren(...S.devices.map((d) => {
    const box = el('section', 'dev ' + d.status), head = el('div', 'head'), folded = !q && pref.folded.includes(d.id), t = el('button', 'name'), ul = el('ul');
    t.append(el('i'), el('span', '', devName(d))); t.title = folded ? 'Mở danh sách' : 'Thu gọn danh sách'; t.setAttribute('aria-expanded', !folded); t.onclick = () => { pref.folded = folded ? pref.folded.filter((x) => x !== d.id) : [...pref.folded, d.id]; savePref(); drawCams(); };
    head.append(t); if (v) head.append(icon('add', 'Thêm mọi camera của đầu ghi này vào view', () => addCams(camsOf(d)))); if (S.me.admin) head.append(icon('edit', 'Sửa đầu ghi', () => openForm(d)), icon('del', 'Xoá khỏi CamView', () => removeDev(d))); box.append(head); const mine = camsOf(d).filter(pass); if (!mine.length && (q || only !== 'all')) return null;
    if (d.status !== 'ready') box.append(el('p', 'why', d.status === 'error' ? d.error : 'Đang kết nối…')); if (folded) return box;
    ul.append(...mine.map((ch) => {
      const li = el('li', [camState[ch], (solo || selected) === ch ? 'on' : ''].filter(Boolean).join(' ')), b = el('button', 'name'), rec = !!S.recording[ch]; li.dataset.n = ch; li.draggable = true; li.ondragstart = (e) => e.dataTransfer.setData('text/plain', ch);
      b.append(el('i'), el('span', '', camName(ch))); b.title = camName(ch) + ': bấm để tìm trong lưới, bấm đúp để xem riêng, hoặc kéo vào lưới'; b.onclick = (e) => { if (view !== 'live') show('live'); if (v && !v.items.some((i) => i.c === ch)) { toast('Camera này chưa có trong view. Kéo vào lưới hoặc bấm dấu cộng.'); return; } if (e.detail === 2) { if (solo !== ch) setSolo(ch); } else if (e.detail < 2) focusCam(ch); };
      const r = icon('rec', rec ? 'Dừng ghi' : 'Ghi hình', () => toggleRec(ch)); if (rec) r.classList.add('rec'); li.append(b);
      if (v) { const inn = v.items.some((i) => i.c === ch); li.classList.toggle('out', !inn); if (!inn) li.append(icon('add', 'Thêm vào view', () => addCams([ch]))); }
      if (S.me.admin) li.append(icon('edit', 'Đổi tên', () => rename(li, ch)), icon('del', 'Bỏ khỏi CamView', () => { if (!rec || confirm(`${camName(ch)} đang được ghi về máy. Bỏ camera này và dừng ghi?`)) hideCam([ch], true); })); if (can('record')) li.append(r); return li;
    }), ...(S.me.admin && !q ? hiddenRows(d) : [])); box.append(ul); return box;
  }).filter(Boolean)); $('#cams').scrollTop = top;
  $('#recAll').textContent = Object.keys(S.recording).length ? 'Dừng ghi tất cả' : 'Ghi tất cả camera';
}
// Tìm không phân biệt hoa thường và dấu.
const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
$('#find').oninput = $('#findOn').onchange = () => drawCams();
// Kéo một ô ra danh sách là bỏ camera đó khỏi view.
$('#cams').ondragover = (e) => { if (curView()) e.preventDefault(); }; $('#cams').ondrop = (e) => { e.preventDefault(); const c = +e.dataTransfer.getData('text/plain'); if (c && curView() && curView().items.some((i) => i.c === c)) later(() => takeOut(c)); };
async function removeDev(d) {
  const rec = camsOf(d).some((c) => S.recording[c]); if (!confirm(`Xoá ${devName(d)} khỏi CamView?${rec ? ' Việc ghi hình các camera này về máy sẽ dừng.' : ''} Camera của nó cũng rời khỏi các view. Bản ghi trên đầu ghi và trên máy này vẫn còn.`)) return;
  await post('devremove', { id: d.id }).catch(() => {});
}
function rename(li, ch) {
  const i = el('input'); i.value = camName(ch); i.maxLength = 40; i.style.width = '100%'; li.replaceChildren(i); i.focus(); i.select(); let done = false;
  const end = (ok) => { if (done) return; done = true; const v = i.value; i.remove(); if (ok) post('rename', { ch, name: v }).catch(() => {}); drawCams(); };
  i.onblur = () => end(true); i.onkeydown = (e) => { if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); };
}
$('#recAll').onclick = async () => { const on = !Object.keys(S.recording).length; for (const ch of allCams()) if (on !== !!S.recording[ch]) await post('record', { ch, on }).catch(() => {}); };

// ---------- xem lại từ ổ cứng đầu ghi ----------
class DvrTile extends Tile {
  constructor(ch, at) {
    super(ch); this.at = at; const r = this.root; r.onclick = r.ondblclick = r.ondragover = r.ondragleave = r.ondrop = null; r.querySelector('.sizer').remove(); r.ondragstart = (e) => e.preventDefault();
    r.querySelector('.tools').replaceChildren(...this.zooms); this.cap.textContent = fullName(ch); this.open('main');
  }
  url() { return `ws://${location.host}/ws/playback?ch=${this.ch}&at=${this.at}`; }
  hears() { return dSound; }
  open(s) { super.open(s); this.ws.onclose = () => { this.ws = null; this.say('error', 'Mất kết nối. Bấm Xem để thử lại.'); }; this.ws.onopen = () => { if (!this.ws) return; this.ws.send('speed:' + $('#dSpeed').value); if (dSound) this.ws.send('audio1'); }; }
  say(state, text) { this.state = state; this.msg.textContent = text || ''; this.msg.hidden = !text; }
  info(m) { if (m.time) { this.at = m.time; showAt(m.time); } else if (m.ended) { this.say('ended', m.ended); this.msg.style.background = '#0b0d0ecc'; } else if (m.state === 'connecting') this.say('connecting', 'Đang tìm bản ghi trên đầu ghi…'); else { super.info(m); if (m.codec) drawDvrSound(); } }
}
let dvr = null, dPaused = false, dSound = false;
// Tiếng khi xem lại: camera phải có micro; tua nhanh hoặc chậm thì đầu bên kia tự tắt tiếng.
function drawDvrSound() { const b = $('#dSound'), has = !!(dvr && dvr.cfg && dvr.cfg.audio); b.hidden = !can('sound'); b.disabled = !!dvr && !!dvr.cfg && !has; b.title = dvr && dvr.cfg && !has ? 'Bản ghi này không có tiếng (camera không có micro hoặc chưa bật ghi tiếng)' : 'Nghe tiếng của bản ghi. Chỉ có tiếng khi xem ở tốc độ 1×.'; b.setAttribute('aria-pressed', dSound); b.textContent = dSound ? 'Tắt tiếng' : 'Nghe tiếng'; $('#dVol').hidden = b.hidden || b.disabled || !dSound; }
$('#dSound').onclick = () => { dSound = !dSound; if (dSound) { if (!actx) { actx = new AudioContext(); gain = actx.createGain(); gain.gain.value = volume(); gain.connect(actx.destination); } actx.resume(); } if (dvr && dvr.ws && dvr.ws.readyState === 1) dvr.ws.send(dSound ? 'audio1' : 'audio0'); drawDvrSound(); };
const dayOf = (t) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }, clockOf = (t) => new Date(t * 1000).toTimeString().slice(0, 8);
const wanted = () => Math.floor(new Date(`${$('#dDay').value}T${$('#dTime').value || '00:00:00'}`).getTime() / 1000);
function showAt(t) {
  const c = clockOf(t), p = (secOf(c.replace(/:/g, '')) / 864).toFixed(3); $('#dNow').textContent = `${new Date(t * 1000).toLocaleDateString('vi-VN')} ${c}`; $('#dTrack i').style.left = p + '%'; const s = $('#dTrack span'); s.textContent = c; s.style.left = p > 88 ? 'auto' : `calc(${p}% + 7px)`; s.style.right = p > 88 ? `calc(${100 - p}% + 7px)` : 'auto';
  if (!['dDay', 'dTime'].includes(document.activeElement.id)) { $('#dDay').value = dayOf(t); $('#dTime').value = c; }
}
function playDvr(t) {
  if (!t) return toast('Hãy chọn ngày và giờ'); t = Math.min(t, Math.floor(Date.now() / 1000) - 15); stopDvr(); document.activeElement.blur(); showAt(t);
  if (!rangeSet) setRange(t); dvr = new DvrTile(+$('#dCam').value, t); $('#dvrView').replaceChildren(dvr.root); setPause(false);
}
function stopDvr() { if (dvr) { dvr.close(); dvr.root.remove(); dvr = null; } }
function setPause(p) { dPaused = p; $('#dPause').textContent = p ? 'Tiếp tục' : 'Tạm dừng'; if (dvr && dvr.ws && dvr.ws.readyState === 1) dvr.ws.send(p ? 'pause' : 'play'); }
// Hikvision và Dahua phát lại theo tốc độ thật, không tua nhanh được.
function speeds() { const d = devOf(+$('#dCam').value), slow = !!d && d.realtime; for (const o of $('#dSpeed').options) o.hidden = o.disabled = slow && +o.value > 1; if (slow && +$('#dSpeed').value > 1) $('#dSpeed').value = '1'; }
function drawDvr() {
  const s = $('#dCam'), v = +s.value || selected, list = S.devices.filter((d) => d.playback);
  s.replaceChildren(...list.map((d) => { const g = el('optgroup'); g.label = devName(d); g.append(...camsOf(d).map((n) => { const o = el('option', '', camName(n)); o.value = n; return o; })); return g; })); s.value = v; if (!s.value && s.options.length) s.selectedIndex = 0; speeds();
  if (!$('#dDay').value) showAt(Math.floor(Date.now() / 1000) - 600); if (!$('#dFrom').value) setRange(wanted()); drawDvrSound(); if (!dvr) $('#dvrView').replaceChildren(el('div', 'tile')), ($('#dvrView .tile').append(el('div', 'msg', 'Chọn camera, ngày giờ rồi bấm Xem, hoặc bấm vào thanh thời gian.')));
}
for (let i = 0; i <= 24; i += 2) $('#dHours').append(el('span', '', i + 'h'));
$('#dGo').onclick = () => playDvr(wanted()); $('#dCam').onchange = () => { speeds(); if (dvr) playDvr(dvr.at); }; $('#dPause').onclick = () => dvr && setPause(!dPaused);
$('#dSpeed').onchange = (e) => { if (dvr && dvr.ws && dvr.ws.readyState === 1) dvr.ws.send('speed:' + e.target.value); };
for (const b of document.querySelectorAll('[data-skip]')) b.onclick = () => playDvr((dvr ? dvr.at : wanted()) + +b.dataset.skip);
$('#dTrack').onclick = (e) => { const b = $('#dTrack').getBoundingClientRect(), day = new Date(`${$('#dDay').value}T00:00:00`).getTime() / 1000; playDvr(Math.floor(day + ((e.clientX - b.left) / b.width) * 86399)); };
$('#dShot').onclick = () => (dvr ? dvr.shot() : toast('Hãy mở một bản ghi trước'));
// Tải theo khoảng ngày giờ. Hikvision, Dahua gửi bản ghi theo tốc độ thật nên tải 1 giờ mất khoảng 1 giờ.
const local = (t) => { const d = new Date(t * 1000); return `${dayOf(t)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }, fromLocal = (v) => Math.floor(new Date(v).getTime() / 1000);
function setRange(t) { $('#dFrom').value = local(t); $('#dTo').value = local(Math.min(t + 300, Math.floor(Date.now() / 1000) - 15)); }
let rangeSet = false; for (const k of ['#dFrom', '#dTo']) $(k).oninput = () => { rangeSet = true; }; // tự sửa khoảng thì thôi tự đặt theo giờ đang xem
$('#dHere').onclick = () => setRange(dvr ? dvr.at : wanted());
$('#dExport').onclick = async () => {
  const a = fromLocal($('#dFrom').value), b = fromLocal($('#dTo').value); if (!(a > 0) || !(b > 0)) return toast('Hãy chọn giờ bắt đầu và kết thúc'); if (b - a < 10) return toast('Giờ kết thúc phải sau giờ bắt đầu');
  if (b - a > 7 * 86400) return toast('Mỗi lần tải tối đa 7 ngày'); const h = (b - a) / 3600;
  const x = $('#dExport'); x.disabled = true; x.textContent = 'Chọn nơi lưu…';
  try { const r = await post('export', { ch: +$('#dCam').value, at: a, to: b }); if (r.cancelled) toast('Chưa tải: bạn chưa chọn nơi lưu'); else if (r.realtime && h >= 0.5) toast(`Đầu ghi này gửi bản ghi theo tốc độ thật: tải ${h >= 1 ? h.toFixed(1).replace('.0', '') + ' giờ' : Math.round(h * 60) + ' phút'} mất khoảng chừng ấy thời gian.`); } catch {}
  x.disabled = !!S.exporting; if (!S.exporting) x.textContent = 'Tải về';
};
$('#dStop').onclick = () => S.exporting && confirm('Dừng tải? Các giờ đã tải xong vẫn được giữ.') && post('exportstop', { ch: S.exporting.ch }).catch(() => {});
let src = 'dvr';
function showSrc(s) { const any = S.devices.some((d) => d.playback); if (!any) s = 'pc'; src = s; $('#source').hidden = !any; $('#dvr').hidden = s !== 'dvr'; $('#pc').hidden = s !== 'pc'; for (const b of $('#source').children) b.setAttribute('aria-pressed', b.dataset.src === s); if (s === 'dvr') { $('#video').pause(); drawDvr(); } else { stopDvr(); loadLib(); } }
for (const b of $('#source').children) b.onclick = () => showSrc(b.dataset.src);

// ---------- xem lại đoạn đã lưu trên máy ----------
let lib = [], cur = null;
const secOf = (t) => +t.slice(0, 2) * 3600 + +t.slice(2, 4) * 60 + +t.slice(4, 6), hm = (t) => `${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}`;
async function loadLib() {
  lib = await (await fetch('/api/library')).json(); const days = [...new Set(lib.map((x) => x.day))], d = $('#day'), keep = d.value;
  d.replaceChildren(...days.map((x) => { const o = el('option', '', `${x.slice(6)}/${x.slice(4, 6)}/${x.slice(0, 4)}`); o.value = x; return o; })); if (days.includes(keep)) d.value = keep; d.disabled = !days.length;
  drawLib(); if (!cur) play(null);
}
function drawLib() {
  const L = lib.filter((x) => x.day === $('#day').value), v = L.filter((x) => x.type === 'mp4'), tl = $('#timeline'); tl.replaceChildren();
  for (const ch of [...new Set(v.map((x) => x.ch))].sort((a, b) => a - b)) {
    const lane = el('div', 'lane'), tr = el('div', 'track');
    for (const x of v.filter((y) => y.ch === ch)) { const b = el('button', cur === x.file ? 'on' : ''); b.style.left = secOf(x.time) / 864 + '%'; b.style.width = x.secs / 864 + '%'; b.title = hm(x.time); b.setAttribute('aria-label', `${fullName(ch)} ${hm(x.time)}`); b.onclick = () => play(x); tr.append(b); }
    lane.append(el('span', '', fullName(ch)), tr); tl.append(lane);
  }
  if (v.length) { const h = el('div', 'lane'), s = el('div', 'hours'); for (let i = 0; i <= 24; i += 4) s.append(el('span', '', i + 'h')); h.append(el('span'), s); tl.append(h); }
  $('#files').replaceChildren(...L.map((x) => { const li = el('li'), b = el('button', cur === x.file ? 'on' : ''); b.append(el('span', '', hm(x.time)), el('span', '', fullName(x.ch)), el('span', '', x.type === 'mp4' ? 'Video' : 'Ảnh'), el('span', '', x.secs ? `${Math.floor(x.secs / 60)} phút ${x.secs % 60} giây` : ''), el('span', '', (x.size / 1048576).toFixed(1) + ' MB')); b.onclick = () => play(x); li.append(b); return li; }));
}
function play(x) {
  cur = x && x.file; const v = $('#video'), p = $('#photo'), url = x && '/media/' + x.file, mp4 = x && x.type === 'mp4';
  v.pause(); v.hidden = !mp4; p.hidden = !x || mp4; if (mp4) { v.src = url; v.playbackRate = +$('#speed').value; v.play().catch(() => {}); } else v.removeAttribute('src'); if (x && !mp4) p.src = url;
  $('#playerEmpty').textContent = x ? '' : lib.length ? 'Chọn một đoạn bên dưới để xem.' : 'Chưa có đoạn ghi nào trên máy này. Bấm nút ghi ở một camera, đoạn ghi sẽ hiện tại đây.';
  $('#playName').textContent = x ? `${fullName(x.ch)}, ${hm(x.time)}` : ''; $('#playbar').hidden = !x; $('#step').hidden = !mp4; for (const b of document.querySelectorAll('[data-vskip]')) b.hidden = !mp4; $('#speed').parentElement.hidden = !mp4; if (x) $('#download').href = url + '?dl'; drawLib();
}
$('#day').onchange = () => play(null); $('#folder').onclick = () => post('openfolder');
for (const b of document.querySelectorAll('[data-vskip]')) b.onclick = () => { const v = $('#video'); v.currentTime = Math.max(0, Math.min((v.duration || 0) - 0.1, v.currentTime + +b.dataset.vskip)); };
$('#speed').onchange = (e) => { $('#video').playbackRate = $('#video').defaultPlaybackRate = +e.target.value; }; $('#step').onclick = () => { $('#video').pause(); $('#video').currentTime += 0.04; };
$('#video').onended = () => { const n = lib.filter((x) => x.type === 'mp4' && cur && x.ch === +cur.slice(2, cur.indexOf('_')) && x.file > cur).pop(); if (n && n.day === $('#day').value) play(n); };
$('#video').onerror = () => { if ($('#video').getAttribute('src')) toast('Không phát được đoạn này'); };
$('#remove').onclick = async () => { if (!cur || !confirm('Xoá vĩnh viễn tệp này khỏi máy?')) return; const f = cur; play(null); $('#video').load(); await post('remove', { file: f }).catch(() => {}); loadLib(); };
function show(v) { view = v; for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-selected', b.dataset.view === v); $('#live').hidden = v !== 'live'; $('#library').hidden = v !== 'library'; $('#config').hidden = v !== 'config'; if (v !== 'config') closeConfig(); if (v !== 'library') { $('#video').pause(); stopDvr(); } panelSync(); if (v === 'live') layout(); else { closeTiles(); setSound(0); if (v === 'library') showSrc(src); else openConfig(); } }
for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.view);

// ---------- kết nối đầu ghi ----------
$('#scan').onclick = async () => {
  const b = $('#scan'), u = $('#found'); b.disabled = true; b.textContent = 'Đang tìm…'; u.replaceChildren();
  try {
    const { list } = await post('discover'); if (!list.length) u.append(el('li', 'hint', 'Không thấy thiết bị nào tự giới thiệu. Đầu ghi có thể vẫn ở trong mạng, hãy nhập địa chỉ IP.'));
    for (const x of list) { const li = el('li'), c = el('button'); c.type = 'button'; c.append(el('strong', '', x.ip), el('span', '', [x.kind, x.name].filter(Boolean).join(' ') + (x.channels ? `, ${x.channels} kênh` : '') + (x.fresh ? ', chưa kích hoạt' : ''))); c.onclick = () => { F.host.value = x.ip; F.httpPort.value = x.http; F.custom.value = ''; F.pass.focus(); }; li.append(c); u.append(li); }
  } catch (e) { u.append(el('li', 'hint', e.message)); }
  b.disabled = false; b.textContent = 'Tìm trong mạng';
};
const form = $('#loginForm'), F = form.elements; let formOpen = null, sent = false, asked = false; // formOpen: null là đóng, { id } là đang sửa, {} là thêm mới
const ready = () => !!S && S.devices.length > 0 && !formOpen;
function openForm(d) {
  formOpen = d ? { id: d.id } : {}; sent = false; post('cancel').catch(() => {}); form.reset(); $('#found').replaceChildren(); $('#formTitle').textContent = d ? 'Sửa đầu ghi' : S.devices.length ? 'Thêm đầu ghi' : 'Kết nối đầu ghi';
  for (const k of ['label', 'host', 'httpPort', 'rtspPort', 'user', 'custom']) if (d) F[k].value = d[k]; if (!d) { F.user.value = 'admin'; if (!S.devices.length) F.host.value = '192.168.1.101'; }
  if (d) { if (![...F.channels.options].some((o) => +o.value === d.channels)) F.channels.append(el('option', '', d.channels)); F.channels.value = d.channels; }
  F.pass.placeholder = d && d.saved ? 'Đã lưu, để trống nếu giữ nguyên' : ''; F.pass.value = ''; $('#loginError').hidden = true; redraw(); F.host.focus();
}
function closeForm() { formOpen = null; sent = false; F.pass.value = ''; redraw(); }
form.onsubmit = (e) => {
  e.preventDefault(); $('#loginError').hidden = true; sent = true;
  post('connect', { id: formOpen && formOpen.id, label: F.label.value, host: F.host.value, httpPort: F.httpPort.value, rtspPort: F.rtspPort.value, user: F.user.value, pass: F.pass.value, channels: F.channels.value, custom: F.custom.value, rescan: F.rescan.checked, remember: F.remember.checked }).catch(() => {});
};
$('#formBack').onclick = () => { post('cancel').catch(() => {}); closeForm(); }; $('#addDev').onclick = () => openForm();
$('#cancel').onclick = () => post('cancel');
$('#quit').onclick = async () => { if (Object.keys(S.recording).length && !confirm('Đang ghi hình. Thoát sẽ dừng ghi. Tiếp tục?')) return; quitting = true; await post('quit'); window.close(); document.body.textContent = 'CamView đã tắt. Bạn có thể đóng cửa sổ này.'; };
let wasReady = false, known = '';
// Bản mới trên GitHub: chỉ quản trị thấy nút. Bấm thì tải, kiểm tra, cài rồi CamView tự mở lại.
function drawUpdate(s) {
  const b = $('#updBtn'), u = s.update; $('#quit').title = 'CamView ' + (s.version || ''); if (!u || !(u.next || u.phase !== 'idle')) { b.hidden = true; return; }
  b.hidden = false; b.disabled = u.phase !== 'idle'; b.textContent = u.phase === 'download' ? `Đang tải ${u.pct}%` : u.phase === 'install' ? 'Đang cài, CamView sẽ tự mở lại' : `Cập nhật ${u.next}`;
  b.title = u.phase === 'idle' ? `Đang dùng ${u.now}. Bản ${u.next}:\n${u.notes || ''}`.trim() : ''; if (u.error && u.error !== drawUpdate.last) toast('Cập nhật: ' + u.error); drawUpdate.last = u.error;
}
$('#updBtn').onclick = async () => {
  const u = S.update; if (!u || !u.next) return; if (!confirm(`Cập nhật CamView từ ${u.now} lên ${u.next}?\n\nCamView sẽ tải bản mới từ GitHub, đóng lại khoảng nửa phút rồi tự mở lại. Hình đang xem sẽ tạm dừng.`)) return;
  try { await post('update'); } catch (e) { toast(e.message); }
};
function apply(s) {
  if (s.needLogin) return showSignin(); if ((localStorage.camviewUser || '') !== s.me.name) { const k = 'camview:' + s.me.name; if (s.me.name && s.me.admin && !localStorage[k] && localStorage.camview) localStorage[k] = localStorage.camview; localStorage.camviewUser = s.me.name; return location.reload(); }
  $('#signin').hidden = true; drawUpdate(s); if (!s.me.admin) { S = s; if (!s.devices.length) { closeTiles(); $('#login').hidden = $('#app').hidden = true; $('#nothing').hidden = false; return; } $('#nothing').hidden = true; return redraw(); }
  S = s; if (!s.devices.length && !formOpen) { if (asked) return; asked = true; return openForm(); } asked = !!formOpen && !s.devices.length;
  if (formOpen && sent && s.job.phase === 'done') { formOpen = null; sent = false; asked = false; F.pass.value = ''; } redraw();
}
// Vẽ lại theo trạng thái mới nhất.
function redraw() {
  const s = S, on = ready(), key = s.devices.map((d) => `${d.id}:${d.channels}:${d.hidden}:${d.deny}:${d.status}:${d.playback}`).join(); $('#login').hidden = on; $('#app').hidden = !on;
  if (on) {
    const all = allCams(), bad = s.devices.filter((d) => d.status === 'error').length, fresh = !wasReady || key !== known; if (!all.includes(selected)) selected = all[0];
    if (fresh) for (const v of pref.views) v.items = v.items.filter((i) => all.includes(i.c)); // đầu ghi đã xoá, camera đã ẩn
    drawMe(); $('#devName').textContent = `${s.devices.length > 1 ? s.devices.length + ' đầu ghi' : devName(s.devices[0])} · ${all.length} camera${bad ? `, ${bad} đầu ghi chưa kết nối` : ''}`; drawCams(); drawViews();
    if (fresh) layout(); else for (const t of tiles.values()) t.label();
    if (view === 'library') { if (fresh) { if (!dvr) showSrc(src); } else if (src === 'pc') loadLib(); }
    if (view === 'config' && fresh) openConfig();
    $('#dExport').disabled = !!s.exporting; $('#dExport').textContent = s.exporting ? `Đang tải ${s.exporting.pct}%` : 'Tải về'; $('#dStop').hidden = !s.exporting;
  } else {
    closeTiles(); stopDvr(); closeConfig(); const j = s.job, busy = j.phase === 'detecting'; $('#progress').hidden = !busy; form.querySelector('.primary').disabled = busy; $('#formBack').hidden = !s.devices.length;
    $('#log').replaceChildren(...j.log.map((l) => el('li', '', l))); $('#log').scrollTop = 1e6; $('#loginError').hidden = !sent || j.phase !== 'error'; $('#loginError').textContent = j.message;
  }
  wasReady = on; known = key;
}
let quitting = false;
addEventListener('DOMContentLoaded', function watch() { const w = new WebSocket(`ws://${location.host}/ws/state`); stateWs = w; w.onopen = () => { told = ''; tellAway(); }; w.onmessage = (e) => { const m = JSON.parse(e.data); if (m.quit) { quitting = true; window.close(); document.body.textContent = 'CamView đã tắt. Bạn có thể đóng cửa sổ này.'; } else if (m.notice) toast(m.notice); else apply(m); }; w.onclose = () => { if (!quitting) { toast('Phần mềm nền đã dừng. Hãy mở lại CamView.'); setTimeout(watch, 2000); } }; });
let last = performance.now();
setInterval(() => { const n = performance.now(), s = (n - last) / 1000; last = n; $('#clock').textContent = new Date().toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'medium' }); if (ready()) for (const t of tiles.values()) t.tick(s); if (asleep) tellAway(); }, 1000);
