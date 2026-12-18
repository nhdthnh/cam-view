'use strict';
// Hikvision (ISAPI), Dahua (CGI) và mọi hãng có ONVIF: nhận diện, số kênh, tên kênh, đường dẫn hình.
// Không bao giờ thử lại một mật khẩu sai: nhiều đầu ghi khoá tài khoản sau vài lần.
const http = require('http'), crypto = require('crypto'), { EventEmitter } = require('events'), { parse } = require('./dvrcmd'), { RtspClient } = require('./rtsp'), { hiksdk } = require('./hiksdk');
const hash = (alg, s) => crypto.createHash(alg).update(s).digest('hex'), MAX = 64;
const BADPASS = 'Đầu ghi báo sai tên đăng nhập hoặc mật khẩu.';

// ---------- HTTP có Digest ----------
function raw(d, path, o = {}) {
  return new Promise((ok) => {
    const req = http.request({ host: d.host, port: o.port || d.httpPort, path, method: o.method || (o.body ? 'POST' : 'GET'), timeout: o.wait || 6000, agent: false, headers: { 'User-Agent': 'CamView', ...(o.body ? { 'Content-Length': Buffer.byteLength(o.body), 'Content-Type': o.type } : {}), ...o.headers } }, (r) => {
      const c = []; let n = 0; r.on('data', (x) => { n += x.length; if (n > 4e6) req.destroy(); else c.push(x); }); r.on('error', () => ok(null)); r.on('close', () => ok(null));
      r.on('end', () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(c).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy()); req.on('error', () => ok(null)); req.end(o.body);
  });
}
function answer(d, www, method, uri) {
  const list = String(www || ''); if (!/digest/i.test(list)) return 'Basic ' + Buffer.from(`${d.user}:${d.pass}`).toString('base64');
  const g = (k) => (new RegExp(`\\b${k}="?([^",]*)"?`, 'i').exec(list.slice(list.search(/digest/i))) || [])[1], alg = /sha-?256/i.test(g('algorithm') || '') ? 'sha256' : 'md5';
  const realm = g('realm') || '', nonce = g('nonce') || '', cn = crypto.randomBytes(8).toString('hex'), h1 = hash(alg, `${d.user}:${realm}:${d.pass}`), h2 = hash(alg, `${method}:${uri}`), qop = /qop=/i.test(list);
  return `Digest username="${d.user}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${hash(alg, qop ? `${h1}:${nonce}:00000001:${cn}:auth:${h2}` : `${h1}:${nonce}:${h2}`)}"` + (qop ? `, qop=auth, nc=00000001, cnonce="${cn}"` : '') + (g('opaque') !== undefined ? `, opaque="${g('opaque')}"` : '') + (alg === 'sha256' ? ', algorithm=SHA-256' : '');
}
// Trả null khi không trả lời. Đã gửi tài khoản mà vẫn 401 thì đặt denied.
const get = (d, path) => req(d, path);
async function req(d, path, o = {}) {
  const a = await raw(d, path, o); if (!a || a.status !== 401) return a;
  const b = await raw(d, path, { ...o, headers: { Authorization: answer(d, a.headers['www-authenticate'], o.method || 'GET', path) } }); if (b && b.status === 401) b.denied = true; return b;
}

// ---------- XML: bỏ tiền tố không gian tên rồi tìm theo tên thẻ ----------
const xml = (t) => { try { return parse(String(t).replace(/^﻿/, '').replace(/<!DOCTYPE[^>]*>/i, '').replace(/<(\/?)[\w.-]+:/g, '<$1').trim()); } catch { return { name: '', attrs: {}, kids: [] }; } };
const every = (n, name) => (n.kids || []).flatMap((k) => (k.name === name ? [k] : []).concat(every(k, name))), one = (n, name) => n && every(n, name)[0], text = (n) => (n ? n.kids.map((k) => k.text || '').join('').trim() : '');

// ---------- Hikvision và các hãng dùng chung nền (HiLook, Ezviz NVR...) ----------
async function hikvision(d, log) {
  const r = await get(d, '/ISAPI/System/deviceInfo'); if (!r || (r.status !== 200 && !r.denied)) return null;
  if (r.denied) { if (!/lockStatus|userCheck|ResponseStatus/i.test(r.body) && /Login to/i.test(String(r.headers['www-authenticate']))) return null; const t = +(/<(?:unlockTime)>(\d+)/i.exec(r.body) || [])[1]; throw new Error(/<lockStatus>lock/i.test(r.body) ? `Đầu ghi đang khoá tài khoản do sai mật khẩu nhiều lần${t ? `, chờ ${Math.ceil(t / 60)} phút` : ''}.` : BADPASS); }
  const info = one(xml(r.body), 'DeviceInfo'); if (!info) return null; const type = text(one(info, 'deviceType')), model = text(one(info, 'model')); if (log) log(`Nhận ra Hikvision ${model}`);
  const list = new Map(), take = async (path, tag) => { const x = await get(d, path); if (x && x.status === 200) for (const c of every(xml(x.body), tag)) { const id = +text(c.kids.find((k) => k.name === 'id')); if (id > 0 && !list.has(id)) list.set(id, text(c.kids.find((k) => k.name === 'name'))); } };
  await take('/ISAPI/System/Video/inputs/channels', 'VideoInputChannel'); if (!/ipc|ipcamera/i.test(type)) await take('/ISAPI/ContentMgmt/InputProxy/channels', 'InputProxyChannel');
  const ids = [...list.keys()].sort((a, b) => a - b).slice(0, MAX), a = await get(d, '/ISAPI/Security/adminAccesses'), rtsp = a && a.status === 200 && every(xml(a.body), 'AdminAccessProtocol').find((p) => /^rtsp$/i.test(text(one(p, 'protocol')))), port = rtsp && +text(one(rtsp, 'portNo'));
  return { brand: 'hik', template: '/Streaming/Channels/{ch}0{s1}', name: 'Hikvision', model, preBasic: false, ...(ids.length ? { channels: ids.length, ids } : {}), titles: ids.map((i) => list.get(i)), ...(port ? { rtspPort: port } : {}) };
}

// ---------- Dahua và các hãng dùng chung nền (KBVision, Imou, Amcrest...) ----------
const table = (t) => Object.fromEntries(String(t).split(/\r?\n/).map((l) => { const i = l.indexOf('='); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : null; }).filter(Boolean));
// Kênh chưa gắn camera. Chỉ kết luận với đầu ghi NVR: ở đầu ghi lai, kênh analog cũng không có trong danh sách camera IP.
async function vacant(d) {
  const k = await get(d, '/cgi-bin/magicBox.cgi?action=getDeviceClass'); if (!k || k.status !== 200 || !/class=\s*NVR/i.test(k.body)) return [];
  const r = await get(d, '/cgi-bin/configManager.cgi?action=getConfig&name=RemoteDevice'), out = []; if (r && r.status === 200) for (const [key, v] of Object.entries(table(r.body))) { const m = /RemoteDevice\.uuid:System_CONFIG_NETCAMERA_INFO_(\d+)\.Enable$/.exec(key); if (m && v === 'false') out.push(+m[1] + 1); } return out;
}
async function dahua(d, log) {
  const r = await get(d, '/cgi-bin/magicBox.cgi?action=getSystemInfo'); if (!r) return null; if (r.denied) throw new Error(BADPASS);
  const info = table(r.body); if (r.status !== 200 || !(info.deviceType || info.serialNumber)) return null; if (log) log(`Nhận ra Dahua ${info.deviceType || ''}`);
  const t = await get(d, '/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle'), names = []; if (t && t.status === 200) for (const [k, v] of Object.entries(table(t.body))) { const m = /ChannelTitle\[(\d+)\]\.Name$/.exec(k); if (m && +m[1] < MAX) names[+m[1]] = v; }
  const p = await get(d, '/cgi-bin/configManager.cgi?action=getConfig&name=RTSP'), port = p && p.status === 200 && +table(p.body)['table.RTSP.Port'];
  return { brand: 'dahua', empty: await vacant(d), template: '/cam/realmonitor?channel={ch}&subtype={s}', name: 'Dahua', model: info.deviceType || '', preBasic: false, ...(names.length ? { channels: names.length } : {}), titles: Array.from(names, (x) => x || ''), ...(port ? { rtspPort: port } : {}) };
}

// ---------- ONVIF: chuẩn chung của hầu hết camera và đầu ghi IP ----------
const soap = (d, port, path, inner, skew) => {
  let head = ''; if (skew !== undefined) {
    const n = crypto.randomBytes(16), at = new Date(Date.now() + skew).toISOString().replace(/\.\d+Z$/, 'Z'), esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), W = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-';
    head = `<s:Header><Security s:mustUnderstand="1" xmlns="${W}wssecurity-secext-1.0.xsd"><UsernameToken><Username>${esc(d.user)}</Username><Password Type="${W}username-token-profile-1.0#PasswordDigest">${crypto.createHash('sha1').update(Buffer.concat([n, Buffer.from(at + d.pass)])).digest('base64')}</Password><Nonce EncodingType="${W}soap-message-security-1.0#Base64Binary">${n.toString('base64')}</Nonce><Created xmlns="${W}wssecurity-utility-1.0.xsd">${at}</Created></UsernameToken></Security></s:Header>`;
  }
  return raw(d, path, { port, wait: 5000, type: 'application/soap+xml; charset=utf-8', body: `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">${head}<s:Body>${inner}</s:Body></s:Envelope>` });
};
const DEV = 'xmlns="http://www.onvif.org/ver10/device/wsdl"', MED = 'xmlns="http://www.onvif.org/ver10/media/wsdl"', SCH = 'xmlns="http://www.onvif.org/ver10/schema"';
async function onvifCall(d, p, path, inner, skew) { const r = await soap(d, p, path, inner, skew); if (!r) return null; if (r.status === 401 || /NotAuthorized|FailedAuthentication/i.test(r.body)) { const e = new Error('ONVIF từ chối tài khoản này'); e.denied = true; throw e; } return r.status === 200 ? xml(r.body) : null; }
async function onvif(d, log) {
  let port = 0, date; for (const p of [...new Set([d.onvifPort, d.httpPort, 80, 8000, 8899, 2020, 8080].filter(Boolean))]) { const r = await soap(d, p, '/onvif/device_service', `<GetSystemDateAndTime ${DEV}/>`); if (r && /Envelope/.test(r.body)) { port = p; date = one(xml(r.body), 'UTCDateTime'); break; } }
  if (!port) return null; const g = (n) => +text(one(date, n)), now = date ? Date.UTC(g('Year'), g('Month') - 1, g('Day'), g('Hour'), g('Minute'), g('Second')) : NaN, skew = Number.isFinite(now) ? now - Date.now() : 0;
  const call = (p, path, inner) => onvifCall(d, p, path, inner, skew);
  const caps = await call(port, '/onvif/device_service', `<GetCapabilities ${DEV}><Category>All</Category></GetCapabilities>`), media = caps && one(caps, 'Media'); let mp = port, path = '/onvif/media_service';
  if (media) try { const u = new URL(text(one(media, 'XAddr'))); path = u.pathname + u.search; mp = +u.port || 80; if (mp !== port && !(await raw(d, '/', { port: mp, wait: 2000 }))) mp = port; } catch {} // đầu ghi sau NAT có thể báo cổng trong
  const info = await call(port, '/onvif/device_service', `<GetDeviceInformation ${DEV}/>`).catch(() => null), all = every((await call(mp, path, `<GetProfiles ${MED}/>`)) || { kids: [] }, 'Profiles'), src = new Map();
  for (const p of all) {
    const v = one(p, 'VideoSourceConfiguration'), e = one(p, 'VideoEncoderConfiguration'); if (!v || !e || /jpeg|mpeg4/i.test(text(one(e, 'Encoding')))) continue; const key = text(one(v, 'SourceToken')) || 'x', res = one(e, 'Resolution');
    if (!src.has(key)) src.set(key, { title: text(v.kids.find((k) => k.name === 'Name')), list: [], ptz: '' }); if (one(p, 'PTZConfiguration') && !src.get(key).ptz) src.get(key).ptz = p.attrs.token; src.get(key).list.push({ token: p.attrs.token, size: +text(one(res, 'Width')) * +text(one(res, 'Height')) || 0 });
  }
  if (!src.size) return null; const maker = text(one(info, 'Manufacturer')), model = text(one(info, 'Model')); if (log) log(`Nhận ra ONVIF: ${[maker, model].filter(Boolean).join(' ') || 'không rõ hãng'}, ${src.size} camera`);
  const uri = async (t) => {
    const r = await call(mp, path, `<GetStreamUri ${MED}><StreamSetup><Stream ${SCH}>RTP-Unicast</Stream><Transport ${SCH}><Protocol>RTSP</Protocol></Transport></StreamSetup><ProfileToken>${t.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)}</ProfileToken></GetStreamUri>`);
    const m = /^rtsp:\/\/(?:[^@/]*@)?(?:\[[^\]]*\]|[^:/]+)(?::(\d+))?(\/.*)?$/i.exec(text(one(r, 'Uri'))); return m && { port: +m[1] || 554, path: m[2] || '/' };
  };
  const paths = [], titles = [], tokens = []; for (const s of [...src.values()].slice(0, MAX)) { s.list.sort((a, b) => b.size - a.size); const main = await uri(s.list[0].token), sub = s.list.length > 1 ? await uri(s.list[s.list.length - 1].token) : null; if (main) { paths.push([main, sub || main]); titles.push(s.title); tokens.push(s.ptz); } }
  if (!paths.length) return null; let optz; const pz = caps && one(caps, 'PTZ'); if (pz && tokens.some(Boolean)) try { const u = new URL(text(one(pz, 'XAddr'))); let q = +u.port || 80; if (q !== port && !(await raw(d, '/', { port: q, wait: 2000 }))) q = port; optz = { port: q, path: u.pathname + u.search, skew, tokens }; } catch {}
  const plain = new Set(titles).size === titles.length; // nhiều hãng đặt mọi kênh cùng một tên vô nghĩa
  return { brand: 'onvif', template: 'onvif', name: maker || 'ONVIF', model, preBasic: false, onvifPort: port, optz, channels: paths.length, paths, titles: plain ? titles : [] };
}
// Cổng riêng của Hikvision, khi đầu ghi không mở cổng web.
const viaSdk = (d, log) => hiksdk(d, log, (t, tag) => { const x = xml(t), own = (c, n) => text(c.kids.find((k) => k.name === n)); return every(x, tag).map((c) => ({ id: +own(c, 'id'), name: own(c, 'name'), model: own(c, 'model') })); });
const OPEN = { hik: hikvision, dahua, onvif, hiksdk: viaSdk };
// Thử lần lượt. Trả null nếu không phải hãng nào trong ba nhóm trên.
async function identify(d, log, cancelled) {
  for (const [key, label] of [['hik', 'Hikvision'], ['dahua', 'Dahua'], ['onvif', 'ONVIF']]) {
    if (cancelled()) throw new Error('Đã huỷ'); log('Kiểm tra chuẩn ' + label);
    try { const r = await OPEN[key](d, log); if (r) return r; } catch (e) { if (!e.denied) throw e; log(e.message + ', chuyển sang dò đường dẫn RTSP'); }
  }
  return null;
}
// Trả null khi máy vẫn trả lời nhưng không còn là hãng cũ (đã thay đầu ghi khác): nơi gọi sẽ dò lại từ đầu.
async function reopen(d, brand, log, alive) { const r = await OPEN[brand](d, log); if (!r && !alive) throw new Error('Đầu ghi không trả lời. Hãy kiểm tra địa chỉ, nguồn và dây mạng.'); return r; }

// ---------- xem lại qua RTSP ----------
const playKind = (d) => (!d ? '' : d.brand === 'hik' || d.brand === 'dahua' ? d.brand : d.brand ? '' : /^\/Streaming\/Channels/i.test(d.template) ? 'hik' : /^\/cam\/realmonitor/i.test(d.template) ? 'dahua' : '');
const local = (t) => new Date(t * 1000 - new Date(t * 1000).getTimezoneOffset() * 60000).toISOString().slice(0, 19);
function playPath(d, ch, beg, end) {
  const id = d.ids ? d.ids[ch - 1] : ch; if (playKind(d) === 'hik') { const f = (t) => local(t).replace(/[-:]/g, '').toLowerCase() + 'z'; return `/Streaming/tracks/${id}01?starttime=${f(beg)}&endtime=${f(end)}`; }
  const f = (t) => local(t).replace(/[-:T]/g, '_'); return `/cam/playback?channel=${id}&subtype=0&starttime=${f(beg)}&endtime=${f(end)}`;
}
// Cùng cách dùng với Reader của iCatch. Đầu ghi phát theo tốc độ thật; giờ của từng khung được tính từ giờ bắt đầu.
class RtspReader extends EventEmitter {
  constructor(d, ch, beg, end) { super(); Object.assign(this, { d, ch, at: beg, end, empty: 0, ts: 0 }); this.next(); }
  next() {
    if (this.dead) return; if (this.at >= this.end) return this.finish(''); const d = this.d, from = this.at, seg = Math.min(this.end, from + 3600); let first = null, prev = 0, last = 0, over = false;
    const c = (this.c = new RtspClient({ host: d.host, port: d.rtspPort, user: d.user, pass: d.pass, preBasic: d.preBasic, path: playPath(d, this.ch, from, seg) }));
    c.on('config', (k) => this.emit('config', k)); c.on('audio', (a) => { if (!this.dead) this.emit('audio', a); });
    c.on('video', (f) => {
      if (this.dead || over) return; if (first === null) { first = prev = f.ts; } const wall = from + Math.floor((f.ts - first) / 90000); if (wall > seg) { over = true; return c.end(new Error('hết đoạn')); }
      last = wall; const step = f.ts - prev; prev = f.ts; this.ts += step > 0 && step < 180000 ? step : 3600; this.emit('video', { ...f, ts: this.ts, wall });
    });
    c.on('end', (e) => {
      if (this.dead || this.c !== c) return; this.c = null; const got = first !== null; this.empty = got && last > from ? 0 : this.empty + 1;
      if (e.status === 401) return this.finish('Tài khoản này không được xem lại.'); if (this.empty >= 2) return this.finish(this.ts ? 'Hết bản ghi ở đoạn này.' : 'Đầu ghi không có bản ghi ở thời điểm này.');
      this.at = got && last < seg - 2 ? last + 1 : got ? seg : from; setTimeout(() => this.next(), 500);
    });
    (async () => { await c.connect(); await c.describe(8000); await c.play(); })().catch((e) => c.end(e));
  }
  hold(on) { const s = this.c && this.c.sock; if (!s || this.held === on) return; this.held = on; if (on) { s.setTimeout(0); s.pause(); } else { s.setTimeout(10000); s.resume(); } }
  finish(why) { if (!this.dead) { this.dead = true; this.emit('done', why); } }
  stop() { this.dead = true; if (this.c) this.c.stop(); }
}
module.exports = { raw, answer, onvifCall, req, xml, every, text, table, viaSdk, identify, reopen, playKind, RtspReader };
