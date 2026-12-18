'use strict';
// Tự cập nhật từ GitHub Releases của kho nhdthnh/cam-view.
// Chỉ tải tệp CamView-Setup.exe của bản phát hành mới nhất, đối chiếu SHA-256 mà GitHub ghi cho tệp đó, khớp mới chạy.
const https = require('https'), http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const VERSION = require('./version'), REPO = 'nhdthnh/cam-view', ASSET = 'CamView-Setup.exe';
const API = process.env.CAMVIEW_UPDATE_API || `https://api.github.com/repos/${REPO}/releases/latest`, TEST = !!process.env.CAMVIEW_UPDATE_API;
const parts = (v) => String(v).replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0), newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
// Chỉ đi tới máy chủ của GitHub (khi chạy thử thì thêm máy này).
const allowed = (u) => (u.protocol === 'https:' && /(^|\.)github\.com$|\.githubusercontent\.com$/.test(u.hostname)) || (TEST && u.hostname === '127.0.0.1');
function get(url, o = {}, hops = 0) {
  return new Promise((ok, no) => {
    const u = new URL(url); if (!allowed(u)) return no(new Error('Địa chỉ tải không thuộc GitHub')); if (hops > 5) return no(new Error('Chuyển hướng quá nhiều lần'));
    const q = (u.protocol === 'https:' ? https : http).get(u, { headers: { 'User-Agent': 'CamView-updater', Accept: o.json ? 'application/vnd.github+json' : 'application/octet-stream' }, timeout: 20000 }, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.resume(); return get(new URL(r.headers.location, u).href, o, hops + 1).then(ok, no); }
      if (r.statusCode !== 200) { r.resume(); return no(new Error(r.statusCode === 404 ? 'Chưa có bản phát hành nào' : r.statusCode === 403 ? 'GitHub tạm chặn vì hỏi quá nhiều, thử lại sau' : 'GitHub trả lời mã ' + r.statusCode)); }
      const size = +r.headers['content-length'] || o.size || 0, c = []; let n = 0;
      r.on('data', (d) => { n += d.length; if (n > (o.max || 2e6)) { q.destroy(); return no(new Error('Tệp lớn bất thường')); } if (o.out) o.out.write(d); else c.push(d); if (o.pct && size) o.pct(Math.min(99, Math.floor((n * 100) / size))); });
      r.on('end', () => (o.out ? o.out.end(() => ok(n)) : ok(Buffer.concat(c)))); r.on('error', no);
    });
    q.on('timeout', () => q.destroy(new Error('GitHub trả lời quá chậm'))); q.on('error', (e) => no(e.message ? e : new Error('Không vào được GitHub')));
  });
}
const S = { now: VERSION, next: '', notes: '', phase: 'idle', pct: 0, error: '', checked: 0 }; let rel = null, tell = () => {};
const view = () => ({ ...S });
async function check() {
  if (S.phase === 'download' || S.phase === 'install') return view();
  try {
    const r = JSON.parse((await get(API, { json: true })).toString()), v = String(r.tag_name || '').replace(/^v/i, ''), a = (r.assets || []).find((x) => x.name === ASSET);
    const sha = (/^sha256:([0-9a-f]{64})$/i.exec(a && a.digest || '') || /SHA256:\s*([0-9a-f]{64})/i.exec(r.body || '') || [])[1];
    S.checked = Date.now(); S.error = '';
    if (!r.draft && !r.prerelease && a && sha && /^\d+\.\d+\.\d+$/.test(v) && newer(v, VERSION)) { rel = { v, url: a.browser_download_url, size: a.size, sha: sha.toLowerCase() }; S.next = v; S.notes = String(r.body || '').replace(/SHA256:.*$/gim, '').trim().slice(0, 600); }
    else { rel = null; S.next = ''; S.notes = ''; }
  } catch (e) { S.error = e.message; }
  tell(); return view();
}
// Tải, đối chiếu, chạy bộ cài ở chế độ cập nhật. Bộ cài chờ CamView thoát, thay tệp rồi mở lại CamView.
async function install(dir, quit) {
  if (!rel) throw new Error('Không có bản mới để cài'); if (S.phase === 'download' || S.phase === 'install') throw new Error('Đang cập nhật');
  const r = rel, f = path.join(dir, `CamView-Setup-${r.v}.exe`); fs.mkdirSync(dir, { recursive: true }); for (const x of fs.readdirSync(dir)) try { fs.rmSync(path.join(dir, x)); } catch {}
  Object.assign(S, { phase: 'download', pct: 0, error: '' }); tell();
  try {
    await get(r.url, { out: fs.createWriteStream(f), size: r.size, max: 300e6, pct: (p) => { if (p !== S.pct) { S.pct = p; tell(); } } });
    const b = fs.readFileSync(f), h = crypto.createHash('sha256').update(b).digest('hex'); if ((r.size && b.length !== r.size) || h !== r.sha) throw new Error('Tệp tải về không khớp mã kiểm tra, đã bỏ');
  } catch (e) { try { fs.rmSync(f); } catch {} Object.assign(S, { phase: 'idle', pct: 0, error: e.message }); tell(); throw e; }
  Object.assign(S, { phase: 'install', pct: 100 }); tell();
  spawn(f, ['/S', '/UPDATE', '/RUN'], { detached: true, stdio: 'ignore', windowsHide: true, cwd: dir }).unref(); setTimeout(quit, 800);
}
module.exports = { VERSION, check, install, view, newer, onChange: (f) => { tell = f; } };
