'use strict';
// Tài khoản dùng CamView trên máy này. Chưa có tài khoản nào thì không hỏi đăng nhập, mọi người dùng toàn quyền.
// Đây là phân quyền trong giao diện CamView, không đổi tài khoản trên đầu ghi.
const crypto = require('crypto'), { promisify } = require('util'), scrypt = promisify(crypto.scrypt);
const RIGHTS = ['playback', 'record', 'ptz', 'sound', 'talk'], ALL = { name: '', admin: true, open: true };
const sessions = new Map(), fails = new Map();
const hash = async (pass, salt) => (await scrypt(String(pass), Buffer.from(salt, 'hex'), 32)).toString('hex');
const fail = (t) => { throw new Error(t); }, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), same = (a, b) => a.toLowerCase() === b.toLowerCase();
const tokenOf = (req) => (/(?:^|;\s*)camview=([a-f0-9]{48})(?:;|$)/.exec(req.headers.cookie || '') || [])[1];

function make(cfg, save) {
  const list = () => cfg.users || [], find = (n) => list().find((u) => same(u.name, String(n || '').trim()));
  // Người đang gửi yêu cầu. null là chưa đăng nhập.
  const who = (req) => { if (!list().length) return { user: ALL, token: '' }; const t = tokenOf(req), s = sessions.get(t), u = s && find(s.name); return u ? { user: u, token: t } : null; };
  const sees = (u, ch) => !!u && (u.admin || (u.cams || []).includes(+ch)), may = (u, right) => !!u && (u.admin || !!(u.rights || {})[right]);
  const kick = (name) => { for (const [t, s] of sessions) if (same(s.name, name)) { sessions.delete(t); for (const w of s.socks) w.shut(); } };
  const track = (token, w) => { const s = sessions.get(token); if (!s) return; s.socks.add(w); w.on('close', () => s.socks.delete(w)); };
  async function login(name, pass) {
    const k = String(name || '').trim().toLowerCase(), f = fails.get(k) || { n: 0, until: 0 }; if (f.until > Date.now()) fail(`Nhập sai nhiều lần, hãy chờ ${Math.ceil((f.until - Date.now()) / 1000)} giây`);
    const u = find(name), ok = crypto.timingSafeEqual(Buffer.from(await hash(pass, u ? u.salt : '00'.repeat(16)), 'hex'), u ? Buffer.from(u.hash, 'hex') : Buffer.alloc(32));
    if (!u || !ok) { f.n++; if (f.n % 5 === 0) f.until = Date.now() + 60000; fails.set(k, f); await sleep(400); fail('Sai tên đăng nhập hoặc mật khẩu'); } fails.delete(k);
    return grant(u.name);
  }
  const logout = (t) => { const s = sessions.get(t); sessions.delete(t); if (s) for (const w of s.socks) w.shut(); };
  const view = () => list().map((u) => ({ name: u.name, admin: !!u.admin, cams: u.cams || [], rights: u.rights || {} }));
  async function set(me, b) {
    const name = String(b.name || '').trim(), was = b.was ? find(b.was) : null, pass = String(b.pass || ''); if (!/^[^\0-\x1f<>]{1,30}$/.test(name)) fail('Tên đăng nhập cần từ 1 đến 30 ký tự'); if (b.was && !was) fail('Không còn tài khoản này');
    const twin = find(name); if (twin && twin !== was) fail('Tên đăng nhập đã có'); if (!was && !pass) fail('Hãy đặt mật khẩu'); if (pass && pass.length < 6) fail('Mật khẩu cần ít nhất 6 ký tự');
    const admin = !!b.admin, others = list().filter((u) => u !== was); if (!admin && !others.some((u) => u.admin)) fail(list().length ? 'Phải còn ít nhất một quản trị' : 'Tài khoản đầu tiên phải là quản trị');
    const u = { name, admin, cams: admin ? [] : [...new Set((Array.isArray(b.cams) ? b.cams : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))], rights: admin ? {} : Object.fromEntries(RIGHTS.map((r) => [r, !!Object(b.rights)[r]])), salt: was && was.salt, hash: was && was.hash };
    if (pass) { u.salt = crypto.randomBytes(16).toString('hex'); u.hash = await hash(pass, u.salt); } const mine = was && !me.open && same(was.name, me.name);
    cfg.users = was ? list().map((x) => (x === was ? u : x)) : [...list(), u]; save(); if (was && !mine) kick(was.name); else if (mine) for (const s of sessions.values()) if (same(s.name, was.name)) s.name = u.name; return { first: !was && cfg.users.length === 1 };
  }
  function remove(me, name) {
    const u = find(name); if (!u) fail('Không còn tài khoản này'); const rest = list().filter((x) => x !== u); if (rest.length && !rest.some((x) => x.admin)) fail('Phải còn ít nhất một quản trị. Muốn bỏ đăng nhập thì xoá các tài khoản người xem trước.');
    cfg.users = rest; save(); kick(u.name);
  }
  const grant = (name) => { const t = crypto.randomBytes(24).toString('hex'); sessions.set(t, { name, socks: new Set() }); return t; };
  return { who, grant, sees, may, login, logout, track, view, set, remove, find, on: () => list().length > 0 };
}
module.exports = { make, RIGHTS };
