'use strict';
// Điều khiển quay, quét, phóng và điểm nhớ. Mỗi hãng một đường; đường nào không có thì báo rõ, không đoán lệnh.
const { req, xml, every, text, table, playKind, onvifCall } = require('./brands'), { bridge, isapi } = require('./hiksdk'), { command } = require('./dvrcmd');
// Hành động: hướng ngang, hướng dọc, phóng, nét, sáng
const ACTS = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1], ul: [-1, 1], ur: [1, 1], dl: [-1, -1], dr: [1, -1], zin: [0, 0, 1], zout: [0, 0, -1], fnear: [0, 0, 0, -1], ffar: [0, 0, 0, 1], iopen: [0, 0, 0, 0, 1], iclose: [0, 0, 0, 0, -1] };
const fail = (t) => { throw new Error(t); }, NO = 'Camera này không hỗ trợ điều khiển quay quét';
const idOf = (d, ch) => (d.ids ? d.ids[ch - 1] : ch), esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------- Dahua ----------
const DH = { left: 'Left', right: 'Right', up: 'Up', down: 'Down', ul: 'LeftUp', ur: 'RightUp', dl: 'LeftDown', dr: 'RightDown', zin: 'ZoomTele', zout: 'ZoomWide', fnear: 'FocusNear', ffar: 'FocusFar', iopen: 'IrisLarge', iclose: 'IrisSmall' };
const dahua = {
  async ask(d, q) { const r = await req(d, '/cgi-bin/ptz.cgi?' + q); if (!r) fail('Đầu ghi không trả lời'); if (r.denied) fail('Đầu ghi báo sai tên đăng nhập hoặc mật khẩu.'); if (r.status === 401 || r.status === 403) fail('Tài khoản của đầu ghi không có quyền điều khiển camera'); if (r.status !== 200 || /^\s*Error/i.test(r.body)) fail(NO); return r.body; },
  async caps(d, ch) {
    const t = table(await this.ask(d, `action=getCurrentProtocolCaps&channel=${ch}`)), on = (k) => { const v = Object.entries(t).find(([n]) => n.split('.').pop() === k); return v ? v[1] === 'true' : undefined; };
    const move = !!(on('Pan') || on('Tilt')); return { move, zoom: !!on('Zoom'), focus: !!on('Focus'), iris: !!on('Iris'), preset: !!on('Preset') };
  },
  send(d, ch, verb, act, s) { const diag = !!(ACTS[act][0] && ACTS[act][1]); return this.ask(d, `action=${verb}&channel=${ch}&code=${DH[act]}&arg1=${diag ? s : 0}&arg2=${s}&arg3=0`); },
  start(d, ch, act, s) { return this.send(d, ch, 'start', act, s); }, stop(d, ch, act, s) { return this.send(d, ch, 'stop', act, s); },
  async presets(d, ch) { const t = table(await this.ask(d, `action=getPresets&channel=${ch}`)), m = {}; for (const [k, v] of Object.entries(t)) { const x = /presets\[(\d+)\]\.(Index|Name)$/.exec(k); if (x) (m[x[1]] ??= {})[x[2]] = v; } return Object.values(m).filter((p) => +p.Index > 0).map((p) => ({ n: +p.Index, name: p.Name || '' })); },
  preset(d, ch, op, n) { return this.ask(d, `action=start&channel=${ch}&code=${{ go: 'GotoPreset', set: 'SetPreset', del: 'ClearPreset' }[op]}&arg1=0&arg2=${n}&arg3=0`); },
};

// ---------- Hikvision qua cổng web (ISAPI) ----------
// Camera gắn vào NVR dùng nhánh PTZCtrlProxy, camera đứng riêng và kênh analog dùng nhánh PTZCtrl.
const bases = new Map();
const hikCaps = (body) => { const has = (n) => new RegExp(`<(\\w+:)?${n}[\\s/>]`, 'i').test(body), move = has('ContinuousPanTiltSpace') || has('AbsolutePanTiltPositionSpace') || has('RelativePanTiltSpace'), zoom = has('ContinuousZoomSpace') || has('AbsoluteZoomPositionSpace') || has('RelativeZoomSpace'); return { move, zoom, focus: move || zoom, iris: move || zoom, preset: has('maxPresetNum') || move }; };
async function hikBase(send, key, id) {
  if (bases.has(key)) return bases.get(key); let seen = null;
  for (const b of [`/ISAPI/PTZCtrl/channels/${id}`, `/ISAPI/ContentMgmt/PTZCtrlProxy/channels/${id}`]) {
    const r = await send('GET', b + '/capabilities'); if (!r || r.status !== 200) continue; const x = { base: b, caps: hikCaps(r.body) }; if (x.caps.move || x.caps.zoom) { bases.set(key, x); return x; } seen = seen || x;
  }
  return seen;
}
const keyOf = (d, ch) => [d.host, d.httpPort, ch].join(':');
const hikList = (body) => every(xml(body), 'PTZPreset').map((p) => { const own = (n) => text(p.kids.find((k) => k.name === n)); return { n: +own('id'), name: own('presetName'), on: own('enabled') }; }).filter((p) => p.n > 0 && p.on !== 'false').map(({ n, name }) => ({ n, name }));
const XMLH = '<?xml version="1.0" encoding="UTF-8"?>';
const hikWeb = {
  async send(d, method, url, body) { const r = await req(d, url, { method, body: body || (method === 'PUT' ? ' ' : undefined), type: 'application/xml' }); if (!r) fail('Đầu ghi không trả lời'); if (r.denied) fail('Đầu ghi báo sai tên đăng nhập hoặc mật khẩu.'); return r; },
  async put(d, url, body, method = 'PUT') { const r = await this.send(d, method, url, body); if (r.status === 403 && !/notSupport/i.test(r.body)) fail('Tài khoản của đầu ghi không có quyền điều khiển camera'); if (r.status !== 200) fail(NO); },
  async base(d, ch) { const b = await hikBase((m, u) => this.send(d, m, u), keyOf(d, ch), idOf(d, ch)); return b || (forced(d, ch) ? { base: `/ISAPI/PTZCtrl/channels/${idOf(d, ch)}`, caps: {} } : null); },
  async caps(d, ch) { const b = await this.base(d, ch); return b ? b.caps : {}; },
  async run(d, ch, act, s) {
    const b = await this.base(d, ch); if (!b) fail(NO); const [p, t, z, f, i] = ACTS[act], v = (x) => Math.round((x || 0) * s * 12.5);
    if (f) return this.put(d, `${b.base.replace('/PTZCtrl/', '/System/Video/inputs/').replace('/PTZCtrlProxy/', '/ImageProxy/')}/focus`, `${XMLH}<FocusData><focus>${v(f)}</focus></FocusData>`);
    if (i) return this.put(d, `${b.base.replace('/PTZCtrl/', '/System/Video/inputs/').replace('/PTZCtrlProxy/', '/ImageProxy/')}/iris`, `${XMLH}<IrisData><iris>${v(i)}</iris></IrisData>`);
    return this.put(d, b.base + '/continuous', `${XMLH}<PTZData><pan>${v(p)}</pan><tilt>${v(t)}</tilt><zoom>${v(z)}</zoom></PTZData>`);
  },
  start(d, ch, act, s) { return this.run(d, ch, act, s); }, stop(d, ch, act) { return this.run(d, ch, act, 0); },
  async presets(d, ch) { const b = await this.base(d, ch); if (!b) return []; const r = await this.send(d, 'GET', b.base + '/presets'); return r.status === 200 ? hikList(r.body) : []; },
  async preset(d, ch, op, n) { const b = await this.base(d, ch); if (!b) fail(NO); const u = `${b.base}/presets/${n}`; return op === 'go' ? this.put(d, u + '/goto') : op === 'del' ? this.put(d, u, '', 'DELETE') : this.put(d, u, `${XMLH}<PTZPreset><id>${n}</id><presetName>Preset ${n}</presetName></PTZPreset>`); },
};

// ---------- Hikvision qua cổng riêng ----------
// Đầu ghi lấy hình bằng RTSP nhưng không mở cổng web cũng đi đường này, số kênh được đổi sang cách đánh số của thư viện.
const SDK = { zin: 11, zout: 12, fnear: 13, ffar: 14, iopen: 15, iclose: 16, up: 21, down: 22, left: 23, right: 24, ul: 25, ur: 26, dl: 27, dr: 28 };
async function sdkChan(d, ch) {
  const b = await bridge(d), i = await b.ready; if (d.brand === 'hiksdk') return { b, i, n: d.ids[ch - 1], id: d.isapi[ch - 1] }; const id = idOf(d, ch);
  if (id <= i.analog) return { b, i, n: i.first + id - 1, id }; if (!i.analog && id <= Math.max(i.ip, 1)) return { b, i, n: (i.firstIp || 33) + id - 1, id }; return fail('Chưa xác định được số kênh của camera này trên đầu ghi');
}
const sdkAsk = async (d, ch, cmd, ...a) => { const { b, n } = await sdkChan(d, ch); try { return await b.ask(cmd, n, ...a); } catch (e) { fail(e.code === 23 || e.code === 91 || e.code === 4 ? `${NO} (mã ${e.code})` : e.message); } };
const hikSdk = {
  async caps(d, ch) { const { id } = await sdkChan(d, ch), b = await hikBase((m, u) => isapi(d, m, u), keyOf(d, ch), id); return b ? b.caps : {}; },
  start(d, ch, act, s) { return sdkAsk(d, ch, 'ptz', SDK[act], 0, Math.max(1, Math.min(7, s))); }, stop(d, ch, act, s) { return sdkAsk(d, ch, 'ptz', SDK[act], 1, Math.max(1, Math.min(7, s))); },
  async presets(d, ch) { const { id } = await sdkChan(d, ch), b = await hikBase((m, u) => isapi(d, m, u), keyOf(d, ch), id); if (!b) return []; const r = await isapi(d, 'GET', b.base + '/presets'); return r.status === 200 ? hikList(r.body) : []; },
  preset(d, ch, op, n) { return sdkAsk(d, ch, 'preset', { set: 8, del: 9, go: 39 }[op], n); },
};

// ---------- ONVIF ----------
const PT = 'xmlns="http://www.onvif.org/ver20/ptz/wsdl"', SC = 'xmlns="http://www.onvif.org/ver10/schema"';
const onvif = {
  async call(d, ch, inner) { const z = d.optz, t = z && z.tokens[ch - 1]; if (!t) fail(NO); const r = await onvifCall(d, z.port, z.path, inner(`<ProfileToken>${esc(t)}</ProfileToken>`), z.skew); if (!r) fail('Camera từ chối lệnh điều khiển'); return r; },
  async caps(d, ch) { const on = !!(d.optz && d.optz.tokens[ch - 1]); return { move: on, zoom: on, focus: false, iris: false, preset: on }; },
  start(d, ch, act, s) { const [p, t, z = 0] = ACTS[act], v = s / 8; return this.call(d, ch, (k) => `<ContinuousMove ${PT}>${k}<Velocity>${p || t ? `<PanTilt ${SC} x="${p * v}" y="${t * v}"/>` : ''}${z ? `<Zoom ${SC} x="${z * v}"/>` : ''}</Velocity></ContinuousMove>`); },
  stop(d, ch) { return this.call(d, ch, (k) => `<Stop ${PT}>${k}<PanTilt>true</PanTilt><Zoom>true</Zoom></Stop>`); },
  async tokens(d, ch) { return every(await this.call(d, ch, (k) => `<GetPresets ${PT}>${k}</GetPresets>`), 'Preset').map((p) => ({ token: p.attrs.token, name: text(p.kids.find((k) => k.name === 'Name')) })); },
  async presets(d, ch) { return (await this.tokens(d, ch)).map((p, i) => ({ n: +p.token > 0 ? +p.token : i + 1, name: p.name })); },
  async preset(d, ch, op, n) {
    const l = await this.tokens(d, ch), i = l.findIndex((p) => +p.token === n), p = l[i >= 0 ? i : l[n - 1] && !(+l[n - 1].token > 0) ? n - 1 : -1], tok = p ? `<PresetToken>${esc(p.token)}</PresetToken>` : '';
    if (op !== 'set' && !p) fail('Điểm nhớ này chưa được lưu'); return this.call(d, ch, (k) => (op === 'go' ? `<GotoPreset ${PT}>${k}${tok}</GotoPreset>` : op === 'del' ? `<RemovePreset ${PT}>${k}${tok}</RemovePreset>` : `<SetPreset ${PT}>${k}<PresetName>Preset ${n}</PresetName>${tok}</SetPreset>`));
  },
};

// ---------- iCatch (Vantech) ----------
// Định dạng lấy từ phần mềm gốc của hãng: kênh đếm từ 0, một lệnh khi nhấn, STOP khi thả, tốc độ 1-8, Protocol để trống với camera IP.
// Đầu ghi không cho biết camera nào quay được, và lệnh lạ từng làm nó treo. Nên chỉ gửi tới camera người dùng đã tự bật,
// và ngưng hẳn ngay lần đầu đầu ghi không trả lời.
const IC = { left: 'LEFT', right: 'RIGHT', up: 'UP', down: 'DOWN', ul: 'LEFTUP', ur: 'RIGHTUP', dl: 'LEFTDOWN', dr: 'RIGHTDOWN', zin: 'ZOOMIN', zout: 'ZOOMOUT', fnear: 'FOCUSIN', ffar: 'FOCUSOUT', iopen: 'APERTUREOPEN', iclose: 'APERTURECLOSE' };
const mute = new Set(), MUTED = 'Đầu ghi đã không trả lời lệnh quay quét nên CamView ngưng gửi để tránh làm treo đầu ghi. Muốn thử lại thì Thoát rồi mở lại CamView.';
const icatch = {
  async ask(d, ch, cmd, speed, id) {
    if (!(d.ptzOn || []).includes(ch)) fail('Chưa bật quay quét cho camera này'); const k = `${d.host}:${d.httpPort}`; if (mute.has(k)) fail(MUTED); let t;
    try { t = await command(d, `<PTZ_IPC CH="${ch - 1}" CMD="${cmd}" X="0" Y="0" Speed="${speed}" ID="${id}" Protocol=""/>`, () => mute.has(k) && MUTED); } catch (e) { if (e.message !== MUTED) mute.add(k); throw e; }
    const r = /<PTZ_IPCResponse\b[^>]*\bReturn="([^"]*)"/.exec(t); if (!r || !['0', 'True'].includes(r[1])) fail('Đầu ghi hoặc camera từ chối lệnh, có thể camera này không quay được');
  },
  async caps(d, ch) { const on = (d.ptzOn || []).includes(ch); return { move: on, zoom: on, focus: on, iris: on, preset: on, blind: true }; },
  start(d, ch, act, s) { return this.ask(d, ch, IC[act], s, -1); }, stop(d, ch) { return this.ask(d, ch, 'STOP', 10, -1); }, async presets() { return []; },
  preset(d, ch, op, n) { return op === 'del' ? fail('Đầu ghi Vantech không có lệnh xoá điểm nhớ') : op === 'set' ? this.ask(d, ch, 'SETPRESET', 10, n) : this.ask(d, ch, 'GOPRESET', 4, n); },
};

const isIcatch = (d) => /^icatch:/.test(d.template || '');
const by = (d) => isIcatch(d) ? icatch :  ({ dahua, hik: hikWeb, hiksdk: hikSdk, onvif }[d.brand] || (!d.brand && playKind(d) === 'hik' ? hikSdk : null));
const can = (d) => !!by(d), viaBridge = (d) => by(d) === hikSdk;

// ---------- lệnh từ giao diện ----------
// Giữ nút thì giao diện báo lại đều đặn; mất liên lạc 3,5 giây là tự dừng để camera không quay mãi.
const moving = new Map(), lines = new Map(), line = (k, fn) => { const p = (lines.get(k) || Promise.resolve()).then(fn); lines.set(k, p.catch(() => {})); return p; };
function halt(n) { const m = moving.get(n); if (!m) return Promise.resolve(); clearTimeout(m.t); moving.delete(n); return line(n, async () => { if (m.sent) await by(m.d).stop(m.d, m.ch, m.act, m.s); }); }
async function move(d, n, ch, act, speed) {
  if (!by(d)) fail(NO); if (act === 'stop') return halt(n); if (!Object.hasOwn(ACTS, act)) fail('Lệnh không hợp lệ'); const s = Math.max(1, Math.min(8, Math.round(+speed) || 4)), was = moving.get(n);
  const arm = (m) => { clearTimeout(m.t); m.t = setTimeout(() => halt(n).catch(() => {}), 3500); }; if (was && was.act === act && was.s === s) return arm(was);
  halt(n).catch(() => {}); const m = { d, ch, act, s }; moving.set(n, m); arm(m);
  return line(n, async () => { if (moving.get(n) !== m) return; m.sent = true; try { await by(d).start(d, ch, act, s); } catch (e) { if (moving.get(n) === m) { clearTimeout(m.t); moving.delete(n); } throw e; } });
}
// Nhiều đầu ghi không trả lời câu hỏi về khả năng quay, dù camera quay được. Khi đó để quản trị tự bật từng camera.
const forced = (d, ch) => (d.ptzOn || []).includes(ch), canForce = (d) => !!by(d) && by(d) !== onvif;
async function info(d, ch) {
  if (forced(d, ch) && !isIcatch(d)) return { caps: { move: true, zoom: true, focus: true, iris: true, preset: true, forced: true }, presets: await by(d).presets(d, ch).catch(() => []) };
  let c; try { c = await by(d).caps(d, ch); } catch (e) { if (e.message !== NO) throw e; c = {}; }
  if (!isIcatch(d) && canForce(d) && !(c.move || c.zoom)) return { caps: { offer: true }, presets: [] };
 if (!(c.move || c.zoom)) return { caps: c.blind ? { blind: true } : {}, presets: [] }; return { caps: c, presets: c.preset ? await by(d).presets(d, ch).catch(() => []) : [] }; }
async function preset(d, ch, op, n) { if (!by(d)) fail(NO); n = Math.floor(+n); if (!['go', 'set', 'del'].includes(op) || !(n >= 1 && n <= 255)) fail('Điểm nhớ không hợp lệ'); await by(d).preset(d, ch, op, n); }
module.exports = { can, canForce, isIcatch, viaBridge, info, move, preset, sdkChan };
