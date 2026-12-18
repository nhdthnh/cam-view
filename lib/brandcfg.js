'use strict';
// Cấu hình tập trung cho Dahua và Hikvision. Cùng cách gọi với config.js và dvr.js của iCatch; phần riêng từng hãng ở cfg-dahua.js và cfg-hik.js.
// Nguyên tắc giữ nguyên: đọc bản mới, chỉ đổi đúng mục được yêu cầu, sao lưu, ghi, đọc lại đối chiếu. Sai mật khẩu thì dừng ngay.
const fs = require('fs'), path = require('path'), vault = require('./vault'), { checkNet, ping } = require('./config'), { WAIT, CODEC, RATE, fail, sleep, uniq, confirmed, eachCam } = require('./cfg-common');
const { playKind } = require('./brands'), Dahua = require('./cfg-dahua'), Hik = require('./cfg-hik');
// Đầu ghi Hikvision lấy hình bằng RTSP, không mở cổng web: cấu hình đi qua cổng riêng. Số kênh ISAPI trùng số kênh trong đường dẫn RTSP.
const sdkOnly = (d) => !d.brand && playKind(d) === 'hik', view = (d) => (sdkOnly(d) ? { ...d, brand: 'hiksdk', isapi: undefined } : d);
const by = (d) => (d.brand === 'dahua' ? Dahua : Hik), can = (d) => ['dahua', 'hik', 'hiksdk'].includes(d.brand) || sdkOnly(d), clean = (s, n) => String(s || '').replace(/[\0-\x1f]/g, '').trim().slice(0, n);
const queue = new Map(); // mỗi đầu ghi chỉ làm một việc một lúc
const exclusive = (d, fn) => { const k = `${d.host}:${d.httpPort}`, p = (queue.get(k) || Promise.resolve()).then(fn); queue.set(k, p.catch(() => {})); return p; };

// ---------- sao lưu và hoàn tác ----------
const DIRS = { root: '' }, setBackupDir = (p) => { DIRS.root = path.join(p, 'hang-khac'); };
const files = () => { try { return fs.readdirSync(DIRS.root).filter((f) => f.endsWith('.json')).sort(); } catch { return []; } };
function newest(d) { for (const f of files().reverse()) try { const j = JSON.parse(fs.readFileSync(path.join(DIRS.root, f), 'utf8')); if (j.host === d.host && j.port === d.httpPort && !j.undone) return { ...j, id: f }; } catch {} return null; }
const lastUndo = (d) => { const b = newest(d); return b && { id: b.id, what: b.what, n: b.n }; };
function batch(d, what) {
  const items = [], name = `${Date.now()}.json`;
  return { async keep(x) { items.push(x); fs.mkdirSync(DIRS.root, { recursive: true }); fs.writeFileSync(path.join(DIRS.root, name), JSON.stringify({ host: d.host, port: d.httpPort, brand: d.brand, what, n: items.length, data: await vault.seal(JSON.stringify(items)) })); } };
}
const undo = (d, id) => exclusive(d, async () => {
  const b = newest(d); if (!b || b.id !== id || b.brand !== d.brand) fail('Không còn bản sao lưu này'); const errs = [];
  for (const x of JSON.parse(await vault.open(b.data)).reverse()) try { await by(d).restore(d, x); } catch (e) { if (e.denied) throw e; errs.push(e.message); }
  if (errs.length) fail('Chưa hoàn tác hết. ' + uniq(errs).join('; ')); const { id: _, ...j } = b; fs.writeFileSync(path.join(DIRS.root, id), JSON.stringify({ ...j, undone: true })); return {};
});

// ---------- camera ----------
const overview = (d) => exclusive(d, async () => ({ ...(await by(d).overview(d)), undo: lastUndo(d), codec: CODEC, rate: RATE, kb: true, measured: false, camNet: false, titleMax: 32 }));
const liveInfo = async () => []; // các hãng này không báo số đo thật qua đường cấu hình
const getImage = (d, ch) => exclusive(d, async () => { const { levels, modes } = await by(d).image(d, ch); return { levels, modes }; });
const setStreams = (d, chs, main, sub) => exclusive(d, () => by(d).setStreams(d, chs, main, sub, batch(d, 'luồng hình')));
const setImage = (d, chs, set) => exclusive(d, async () => {
  const b = batch(d, 'hình ảnh'); return eachCam(chs, async (ch) => {
    const now = await by(d).image(d, ch), want = {};
    for (const [k, v] of Object.entries(set)) { const l = now.levels.find((x) => x.k === k), m = now.modes.find((x) => x.k === k); if (l ? !(typeof v === 'number' && v >= l.min && v <= l.max) : !(m && m.list.includes(v))) fail('Camera không hỗ trợ một mục đã chọn'); if ((l || m).v !== v) want[k] = v; }
    if (Object.keys(want).length) await by(d).setImage(d, ch, want, b);
  });
});
const setChannels = (d, chs, o) => exclusive(d, async () => (await by(d).setChannels(d, chs, o, batch(d, 'kênh và ghi hình'))) || {});
const setTitles = (d, names) => exclusive(d, async () => {
  const n = Object.fromEntries(Object.entries(names).map(([c, t]) => [c, clean(t, 32)])); if (!Object.keys(n).length || Object.values(n).some((t) => !t)) fail('Tên camera không được để trống');
  await by(d).setTitles(d, n, batch(d, 'tên camera')); return { names: n };
});
const setClock = (d, shift = 0) => exclusive(d, async () => { const note = await by(d).setClock(d, Math.round(Date.now() / 1000) + shift); return note ? { note } : {}; });
const setNtp = (d, on, server) => exclusive(d, async () => { if ((on || server) && !/^[A-Za-z0-9][\w.-]{0,62}$/.test(server)) fail('Máy chủ giờ không hợp lệ'); await by(d).setNtp(d, on, server, batch(d, 'giờ tự động')); return {}; });

// ---------- đầu ghi ----------
const dvrOverview = (d) => exclusive(d, async () => {
  const x = by(d), out = { brand: true, disks: [], diskError: '', users: null, groups: x.groups, name: '', net: null, me: d.user, undo: lastUndo(d) }, soft = async (f) => { try { await f(); } catch (e) { if (e.denied) throw e; return e.message; } };
  await soft(async () => (out.name = await x.name(d))); await soft(async () => (out.users = await x.users(d)));
  await soft(async () => { const { ip, mask, gw, dns, dhcp } = await x.net(d); out.net = { ip, mask, gw, dns, dhcp, web: d.brand === 'hiksdk' ? '' : d.httpPort, rtsp: d.rtspPort }; });
  out.diskError = (await soft(async () => (out.disks = await x.disks(d)))) || ''; return out;
});
const setDisk = (d, id, flag) => exclusive(d, async () => { if (!['OVWR', 'WR'].includes(flag)) fail('Chế độ ghi không hợp lệ'); await by(d).setDisk(d, flag, batch(d, 'chế độ ghi ổ cứng')); return {}; });
const strong = (p) => (p.length >= 8 && p.length <= 16 && !/[^\x21-\x7e]/.test(p) && [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length >= 2 ? p : fail('Mật khẩu cần 8 đến 16 ký tự không dấu, có ít nhất hai loại trong: chữ thường, chữ hoa, số, ký hiệu'));
// b: { uid, name, pass, group, remove }. uid trống là tạo mới.
const setUser = (d, b) => exclusive(d, async () => {
  const x = by(d), list = await x.users(d), u = b.uid ? list.find((k) => k.id === String(b.uid)) : null, pass = String(b.pass || ''), group = String(b.group || ''); if ((b.uid || b.remove) && !u) fail('Không thấy tài khoản này');
  if (u && (u.fixed || u.name === d.user)) fail('Không sửa tài khoản này ở đây');
  if (b.remove) { await x.removeUser(d, u); await confirmed(async () => ((await x.users(d)).some((k) => k.name === u.name) ? ['xoá tài khoản'] : [])); return {}; }
  if (!x.groups.some((g) => g[0] === group) && !(u && u.group === group)) fail('Nhóm quyền không hợp lệ'); if (pass) strong(pass); const name = u ? u.name : String(b.name || '').trim();
  if (u) await x.editUser(d, u, pass, group);
  else {
    if (!/^[A-Za-z0-9_.-]{1,16}$/.test(name)) fail('Tên đăng nhập cần 1 đến 16 ký tự, chỉ gồm chữ không dấu, số, dấu . _ -'); if (list.some((k) => k.name.toLowerCase() === name.toLowerCase())) fail('Tên đăng nhập đã có người dùng');
    strong(pass); await x.addUser(d, name, pass, group);
  }
  await confirmed(async () => { const n = (await x.users(d)).find((k) => k.name === name); return n && n.group === group ? [] : ['tài khoản']; }); return {};
});
// Trả { active } để nơi gọi biết mật khẩu nào đang dùng được. Mật khẩu mới chỉ được thử đúng một lần.
const setAdmin = (d, old, pass) => exclusive(d, async () => {
  if (old !== d.pass) fail('Mật khẩu hiện tại không đúng'); strong(pass); if (pass === old) fail('Mật khẩu mới trùng mật khẩu cũ'); const x = by(d); await x.ownPass(d, old, pass); await sleep(WAIT);
  return (await x.works({ ...d, pass })) === false ? { active: false, note: 'Đầu ghi báo đã đổi nhưng chưa nhận mật khẩu mới. Hãy đăng nhập trên trang web của đầu ghi để kiểm tra, đừng thử nhiều lần kẻo tài khoản bị khoá.' } : { active: true };
});
const setName = (d, name) => exclusive(d, async () => { name = clean(name, 32); if (!name) fail('Tên đầu ghi không được để trống'); await by(d).setName(d, name, batch(d, 'tên đầu ghi')); return {}; });
const setDvrNet = (d, w) => exclusive(d, async () => {
  const same = checkNet(w), x = by(d), n = await x.net(d), moved = w.ip !== n.ip; if (n.dhcp) fail('Đầu ghi đang nhận IP tự động, hãy chuyển sang IP tĩnh trên màn hình đầu ghi trước');
  if (n.ip !== d.host) fail('CamView đang kết nối qua một địa chỉ khác với IP của đầu ghi (xem từ xa). Đổi lúc này có thể làm mất kết nối, hãy làm trong mạng nội bộ');
  if (!same(n.ip)) fail('IP mới khác mạng với IP cũ, CamView sẽ mất đầu ghi, nên chưa đổi gì'); if (['ip', 'mask', 'gw', 'dns'].every((k) => w[k] === n[k])) return { host: d.host };
  if (moved && (await ping(w.ip))) fail(`IP ${w.ip} đang có thiết bị khác dùng`); let refused = '';
  try { refused = (await x.putNet(d, n, w)) || ''; } catch (e) { if (e.denied) throw e; refused = e.message; } // đổi IP ngay thì có thể không kịp trả lời
  for (let i = 0; i < 20; i++) { await sleep(WAIT); if (moved && !(await ping(w.ip))) continue; try { const k = await x.net({ ...d, host: w.ip }); if (k.ip === w.ip && k.mask === w.mask && k.gw === w.gw) return { host: w.ip }; } catch (e) { if (e.denied) throw e; } }
  fail(`Không thấy đầu ghi ở địa chỉ mới. ${(await ping(n.ip)) ? 'Đầu ghi vẫn ở ' + n.ip + '.' : 'Hãy xem mục Mạng trên màn hình đầu ghi.'} ${refused}`.trim());
});
const reboot = (d) => exclusive(d, async () => { await by(d).reboot(d); return {}; });
const no = (m) => async () => fail(m);
const over = (o) => Object.fromEntries(Object.entries(o).map(([k, f]) => [k, (d, ...a) => f(view(d), ...a)]));
const named = async (d, names) => { const { names: n, ...r } = await setTitles(view(d), names); d.names = { ...d.names, ...n }; return r; };
const conf = { ...over({ overview, liveInfo, getImage, setStreams, setImage, setChannels, setClock, setNtp, undo, setDvrNet, setCamClock: no('Đầu ghi này không cho đặt giờ riêng từng camera từ CamView'), setNetwork: no('Đầu ghi này không cho đổi IP camera từ CamView') }), setTitles: named };
const dvr = over({ overview: dvrOverview, setDisk, setUser: (d, id, b) => setUser(d, b), setAdmin, setName, reboot, oldest: no('Chưa hỗ trợ tìm bản ghi cũ nhất trên đầu ghi này') });
module.exports = { can, sdkOnly, conf, dvr, setBackupDir };
