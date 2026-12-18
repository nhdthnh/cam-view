'use strict';
// Cấu hình Hikvision bằng ISAPI, đi qua cổng web hoặc qua cổng riêng 8000. Mỗi mục là một tài liệu XML: đọc, sửa đúng thẻ cần đổi, gửi lại nguyên phần còn lại.
const { write } = require('./dvrcmd'), { req, xml, every, text } = require('./brands'), { isapi } = require('./hiksdk'), { CODEC, RATE, codeOf, KBPS, uniq, byNum, fail, stamp, idOf, sure, confirmed, eachCam, pickStream, unlike } = require('./cfg-common');
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n', yes = (v) => /^true$/i.test(v), tf = (v) => (v ? 'true' : 'false');
const ask = async (d, method, url, body) => sure(d.brand === 'hiksdk' ? await isapi(d, method, url, body) : await req(d, url, { method, wait: 12000, ...(body ? { body, type: 'application/xml; charset=UTF-8' } : {}) }));
const step = (n, p) => p.split('/').reduce((x, k) => x && x.kids.find((y) => y.name === k), n), at = (n, p) => { const x = n && step(n, p); return x ? text(x) : ''; }, has = (n, p) => !!(n && step(n, p)), leaf = (name, v) => ({ name, attrs: {}, kids: [{ text: String(v) }] });
function put(n, p, v, add) {
  let x = step(n, p); if (!x && add) { const i = p.lastIndexOf('/'), up = i < 0 ? n : step(n, p.slice(0, i)); if (up) up.kids.push((x = leaf(p.slice(i + 1), ''))); }
  if (x) x.kids = [{ text: String(v) }]; return !!x;
}
async function read(d, url, quiet) {
  let r; try { r = await ask(d, 'GET', url); } catch (e) { if (!quiet || e.denied || e.offline) throw e; return null; }
  const root = r.status === 200 && xml(r.body).kids.find((k) => k.name); if (root && root.name !== 'ResponseStatus') return root; if (quiet) return null; fail('Đầu ghi không hỗ trợ mục này');
}
async function send(d, url, body, method = 'PUT') {
  const r = await ask(d, method, url, body ? HEAD + body : ''), s = every(xml(r.body), 'ResponseStatus')[0], code = s ? +at(s, 'statusCode') : 0;
  if (r.status >= 300 || (s && code !== 1 && code !== 7)) fail('Đầu ghi từ chối lưu' + (s ? ` (${at(s, 'subStatusCode') || at(s, 'statusString') || code})` : ` (mã ${r.status})`)); return code === 7 ? 'Đầu ghi cần khởi động lại để áp dụng.' : '';
}
async function save(d, b, url, change, same, label) { // same: cây đọc lại đã đúng ý chưa
  const n = await read(d, url); if (same(n)) return ''; const old = write(n); change(n); await b.keep({ url, xml: old }); const note = await send(d, url, write(n)); if (!note) await confirmed(async () => (same(await read(d, url)) ? [] : [label])); return note;
}

// ---------- luồng hình ----------
const idw = (d, ch) => (d.isapi ? d.isapi[ch - 1] : idOf(d, ch)), streamUrl = (d, ch, s) => `/ISAPI/Streaming/channels/${idw(d, ch)}0${s}`, inputUrl = (d, ch) => `/ISAPI/System/Video/inputs/channels/${idw(d, ch)}`, caps = new Map();
async function limits(d, ch, s) { const k = `${d.host}:${d.httpPort}:${ch}:${s}`; if (!caps.has(k)) { // Camera IP gắn vào đầu ghi: một số đầu ghi chỉ báo danh sách cho phép ở nhánh StreamingProxy.
    const c = (await read(d, streamUrl(d, ch, s) + '/capabilities', true)) || (await read(d, `/ISAPI/ContentMgmt/StreamingProxy/channels/${idw(d, ch)}0${s}/capabilities`, true)); if (!c) return null; caps.set(k, c); } return caps.get(k); }
const options = (n, p) => { const x = n && step(n, p); return x && x.attrs.opt ? x.attrs.opt.split(',').map((s) => s.trim()).filter(Boolean) : []; }, range = (n, p) => { const x = n && step(n, p); return x && x.attrs.max ? [+x.attrs.min || 0, +x.attrs.max] : null; };
function stream(n, c) {
  if (!n || !has(n, 'Video/maxFrameRate')) return null; const v = (k) => at(n, 'Video/' + k), res = `${v('videoResolutionWidth')}X${v('videoResolutionHeight')}`, rc = /cbr/i.test(v('videoQualityControlType')) ? 0 : 2, q = +(rc ? v('vbrUpperCap') || v('constantBitRate') : v('constantBitRate') || v('vbrUpperCap')) || 0, fps = Math.round(+v('maxFrameRate') / 100), enc = codeOf(CODEC, v('videoCodecType'));
  // Không đầu ghi nào báo danh sách thì đưa các mức thông dụng; mức camera không nhận sẽ bị đầu ghi từ chối và báo lại.
  const W = c ? options(c, 'Video/videoResolutionWidth') : COMMON.map((x) => x.split('X')[0]), H = c ? options(c, 'Video/videoResolutionHeight') : COMMON.map((x) => x.split('X')[1]), r = range(c, 'Video/' + (rc ? 'vbrUpperCap' : 'constantBitRate')) || range(c, 'Video/vbrUpperCap') || range(c, 'Video/constantBitRate'), rates = (c ? options(c, 'Video/maxFrameRate') : FPS.map((x) => String(x * 100))).map(Number).filter((x) => x >= 100 && x % 100 === 0).map((x) => x / 100);
  return { res, fps, q, enc, rc, kb: true, ...(c ? {} : { guess: true }), resList: uniq([res, ...(W.length === H.length ? W.map((w, i) => `${w}X${H[i]}`) : [])]), fpsList: uniq([fps, ...rates]).sort(byNum), qList: uniq([q, ...KBPS.filter((x) => (r ? x >= r[0] && x <= r[1] : x <= 8192))]).filter(Boolean).sort(byNum), encList: uniq([enc, ...(c ? options(c, 'Video/videoCodecType') : ['H.264', 'H.265']).map((x) => codeOf(CODEC, x))]).filter((x) => x !== null), rcList: uniq([rc, 0, 2]) };
}
const COMMON = ['3840X2160', '2688X1520', '2560X1440', '1920X1080', '1280X960', '1280X720', '960X576', '704X576', '640X480', '640X360', '352X288'], FPS = [1, 2, 4, 6, 8, 10, 12, 15, 20, 25, 30];
const schedule = (t) => every(t, 'enableSchedule')[0], trackUrl = (d, ch) => `/ISAPI/ContentMgmt/record/tracks/${idw(d, ch)}01`;
async function overview(d) {
  if (d.brand === 'hiksdk' && !(await read(d, '/ISAPI/System/deviceInfo', true)) && !(await read(d, streamUrl(d, 1, 1), true))) fail('Đầu ghi này đời cũ, không nhận lệnh cấu hình ISAPI qua cổng riêng. Hãy gửi tệp data\\cau-hinh.txt để bổ sung.');
  const online = {}, ips = {}, own = {}, px = await read(d, '/ISAPI/ContentMgmt/InputProxy/channels', true), ss = await read(d, '/ISAPI/ContentMgmt/InputProxy/channels/status', true), tr = await read(d, '/ISAPI/ContentMgmt/record/tracks', true), time = await read(d, '/ISAPI/System/time', true), t0 = Date.now(), ns = await read(d, '/ISAPI/System/time/ntpServers', true), channels = [];
  const vi = d.names && Object.keys(d.names).length ? null : await read(d, '/ISAPI/System/Video/inputs/channels', true); for (const x of vi ? every(vi, 'VideoInputChannel') : []) own[at(x, 'id')] = at(x, 'name'); for (const x of px ? every(px, 'InputProxyChannel') : []) own[at(x, 'id')] = at(x, 'name') || own[at(x, 'id')];
  for (const x of px ? every(px, 'InputProxyChannel') : []) ips[at(x, 'id')] = at(x, 'sourceInputPortDescriptor/ipAddress'); for (const x of ss ? every(ss, 'InputProxyChannelStatus') : []) online[at(x, 'id')] = yes(at(x, 'online'));
  for (let ch = 1; ch <= d.channels; ch++) {
    const id = String(idw(d, ch)), o = { ch, title: (d.names || {})[ch] || own[id] || '', ip: ips[id] || '', on: online[id], net: null, res: '', fps: 0, kbps: 0, conti: true };
    try {
      const m = await read(d, streamUrl(d, ch, 1)), s = await read(d, streamUrl(d, ch, 2), true), v = await read(d, inputUrl(d, ch) + '/overlays', true), t = tr && every(tr, 'Track').find((x) => at(x, 'id') === id + '01'), en = t && schedule(t);
      o.main = stream(m, await limits(d, ch, 1)); o.sub = s && stream(s, await limits(d, ch, 2)); if (o.main) o.kbps = o.main.q; else o.error = 'Đầu ghi không báo luồng của kênh này';
      if (has(m, 'Audio/enabled')) o.audio = yes(at(m, 'Audio/enabled')); if (has(v, 'DateTimeOverlay/enabled')) o.stamp = yes(at(v, 'DateTimeOverlay/enabled')); if (has(v, 'channelNameOverlay/enabled')) o.hideTitle = !yes(at(v, 'channelNameOverlay/enabled'));
      if (en) { o.rec = yes(text(en)) ? '1' : '0'; o.conti = o.rec === '1'; }
    } catch (e) { if (e.denied || e.offline) throw e; o.error = e.message; } channels.push(o);
  }
  const lt = at(time, 'localTime').slice(0, 19), n1 = ns && every(ns, 'NTPServer')[0];
  return { channels, recs: [['1', 'Theo lịch'], ['0', 'Không ghi']], ntp: time ? { on: /ntp/i.test(at(time, 'timeMode')), server: n1 ? at(n1, 'hostName') || at(n1, 'ipAddress') : '' } : null, clock: lt ? Math.round((new Date(lt) - t0) / 1000) : null };
}
async function setStreams(d, chs, main, sub, b) {
  const notes = new Set(), r = await eachCam(chs, async (ch) => {
    for (const [w, s, label] of [[main, 1, 'luồng chính'], [sub, 2, 'luồng phụ']]) {
      if (!w) continue; const url = streamUrl(d, ch, s), x = pickStream(w, stream(await read(d, url), await limits(d, ch, s)), label); if (!Object.keys(x).length) continue;
      const note = await save(d, b, url, (n) => {
        const v = (k, y, add) => put(n, 'Video/' + k, y, add), q = x.q || stream(n).q; if (x.res) { const [a, h] = x.res.split('X'); v('videoResolutionWidth', a); v('videoResolutionHeight', h); } if (x.fps) v('maxFrameRate', x.fps * 100); if (x.enc !== undefined) v('videoCodecType', CODEC[x.enc]);
        if (x.rc !== undefined) v('videoQualityControlType', RATE[x.rc]); if (x.q || x.rc !== undefined) v(stream(n).rc ? 'vbrUpperCap' : 'constantBitRate', q, true);
      }, (n) => !unlike(stream(n), x).length, label); if (note) notes.add(note);
    }
  }); return { ...r, note: [...notes].join(' ') };
}

// ---------- hình ảnh: [thẻ, nhãn, địa chỉ con] ----------
const LEVELS = [['Color/brightnessLevel', 'Độ sáng', 'color'], ['Color/contrastLevel', 'Tương phản', 'color'], ['Color/saturationLevel', 'Độ đậm màu', 'color'], ['Color/hueLevel', 'Sắc màu', 'color'], ['Sharpness/SharpnessLevel', 'Độ nét', 'sharpness'], ['WDR/WDRLevel', 'Mức WDR', 'WDR']];
const MODES = [['IrcutFilter/IrcutFilterType', 'Ngày / đêm', 'ircutFilter', { auto: 'Tự động', day: 'Ban ngày (có màu)', night: 'Ban đêm (đen trắng)' }], ['WDR/mode', 'WDR', 'WDR', { open: 'Bật', close: 'Tắt', auto: 'Tự động' }], ['ImageFlip/enabled', 'Lật hình', 'imageFlip', { true: 'Bật', false: 'Tắt' }]];
async function image(d, ch) {
  const n = await read(d, `/ISAPI/Image/channels/${idw(d, ch)}`), levels = [], modes = []; for (const [k, label] of LEVELS) if (at(n, k) !== '') { const a = step(n, k).attrs; levels.push({ k, label, v: +at(n, k), min: +a.min || 0, max: +a.max || 100 }); }
  for (const [k, label, , names] of MODES) if (names[at(n, k)]) modes.push({ k, label, v: at(n, k), list: Object.keys(names), names }); return { levels, modes };
}
async function setImage(d, ch, set, b) {
  const by = {}; for (const [k, v] of Object.entries(set)) (by[LEVELS.concat(MODES).find((x) => x[0] === k)[2]] ??= []).push([k.split('/')[1], String(v)]);
  for (const [sub, list] of Object.entries(by)) await save(d, b, `/ISAPI/Image/channels/${idw(d, ch)}/${sub}`, (n) => { for (const [k, v] of list) put(n, k, v, true); }, (n) => list.every(([k, v]) => at(n, k) === v), 'hình ảnh');
}

// ---------- tên, chữ trên hình, ghi hình, giờ ----------
async function setTitles(d, list, b) { for (const [ch, t] of Object.entries(list)) { const own = await read(d, inputUrl(d, +ch), true); await save(d, b, own ? inputUrl(d, +ch) : `/ISAPI/ContentMgmt/InputProxy/channels/${idw(d, +ch)}`, (n) => put(n, 'name', t, true), (n) => at(n, 'name') === t, 'tên kênh ' + ch); } }
function setChannels(d, chs, o, b) {
  if (o.rec !== undefined && !['0', '1'].includes(o.rec)) fail('Chế độ ghi không hợp lệ'); const osd = []; if (o.stamp !== undefined) osd.push(['DateTimeOverlay/enabled', tf(o.stamp)]); if (o.hideTitle !== undefined) osd.push(['channelNameOverlay/enabled', tf(!o.hideTitle)]);
  return eachCam(chs, async (ch) => {
    if (osd.length) await save(d, b, inputUrl(d, ch) + '/overlays', (n) => { for (const [k, v] of osd) if (!put(n, k, v)) fail('Camera không cho đổi chữ trên hình'); }, (n) => osd.every(([k, v]) => at(n, k) === v), 'chữ trên hình');
    if (o.audio !== undefined) await save(d, b, streamUrl(d, ch, 1), (n) => { if (!put(n, 'Audio/enabled', tf(o.audio))) fail('Camera không có âm thanh'); }, (n) => at(n, 'Audio/enabled') === tf(o.audio), 'ghi âm thanh');
    if (o.rec !== undefined) await save(d, b, trackUrl(d, ch), (n) => { const x = schedule(n) || fail('Đầu ghi không cho đổi lịch ghi'); x.kids = [{ text: tf(o.rec === '1') }]; }, (n) => { const x = schedule(n); return !!x && yes(text(x)) === (o.rec === '1'); }, 'chế độ ghi');
  });
}
async function setClock(d, t) {
  const n = await read(d, '/ISAPI/System/time'), zone = (/([+-]\d\d:?\d\d|Z)$/.exec(at(n, 'localTime')) || [''])[0], was = /ntp/i.test(at(n, 'timeMode')); put(n, 'timeMode', 'manual', true); put(n, 'localTime', stamp(t).join('T') + zone, true); await send(d, '/ISAPI/System/time', write(n));
  return was ? 'Đã đặt giờ. Đầu ghi trước đó tự lấy giờ từ Internet, mục này nay đã tắt.' : '';
}
async function setNtp(d, on, server, b) {
  const host = (n) => at(n, 'hostName') || at(n, 'ipAddress'), l = server && (await read(d, '/ISAPI/System/time/ntpServers', true)), first = l && every(l, 'NTPServer')[0];
  if (first && host(first) !== server) {
    const ip = /^\d+(\.\d+){3}$/.test(server), tag = ip ? 'ipAddress' : 'hostName';
    await save(d, b, '/ISAPI/System/time/ntpServers/' + (at(first, 'id') || 1), (n) => { put(n, 'addressingFormatType', ip ? 'ipaddress' : 'hostname'); n.kids = n.kids.filter((k) => k.name !== 'hostName' && k.name !== 'ipAddress'); n.kids.splice(1 + n.kids.findIndex((k) => k.name === 'addressingFormatType'), 0, leaf(tag, server)); }, (n) => host(n) === server, 'máy chủ giờ');
  }
  await save(d, b, '/ISAPI/System/time', (n) => { put(n, 'timeMode', on ? 'NTP' : 'manual', true); if (on) n.kids = n.kids.filter((k) => k.name !== 'localTime'); }, (n) => /ntp/i.test(at(n, 'timeMode')) === on, 'giờ tự động');
}
// Giờ không được phát lại khi hoàn tác: bản cũ chứa giờ lúc sao lưu.
async function restore(d, x) { let body = x.xml; if (x.url === '/ISAPI/System/time') { const n = xml(body).kids.find((k) => k.name), z = (/([+-]\d\d:?\d\d|Z)$/.exec(at(n, 'localTime')) || [''])[0]; if (has(n, 'localTime')) put(n, 'localTime', stamp(Math.round(Date.now() / 1000)).join('T') + z); body = write(n); } await send(d, x.url, body); }

// ---------- đầu ghi ----------
const NET = '/ISAPI/System/Network/interfaces/1/ipAddress';
async function net(d) { const n = await read(d, NET); return { raw: n, ip: at(n, 'ipAddress'), mask: at(n, 'subnetMask'), gw: at(n, 'DefaultGateway/ipAddress'), dns: at(n, 'PrimaryDNS/ipAddress'), dhcp: !/static/i.test(at(n, 'addressingType')) }; }
async function putNet(d, { raw: n }, w) { put(n, 'ipAddress', w.ip); put(n, 'subnetMask', w.mask); put(n, 'DefaultGateway/ipAddress', w.gw); if (w.dns) put(n, 'PrimaryDNS/ipAddress', w.dns); return send(d, NET, write(n)); }
const INFO = '/ISAPI/System/deviceInfo', name = async (d) => at(await read(d, INFO), 'deviceName'), setName = (d, v, b) => save(d, b, INFO, (n) => put(n, 'deviceName', v), (n) => at(n, 'deviceName') === v, 'tên đầu ghi');
async function disks(d) {
  return every(await read(d, '/ISAPI/ContentMgmt/Storage'), 'hdd').map((x) => ({ id: +at(x, 'id'), num: at(x, 'id'), model: at(x, 'hddName') || at(x, 'hddType'), cap: +at(x, 'capacity') * 1048576, free: +at(x, 'freeSpace') * 1048576, status: /^(ok|idle|sleeping)$/i.test(at(x, 'status')) ? 'Hoạt động bình thường' : at(x, 'status') || 'Không rõ', flag: '' })).filter((x) => x.cap > 0);
}
const setDisk = async () => fail('Đầu ghi Hikvision không cho đổi mục này từ CamView'), USERS = '/ISAPI/Security/users';
const users = async (d) => every(await read(d, USERS), 'User').map((u) => ({ id: at(u, 'id'), name: at(u, 'userName'), group: at(u, 'userLevel'), fixed: at(u, 'id') === '1' }));
const userXml = (d, id, n, pass, g) => write({ name: 'User', attrs: { version: '2.0', xmlns: 'http://www.hikvision.com/ver20/XMLSchema' }, kids: [...(id ? [leaf('id', id)] : []), leaf('userName', n), ...(pass ? [leaf('password', pass)] : []), leaf('loginPassword', d.pass), leaf('userLevel', g)] });
const addUser = (d, n, pass, g) => send(d, USERS, userXml(d, 0, n, pass, g), 'POST'), editUser = (d, u, pass, g) => send(d, `${USERS}/${u.id}`, userXml(d, u.id, u.name, pass, g)), removeUser = (d, u) => send(d, `${USERS}/${u.id}`, '', 'DELETE');
async function ownPass(d, old, pass) { const u = (await users(d)).find((x) => x.name === d.user) || fail('Không thấy tài khoản đang dùng'); await send(d, `${USERS}/${u.id}`, userXml(d, u.id, u.name, pass, u.group)); }
const works = async (d) => { if (d.brand === 'hiksdk') return null; const r = await req(d, INFO); return r && (r.status === 200 ? true : r.denied ? false : null); };
const reboot = (d) => send(d, '/ISAPI/System/reboot', '');
module.exports = { groups: [['Viewer', 'Người xem'], ['Operator', 'Người vận hành']], restore, overview, setStreams, image, setImage, setTitles, setChannels, setClock, setNtp, net, putNet, name, setName, disks, setDisk, users, addUser, editUser, removeUser, ownPass, works, reboot };
