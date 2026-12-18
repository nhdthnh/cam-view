'use strict';
// Cấu hình của chính đầu ghi iCatch / Vantech V1: ổ cứng, tài khoản, tên, khởi động lại.
// Chỉ dùng những lệnh đã biết đúng định dạng. Lệnh thiếu tham số (ví dụ GetLogList) từng làm đầu ghi treo và hụt đoạn ghi.
const net = require('net'), { parse, command } = require('./dvrcmd'), { IcatchClient } = require('./icatch'), { checkLogin } = require('./detect');
const { getFile, sendFile, newBatch, exclusive, kid, all, good, YES, readTitle, makeTitle, lastUndo } = require('./config');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), WAIT = +process.env.CAMVIEW_WAIT || 2000;

// ---------- kênh thông báo: đầu ghi gửi toàn bộ trạng thái ngay khi vừa kết nối ----------
function messages(d) {
  return new Promise((ok, no) => {
    const s = net.connect({ host: d.host, port: d.httpPort }), c = []; let quiet, n = 0;
    const stop = (e) => { clearTimeout(t); clearTimeout(quiet); s.destroy(); if (e) return no(e); ok(Buffer.concat(c).toString('utf8')); }, t = setTimeout(() => (n ? stop() : stop(new Error('Đầu ghi không gửi trạng thái ổ cứng'))), 8000);
    s.on('connect', () => s.write(`GET /dvr/msg HTTP/1.1\r\nHost: ${d.host}:${d.httpPort}\r\nAuthorization: Basic ${Buffer.from(`${d.user}:${d.pass}`).toString('base64')}\r\nAccept: */*\r\nConnection: close\r\n\r\n`));
    s.on('data', (x) => { n += x.length; c.push(x); if (n > 2e6) return stop(); clearTimeout(quiet); quiet = setTimeout(() => stop(), 1200); });
    s.on('error', (e) => stop(new Error('Không đọc được trạng thái ổ cứng: ' + (e.code || e.message)))); s.on('close', () => stop());
  });
}
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const raw = (hex) => Buffer.from(String(hex || '').padEnd(8, '0').slice(0, 8), 'hex').readUInt32LE(0); // SMART: byte thấp đứng trước
function readDisks(text) {
  const disks = [...text.matchAll(/<Trigger Event="Disk"[^>]*>/g)].map((m) => attrs(m[0])).filter((a) => +a.Capacity > 0).map((a) => ({ id: +a.ID, num: +a.Num || +a.ID + 1, model: a.Model || '', status: a.Status || '', flag: a.Flag || '', cap: +a.Capacity, free: +a.Available || 0, error: +a.Error || 0, smart: null }));
  for (const m of text.matchAll(/<Trigger Event="SMART"([^>]*)>([\s\S]*?)<\/Trigger>/g)) {
    const x = disks.find((k) => k.id === +attrs(m[1]).ID), s = {}; if (!x) continue;
    for (const a of m[2].matchAll(/<Attribute [^>]*>/g)) { const v = attrs(a[0]), r = raw(v.RAW); if (v.ID === '9') s.hours = r; else if (v.ID === '194') s.temp = r & 255; else if (v.ID === '5') s.moved = r; else if (v.ID === '197') s.pending = r; else if (v.ID === '198') s.lost = r; }
    x.smart = s;
  }
  return [...new Map(disks.map((x) => [x.id, x])).values()];
}

// ---------- đọc chung ----------
const RIGHTS = { login: 'Login', live: 'Live', playback: 'Playback', backup: 'Backup', ptz: 'PTZ', config: 'Config', system: 'System' };
const rights = (u, type) => { const a = (all(u, 'Permission').find((p) => p.attrs.Type === type) || { attrs: {} }).attrs; return { channels: +a.Channels || 0, ...Object.fromEntries(Object.entries(RIGHTS).map(([k, n]) => [k, a[n] === 'True'])) }; };
const readUser = (u) => ({ id: +u.attrs.ID, on: u.attrs.Enable === 'True', name: u.attrs.Name || '', hasPass: !!u.attrs.Password, local: rights(u, 'Local'), remote: rights(u, 'Remote') });
const overview = (d) => exclusive(async () => {
  const out = { disks: [], diskError: '', users: null, name: '', net: null, admin: d.user === 'admin', me: d.user, undo: lastUndo(d) }, sys = (await getFile(d, 'system')).root;
  out.name = readTitle(sys.attrs.Name); out.since = sys.attrs.PowerOn || '';
  try { out.users = all((await getFile(d, 'account')).root, 'User').map(readUser); } catch {}
  try { const r = (await getFile(d, 'service')).root, a = (all(r, 'Static').find((x) => x.attrs.Type !== 'LAN') || { attrs: {} }).attrs, h = (kid(r, 'HTTPD') || { attrs: {} }).attrs; out.net = { ip: a.IP || '', mask: a.Mask || '', gw: a.Gateway || '', dns: a.DNS || '', dhcp: (kid(r, 'DHCP') || { attrs: {} }).attrs.Enable === 'True', web: h.Port || '', rtsp: h.RTSP || '' }; } catch {}
  try { out.disks = readDisks(await messages(d)); } catch (e) { out.diskError = e.message; }
  return out;
});
async function plain(d, xml, name, why) { const r = kid(kid(parse(await command(d, xml)), 'DVR'), name + 'Response'); if (!r || !good(r.attrs.Return)) throw new Error(why); }

// ---------- ổ cứng ----------
const setDisk = (d, id, flag) => exclusive(async () => {
  if (!['OVWR', 'WR'].includes(flag)) throw new Error('Chế độ ghi không hợp lệ');
  const x = readDisks(await messages(d)).find((k) => k.id === id); if (!x) throw new Error('Không thấy ổ cứng này'); if (x.flag === flag) return {};
  await plain(d, `<SetHDD ID="${id}" Flag="${flag}"/>`, 'SetHDD', 'Đầu ghi từ chối đổi chế độ ghi của ổ');
  for (let i = 0; i < 4; i++) { await sleep(WAIT / 2); const now = readDisks(await messages(d)).find((k) => k.id === id); if (now && now.flag === flag) return {}; }
  throw new Error('Đã gửi nhưng đọc lại chưa thấy chế độ ghi đổi');
});
// Kênh 1 có bản ghi quanh thời điểm t không; gửi giống hệt lúc xem lại. Đầu ghi không trả lời gì thì dừng hẳn, không thử tiếp.
const hasRecord = (d, t) => new Promise((ok, no) => {
  const c = new IcatchClient({ host: d.host, port: d.httpPort, user: d.user, pass: d.pass, mask: 1, hq: 1, complete: d.template.slice(7), beg: t, until: t + 600, idle: 6000 });
  let done = false; const end = (v, e) => { if (done) return; done = true; try { c.stop(); } catch {} if (e) no(e); else ok(v); };
  c.onChunk = (x) => end(x.wall >= t - 5 && x.wall <= t + 605); c.on('end', (e) => (c.head || (e && e.silent) ? end(false) : end(false, e || new Error('Đầu ghi không trả lời')))); c.connect().catch((e) => end(false, e));
});
async function oldest(d) {
  const now = Math.floor(Date.now() / 1000) - 1200, H = 3600, look = async (h) => { await sleep(WAIT / 4); return hasRecord(d, now - h * H); };
  if (!(await look(1))) throw new Error('Không thấy bản ghi nào trong giờ vừa qua'); let a = 1, b = 24;
  while (await look(b)) { a = b; b *= 2; if (b > 24 * 400) return { at: now - a * H, more: true }; }
  while (b - a > 2) { const m = Math.round((a + b) / 2); if (await look(m)) a = m; else b = m; }
  return { at: now - a * H };
}

// ---------- tài khoản ----------
const PASS = /^[A-Za-z0-9]{4,16}$/, PASSTEXT = 'Mật khẩu cần 4 đến 16 ký tự, chỉ gồm chữ không dấu và số';
const setUser = (d, id, w) => exclusive(async () => {
  const name = String(w.name || '').trim(), g = await getFile(d, 'account'), list = all(g.root, 'User'), u = list.find((x) => +x.attrs.ID === id); if (!u) throw new Error('Không thấy tài khoản này');
  if (!/^[A-Za-z0-9_.-]{1,16}$/.test(name)) throw new Error('Tên đăng nhập cần 1 đến 16 ký tự, chỉ gồm chữ không dấu, số, dấu . _ -');
  if (name.toLowerCase() === 'admin' || list.some((x) => x !== u && x.attrs.Enable === 'True' && x.attrs.Name.toLowerCase() === name.toLowerCase())) throw new Error('Tên đăng nhập đã có người dùng');
  if (u.attrs.Name === d.user) throw new Error('Đây là tài khoản CamView đang dùng, hãy đăng nhập bằng admin để sửa');
  const pass = String(w.pass || ''); if (pass && !PASS.test(pass)) throw new Error(PASSTEXT); if (w.on && !pass && !u.attrs.Password) throw new Error('Hãy đặt mật khẩu cho tài khoản này');
  const put = (x, check) => {
    const bad = [], set = (a, k, v, label) => { if (!check) a[k] = v; else if (a[k] !== v) bad.push(label); };
    set(x.attrs, 'Enable', YES(w.on), 'bật/tắt'); set(x.attrs, 'Name', name, 'tên đăng nhập'); if (pass) set(x.attrs, 'Password', pass, 'mật khẩu');
    for (const [type, r] of [['Local', w.local], ['Remote', w.remote]]) {
      const p = all(x, 'Permission').find((k) => k.attrs.Type === type); if (!p || !r) continue; const ch = Number(r.channels); if (!Number.isInteger(ch) || ch < 0 || ch >= 2 ** 32) throw new Error('Danh sách camera không hợp lệ');
      set(p.attrs, 'Channels', String(ch), 'camera được xem'); for (const [k, n] of Object.entries(RIGHTS)) set(p.attrs, n, YES(r[k]), 'quyền');
    }
    return [...new Set(bad)];
  };
  put(u, false); await newBatch(d, 'tài khoản ' + name).save(g, (n) => { const x = all(n.root, 'User').find((k) => +k.attrs.ID === id); return x ? put(x, true) : ['tài khoản']; });
  if (w.on && pass && w.remote && w.remote.login) try { await checkLogin({ ...d, user: name, pass }); } catch { return { note: 'Đã lưu, nhưng đăng nhập thử bằng tài khoản này chưa được. Hãy thử lại sau vài phút hoặc khởi động lại đầu ghi.' }; }
  return {};
});
// Trả { active } để nơi gọi biết mật khẩu nào đang dùng được.
const setAdmin = (d, old, pass) => exclusive(async () => {
  if (d.user !== 'admin') throw new Error('Cần đăng nhập CamView bằng admin để đổi mật khẩu admin'); if (old !== d.pass) throw new Error('Mật khẩu hiện tại không đúng'); if (!PASS.test(pass)) throw new Error(PASSTEXT); if (pass === old) throw new Error('Mật khẩu mới trùng mật khẩu cũ');
  const g = await getFile(d, 'account'), a = kid(g.root, 'Admin'); if (!a || a.attrs.Password === undefined) throw new Error('Đầu ghi không cho đổi mật khẩu admin từ đây');
  const b = newBatch(d, 'mật khẩu admin', { undone: true }); await b.keep(g); a.attrs.Password = pass; let refused = ''; // không có Hoàn tác cho mật khẩu
  try { await sendFile(d, g); } catch (e) { refused = e.message; }
  let stored = false, oldWorks = false;
  for (let i = 0; i < 4; i++) {
    await sleep(WAIT / 2);
    for (const p of [pass, old]) try { const n = await getFile({ ...d, pass: p }, 'account'); stored = kid(n.root, 'Admin').attrs.Password === pass; if (p === pass && stored) return { active: true }; if (p === old) oldWorks = true; } catch {}
  }
  if (oldWorks && !stored) throw new Error('Mật khẩu chưa đổi, vẫn dùng mật khẩu cũ. ' + refused);
  if (oldWorks) return { active: false, note: 'Đầu ghi đã lưu mật khẩu mới nhưng vẫn nhận mật khẩu cũ. Mật khẩu mới có thể chỉ có hiệu lực sau khi khởi động lại đầu ghi.' };
  throw new Error('Không đăng nhập lại được bằng cả hai mật khẩu. Hãy thử đăng nhập trực tiếp trên màn hình đầu ghi.');
});

// ---------- hệ thống ----------
const setName = (d, name) => exclusive(async () => {
  name = String(name || '').replace(/[\0-\x1f]/g, '').trim().slice(0, 20); if (!name) throw new Error('Tên đầu ghi không được để trống');
  const g = await getFile(d, 'system'); g.root.attrs.Name = makeTitle(name); await newBatch(d, 'tên đầu ghi').save(g, (n) => (readTitle(n.root.attrs.Name) === name ? [] : ['tên đầu ghi'])); return {};
});
const reboot = (d) => exclusive(async () => { await plain(d, '<Reboot/>', 'Reboot', 'Đầu ghi từ chối khởi động lại'); return {}; });
module.exports = { overview, setDisk, oldest, setUser, setAdmin, setName, reboot };
