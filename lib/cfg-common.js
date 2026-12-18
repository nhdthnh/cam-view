'use strict';
// Phần dùng chung khi cấu hình Dahua và Hikvision.
const WAIT = +process.env.CAMVIEW_WAIT || 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CODEC = { 1: 'MJPEG', 2: 'H.264', 3: 'H.265', 4: 'H.264B', 5: 'H.264H' }, RATE = { 0: 'CBR', 2: 'VBR' };
const codeOf = (m, v) => { const k = Object.keys(m).find((x) => m[x].toLowerCase() === String(v).trim().toLowerCase()); return k === undefined ? null : +k; };
const KBPS = [64, 128, 192, 256, 384, 512, 640, 768, 1024, 1280, 1536, 1792, 2048, 2560, 3072, 4096, 5120, 6144, 8192, 10240, 12288, 16384], uniq = (a) => [...new Set(a)], byNum = (a, b) => a - b;
const fail = (m, x) => { throw Object.assign(new Error(m), x); }, pad = (n) => String(n).padStart(2, '0');
const stamp = (t) => { const x = new Date(t * 1000); return [`${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`, `${pad(x.getHours())}:${pad(x.getMinutes())}:${pad(x.getSeconds())}`]; };
const idOf = (d, ch) => (d.ids ? d.ids[ch - 1] : ch);
function sure(r) { if (!r) fail('Đầu ghi không trả lời'); if (r.denied) fail('Đầu ghi từ chối tài khoản này (sai mật khẩu hoặc không đủ quyền).', { denied: true }); if (r.status === 403) fail('Tài khoản này không có quyền xem hoặc đổi mục này.'); return r; }
async function confirmed(look) {
  let bad = []; for (let i = 0; i < 4; i++) { await sleep(WAIT * (i ? 0.75 : 0.25)); try { bad = await look(); } catch (e) { if (e.denied) throw e; bad = [e.message]; } if (!bad.length) return; }
  fail('Đã gửi nhưng đọc lại chưa thấy đổi: ' + uniq(bad).join(', '));
}
async function eachCam(chs, fn) { const results = []; for (const ch of chs) try { await fn(ch); results.push({ ch, ok: true }); } catch (e) { if (e.denied) throw e; results.push({ ch, error: e.message }); } return { results }; }
const LISTS = { res: 'resList', fps: 'fpsList', q: 'qList', enc: 'encList', rc: 'rcList' }, LABEL = { res: 'độ phân giải', fps: 'khung hình/giây', q: 'bitrate', enc: 'chuẩn nén', rc: 'kiểu bitrate' };
function pickStream(want, cur, part) { // chỉ giữ những giá trị thật sự đổi
  const out = {}; if (!want) return out; if (!cur) fail('Camera không báo ' + part);
  for (const k of Object.keys(LISTS)) if (want[k] !== undefined) { const v = k === 'res' ? String(want[k]).toUpperCase() : Number(want[k]); if (!cur[LISTS[k]].includes(v)) fail(`Camera không hỗ trợ ${LABEL[k]} đã chọn cho ${part}`); if (v !== cur[k]) out[k] = v; }
  return out;
}
const unlike = (now, w) => Object.keys(w).filter((k) => !now || (k === 'q' ? Math.abs(now.q - w.q) > w.q * 0.02 : now[k] !== w[k])).map((k) => LABEL[k]);
module.exports = { WAIT, sleep, CODEC, RATE, codeOf, KBPS, uniq, byNum, fail, stamp, idOf, sure, confirmed, eachCam, pickStream, unlike };
