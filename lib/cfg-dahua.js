'use strict';
// Cấu hình Dahua và các hãng dùng chung nền, qua /cgi-bin/ (HTTP API công khai của hãng). Cấu hình là danh sách khoá=giá trị.
const { req, table } = require('./brands'), { CODEC, RATE, codeOf, KBPS, uniq, byNum, fail, stamp, idOf, sure, confirmed, eachCam, pickStream, unlike } = require('./cfg-common');
const CGI = '/cgi-bin/', e = encodeURIComponent, on = (v) => v === 'true', index = (d, ch) => idOf(d, ch) - 1;
async function read(d, name, quiet) {
  const r = sure(await req(d, `${CGI}configManager.cgi?action=getConfig&name=${name}`, { wait: 20000 })); if (r.status !== 200 || /^\s*Error/i.test(r.body)) { if (quiet) return {}; fail(`Đầu ghi không có mục ${name}`); }
  return Object.fromEntries(Object.entries(table(r.body)).map(([k, v]) => [k.replace(/^table\./, ''), v]));
}
async function call(d, url, why) { const r = sure(await req(d, CGI + url, { wait: 15000 })); if (r.status !== 200 || !/^\s*(OK|true)\b/i.test(r.body)) fail(why); }
async function send(d, set) { const all = Object.entries(set); for (let i = 0; i < all.length; i += 12) await call(d, 'configManager.cgi?action=setConfig' + all.slice(i, i + 12).map(([k, v]) => `&${k}=${e(v)}`).join(''), 'Đầu ghi từ chối lưu'); } // chia nhỏ để địa chỉ không quá dài
async function save(d, b, name, now, set, label) { // chỉ ghi những khoá đầu ghi thật sự có
  const diff = Object.fromEntries(Object.entries(set).filter(([k, v]) => now[k] !== undefined && now[k] !== String(v)).map(([k, v]) => [k, String(v)])); if (!Object.keys(diff).length) return;
  await b.keep(Object.fromEntries(Object.keys(diff).map((k) => [k, now[k]]))); await send(d, diff); await confirmed(async () => { const n = await read(d, name); return Object.keys(diff).some((k) => n[k] !== diff[k]) ? [label] : []; });
}

// ---------- luồng hình ----------
const NAMED = { QCIF: '176X144', CIF: '352X288', QVGA: '320X240', VGA: '640X480', D1: '704X576', '4CIF': '704X576', '960H': '960X576', '720P': '1280X720', 720: '1280X720', '1.3M': '1280X960', '1080P': '1920X1080', 1080: '1920X1080', '1080N': '960X1080', UXGA: '1600X1200', '3M': '2048X1536' };
const size = (s) => { s = String(s).trim().toUpperCase(); const m = /^(\d{3,5})[X*](\d{3,5})$/.exec(s); return m ? `${m[1]}X${m[2]}` : NAMED[s] || ''; }, names = (cap) => String(cap.ResolutionTypes || '').split(',');
// Máy thật từng báo khoảng bitrate cao hơn mức nó đang chạy, nên cho chọn cả mức thấp hơn rồi đọc lại để biết máy có nhận không.
const caps = new Map();
// Có máy trả giới hạn của mọi kênh trong một lần hỏi, có máy phải hỏi từng kênh.
async function limits(d, ch, fresh) {
  const k = `${d.host}:${d.httpPort}`, i = index(d, ch), take = (body, one) => { for (const [key, v] of Object.entries(table(body))) { const m = /^(?:\w+\.)?caps(?:\[(\d+)\])?\.(MainFormat|ExtraFormat)\[0\]\.Video\.(\w+)$/.exec(key); if (m) ((all[one ?? +m[1]] ??= { main: {}, sub: {} })[m[2] === 'MainFormat' ? 'main' : 'sub'])[m[3]] = v; } };
  let all = caps.get(k); if (!all || fresh) { all = {}; caps.set(k, all); const r = await req(d, CGI + 'encode.cgi?action=getConfigCaps', { wait: 15000 }); if (r && r.denied) sure(r); if (r && r.status === 200 && /caps\[/.test(r.body)) { all.whole = true; take(r.body); } }
  if (!all[i] && !all.whole) { const r = await req(d, `${CGI}encode.cgi?action=getConfigCaps&channel=${idOf(d, ch)}`, { wait: 6000 }); if (r && r.denied) sure(r); all[i] = { main: {}, sub: {} }; if (r && r.status === 200) take(r.body, i); }
  return all[i] || { main: {}, sub: {} };
}
function stream(t, i, part, cap = {}) {
  const v = (k) => t[`Encode[${i}].${part}[0].Video.${k}`]; if (v('FPS') === undefined || (part === 'ExtraFormat' && t[`Encode[${i}].${part}[0].VideoEnable`] === 'false')) return null;
  const res = v('Width') > 0 ? `${v('Width')}X${v('Height')}` : size(v('resolution') || v('CustomResolutionName') || ''), q = +v('BitRate') || 0, fps = Math.round(+v('FPS')), enc = codeOf(CODEC, v('Compression')), rc = codeOf(RATE, v('BitRateControl')), list = String(cap.BitRateOptions || '').split(',').map(Number).filter(Boolean), known = (x) => x !== null;
  return {
    res, fps, q, enc, rc, kb: true, resList: uniq([res, ...names(cap).map(size)]).filter(Boolean), fpsList: uniq([fps, ...Array.from({ length: Math.min(60, +cap.FPSMax || Math.max(25, fps)) }, (_, n) => n + 1)]).sort(byNum),
    qList: uniq([q, ...(list.length > 2 ? list : KBPS.filter((x) => (list.length === 2 ? x >= list[0] / 8 && x <= list[1] : x <= 8192)))]).filter(Boolean).sort(byNum), encList: uniq([enc, ...String(cap.CompressionTypes || '').split(',').map((x) => codeOf(CODEC, x))]).filter(known), rcList: uniq([rc, 0, 2]).filter(known),
  };
}
const RECS = [['0', 'Theo lịch'], ['1', 'Ghi liên tục'], ['2', 'Không ghi']];
async function overview(d) {
  const enc = await read(d, 'Encode'), title = await read(d, 'ChannelTitle', true), osd = await read(d, 'VideoWidget', true), rec = await read(d, 'RecordMode', true), remote = await read(d, 'RemoteDevice', true), ntp = await read(d, 'NTP', true), ips = {}, channels = [];
  for (const [k, v] of Object.entries(remote)) { const m = /^RemoteDevice\.(.+)\.Address$/.exec(k), n = m && /_(\d+)$/.exec(m[1]); if (n && remote[`RemoteDevice.${m[1]}.Enable`] !== 'false') ips[+n[1]] = v; }
  // Đầu ghi NVR vẫn báo luồng mặc định cho kênh chưa gắn camera. Đầu ghi lai thì kênh analog không có trong danh sách này nên không kết luận được.
  const kind = await req(d, CGI + 'magicBox.cgi?action=getDeviceClass'), nvr = !!kind && kind.status === 200 && /class=\s*NVR/i.test(kind.body), empty = (i) => nvr && remote[`RemoteDevice.uuid:System_CONFIG_NETCAMERA_INFO_${i}.Enable`] === 'false';
  const t0 = Date.now(), t = sure(await req(d, CGI + 'global.cgi?action=getCurrentTime')), m = /(\d+)-(\d+)-(\d+) (\d+):(\d+):(\d+)/.exec(t.body);
  let first = true; for (let ch = 1; ch <= d.channels; ch++) {
    const i = index(d, ch); if (empty(i)) { channels.push({ ch, title: title[`ChannelTitle[${i}].Name`] || '', ip: '', kbps: 0, res: '', fps: 0, net: null, on: false, conti: false, empty: true, error: 'Chưa gắn camera' }); continue; }
    const c = await limits(d, ch, first), main = stream(enc, i, 'MainFormat', c.main), o = { ch, title: title[`ChannelTitle[${i}].Name`] || '', ip: ips[i] || '', main, sub: stream(enc, i, 'ExtraFormat', c.sub), kbps: main ? main.q : 0, res: '', fps: 0, net: null }, flag = (x) => (x === undefined ? undefined : on(x)); first = false;
    if (!main) o.error = 'Đầu ghi không báo luồng của kênh này'; o.stamp = flag(osd[`VideoWidget[${i}].TimeTitle.EncodeBlend`]); const shown = flag(osd[`VideoWidget[${i}].ChannelTitle.EncodeBlend`]); if (shown !== undefined) o.hideTitle = !shown;
    o.audio = flag(enc[`Encode[${i}].MainFormat[0].AudioEnable`]); o.rec = rec[`RecordMode[${i}].Mode`]; o.conti = o.rec !== '2'; channels.push(o);
  }
  return { channels, recs: RECS, ntp: ntp['NTP.Enable'] === undefined ? null : { on: on(ntp['NTP.Enable']), server: ntp['NTP.Address'] || '' }, clock: m ? Math.round((new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - t0) / 1000) : null };
}
const setStreams = (d, chs, main, sub, b) => eachCam(chs, async (ch) => {
  const t = await read(d, 'Encode'), i = index(d, ch), c = await limits(d, ch), set = {}, want = [];
  for (const [w, part, cap, label] of [[main, 'MainFormat', c.main, 'luồng chính'], [sub, 'ExtraFormat', c.sub, 'luồng phụ']]) {
    const x = pickStream(w, stream(t, i, part, cap), label), put = {}, key = (n, k) => `Encode[${i}].${part}[${n}].Video.${k}`; if (!Object.keys(x).length) continue; want.push([part, x]);
    if (x.res) { [put.Width, put.Height] = x.res.split('X'); for (const k of ['resolution', 'CustomResolutionName']) { const old = t[key(0, k)]; if (old) put[k] = /^\d+x\d+$/i.test(old) ? x.res.toLowerCase() : names(cap).find((r) => size(r) === x.res) || x.res.toLowerCase(); } }
    if (x.fps) put.FPS = x.fps; if (x.q) put.BitRate = x.q; if (x.rc !== undefined) put.BitRateControl = RATE[x.rc]; if (x.enc !== undefined) put.Compression = CODEC[x.enc];
    // [1], [2] là luồng ghi khi có chuyển động và báo động: đổi theo nếu đang giống luồng thường.
    for (const n of [0, 1, 2]) for (const [k, v] of Object.entries(put)) if (t[key(n, k)] !== undefined && (n === 0 || t[key(n, k)] === t[key(0, k)])) set[key(n, k)] = String(v);
  }
  const keys = Object.keys(set).filter((k) => t[k] !== set[k]); if (!want.length) return; if (!keys.length) fail('Đầu ghi không có mục cần đổi'); await b.keep(Object.fromEntries(keys.map((k) => [k, t[k]]))); await send(d, Object.fromEntries(keys.map((k) => [k, set[k]])));
  await confirmed(async () => { const n = await read(d, 'Encode'); return want.flatMap(([part, x]) => unlike(stream(n, i, part), x)); });
});

// ---------- hình ảnh ----------
async function image(d, ch) {
  const i = index(d, ch), c = await read(d, 'VideoColor', true), o = await read(d, 'VideoInOptions', true), s = await read(d, 'VideoInSharpness', true), levels = [], modes = [], where = {}, YN = { true: 'Bật', false: 'Tắt' };
  for (const [k, label, name, t] of [['Brightness', 'Độ sáng', 'VideoColor', c], ['Contrast', 'Tương phản', 'VideoColor', c], ['Saturation', 'Độ đậm màu', 'VideoColor', c], ['Hue', 'Sắc màu', 'VideoColor', c], ['Gamma', 'Gamma', 'VideoColor', c], ['Sharpness', 'Độ nét', 'VideoInSharpness', s]]) { const key = `${name}[${i}][0].${k}`, v = t[key]; if (v !== undefined && v !== '' && +v >= 0 && +v <= 100) { levels.push({ k, label, v: +v, min: 0, max: 100 }); where[k] = [name, key]; } }
  for (const [k, label, names] of [['DayNightColor', 'Ngày / đêm', { 0: 'Luôn có màu', 1: 'Tự động', 2: 'Đen trắng' }], ['Mirror', 'Lật trái phải', YN], ['Flip', 'Lật trên dưới', YN]]) { const key = `VideoInOptions[${i}].${k}`; if (names[o[key]]) { modes.push({ k, label, v: o[key], list: Object.keys(names), names }); where[k] = ['VideoInOptions', key]; } }
  return { levels, modes, where, raw: { ...c, ...o, ...s } };
}
async function setImage(d, ch, set, b) { const now = await image(d, ch), by = {}; for (const [k, v] of Object.entries(set)) { const [name, key] = now.where[k]; (by[name] ??= {})[key] = v; } for (const [name, s] of Object.entries(by)) await save(d, b, name, now.raw, s, 'hình ảnh'); }

// ---------- tên, chữ trên hình, ghi hình, giờ ----------
async function setTitles(d, list, b) { await save(d, b, 'ChannelTitle', await read(d, 'ChannelTitle'), Object.fromEntries(Object.entries(list).map(([ch, t]) => [`ChannelTitle[${index(d, +ch)}].Name`, t])), 'tên kênh'); }
async function setChannels(d, chs, o, b) {
  const put = async (name, key, v, label) => { if (v !== undefined) await save(d, b, name, await read(d, name), Object.fromEntries(chs.map((ch) => [key(index(d, ch)), v])), label); };
  if (o.rec !== undefined && !RECS.some((x) => x[0] === o.rec)) fail('Chế độ ghi không hợp lệ');
  await put('VideoWidget', (i) => `VideoWidget[${i}].TimeTitle.EncodeBlend`, o.stamp, 'hiện giờ'); await put('VideoWidget', (i) => `VideoWidget[${i}].ChannelTitle.EncodeBlend`, o.hideTitle === undefined ? undefined : !o.hideTitle, 'hiện tên');
  await put('Encode', (i) => `Encode[${i}].MainFormat[0].AudioEnable`, o.audio, 'ghi âm thanh'); await put('RecordMode', (i) => `RecordMode[${i}].Mode`, o.rec, 'chế độ ghi');
}
const setClock = (d, t) => call(d, 'global.cgi?action=setCurrentTime&time=' + stamp(t).join('%20'), 'Đầu ghi từ chối đổi giờ');
async function setNtp(d, enable, server, b) { await save(d, b, 'NTP', await read(d, 'NTP'), { 'NTP.Enable': enable, ...(server ? { 'NTP.Address': server } : {}) }, 'giờ tự động'); }

// ---------- đầu ghi ----------
async function net(d) { const n = await read(d, 'Network'), card = n['Network.DefaultInterface'] || 'eth0', g = (k) => n[`Network.${card}.${k}`] || ''; return { card, ip: g('IPAddress'), mask: g('SubnetMask'), gw: g('DefaultGateway'), dns: g('DnsServers[0]'), dhcp: on(g('DhcpEnable')) }; }
const putNet = (d, n, w) => send(d, Object.fromEntries(Object.entries({ IPAddress: w.ip, SubnetMask: w.mask, DefaultGateway: w.gw, ...(w.dns ? { 'DnsServers[0]': w.dns } : {}) }).map(([k, v]) => [`Network.${n.card}.${k}`, v])));
const name = async (d) => (await read(d, 'General', true))['General.MachineName'] || '';
const setName = async (d, v, b) => save(d, b, 'General', await read(d, 'General'), { 'General.MachineName': v }, 'tên đầu ghi');
const group = (t, re) => { const out = {}; for (const [k, v] of Object.entries(t)) { const m = re.exec(k); if (m) (out[m[1]] ??= {})[m[2]] = v; } return out; };
async function disks(d) {
  const r = sure(await req(d, CGI + 'storageDevice.cgi?action=getDeviceAllInfo', { wait: 15000 })); if (r.status !== 200) fail('Đầu ghi không báo tình trạng ổ cứng.'); const over = (await read(d, 'StorageGroup', true))['StorageGroup[0].OverWrite'];
  return Object.entries(group(table(r.body), /info\[(\d+)\]\.(.+)$/)).map(([i, x]) => {
    const sum = (f) => Object.entries(x).filter(([k]) => new RegExp(`^Detail\\[\\d+\\]\\.${f}$`).test(k)).reduce((a, [, v]) => a + +v, 0), cap = sum('TotalBytes'), bad = (x.State && !/success|running/i.test(x.State)) || Object.entries(x).some(([k, v]) => /IsError$/.test(k) && v === 'true');
    return { id: +i, num: +i + 1, model: x.Name || '', cap, free: Math.max(0, cap - sum('UsedBytes')), status: bad ? 'Error' : 'Hoạt động bình thường', flag: over === undefined ? '' : on(over) ? 'OVWR' : 'WR' };
  }).filter((x) => x.cap > 0);
}
async function setDisk(d, flag, b) { const g = await read(d, 'StorageGroup'), keys = Object.keys(g).filter((k) => /\.OverWrite$/.test(k)); if (!keys.length) fail('Đầu ghi không cho đổi mục này'); await save(d, b, 'StorageGroup', g, Object.fromEntries(keys.map((k) => [k, flag === 'OVWR'])), 'chế độ ghi'); }
async function users(d) {
  const r = sure(await req(d, CGI + 'userManager.cgi?action=getUserInfoAll')); if (r.status !== 200) fail('Đầu ghi không cho xem danh sách tài khoản');
  return Object.values(group(table(r.body), /users\[(\d+)\]\.(Name|Group|Reserved)$/)).filter((u) => u.Name).map((u) => ({ id: u.Name, name: u.Name, group: u.Group || '', fixed: on(u.Reserved) || /^(admin|888888|666666|default)$/i.test(u.Name) }));
}
const addUser = (d, n, pass, g) => call(d, `userManager.cgi?action=addUser&user.Name=${e(n)}&user.Password=${e(pass)}&user.Group=${e(g)}&user.Sharable=true&user.Reserved=false`, 'Đầu ghi từ chối tạo tài khoản, có thể do mật khẩu chưa đủ mạnh');
async function editUser(d, u, pass, g) {
  if (g !== u.group) await call(d, `userManager.cgi?action=modifyUser&name=${e(u.name)}&user.Name=${e(u.name)}&user.Group=${e(g)}&user.Sharable=true&user.Reserved=false`, 'Đầu ghi từ chối đổi nhóm quyền');
  if (pass) await call(d, `userManager.cgi?action=modifyPasswordByManager&userName=${e(u.name)}&pwd=${e(pass)}&managerName=${e(d.user)}&managerPwd=${e(d.pass)}&accountType=0`, 'Đầu ghi không cho đặt lại mật khẩu này. Hãy xoá tài khoản rồi tạo lại');
}
const removeUser = (d, u) => call(d, 'userManager.cgi?action=deleteUser&name=' + e(u.name), 'Đầu ghi từ chối xoá tài khoản');
const ownPass = (d, old, pass) => call(d, `userManager.cgi?action=modifyPassword&name=${e(d.user)}&pwd=${e(pass)}&pwdOld=${e(old)}`, 'Đầu ghi từ chối đổi mật khẩu, có thể do mật khẩu mới chưa đủ mạnh');
const works = async (d) => { const r = await req(d, CGI + 'magicBox.cgi?action=getSystemInfo'); return r && (r.status === 200 ? true : r.denied ? false : null); };
const reboot = (d) => call(d, 'magicBox.cgi?action=reboot', 'Đầu ghi từ chối khởi động lại');
module.exports = { groups: [['user', 'Người xem'], ['admin', 'Quản trị']], restore: send, overview, setStreams, image, setImage, setTitles, setChannels, setClock, setNtp, net, putNet, name, setName, disks, setDisk, users, addUser, editUser, removeUser, ownPass, works, reboot };
