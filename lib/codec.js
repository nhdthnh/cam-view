'use strict';
// Đọc thông số H.264 / H.265 từ SPS: chuỗi codec cho WebCodecs và kích thước hình cho MP4.
function unescape(nal) {
  const out = []; let z = 0;
  for (const b of nal) {
    if (z >= 2 && b === 3) { z = 0; continue; }
    out.push(b); z = b === 0 ? z + 1 : 0;
  }
  return Buffer.from(out);
}
class Bits {
  constructor(b, byte) { this.b = b; this.p = byte * 8; }
  u(n) { let v = 0; while (n--) { v = v * 2 + (((this.b[this.p >> 3] || 0) >> (7 - (this.p & 7))) & 1); this.p++; } return v; }
  ue() { let z = 0; while (z < 32 && !this.u(1)) z++; return 2 ** z - 1 + (z ? this.u(z) : 0); }
  se() { const k = this.ue(); return k & 1 ? (k + 1) / 2 : -k / 2; }
}
const hex2 = (n) => n.toString(16).padStart(2, '0');

function h264(sps) {
  const r = unescape(sps), b = new Bits(r, 4), profile = r[1];
  b.ue(); let chroma = 1;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128].includes(profile)) {
    chroma = b.ue(); if (chroma === 3) b.u(1);
    b.ue(); b.ue(); b.u(1);
    if (b.u(1)) for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) if (b.u(1)) {
      let last = 8, next = 8;
      for (let j = 0; j < (i < 6 ? 16 : 64); j++) { if (next) next = (last + b.se() + 256) % 256; last = next || last; }
    }
  }
  b.ue(); const poc = b.ue();
  if (poc === 0) b.ue();
  else if (poc === 1) { b.u(1); b.se(); b.se(); for (let n = b.ue(); n > 0; n--) b.se(); }
  b.ue(); b.u(1);
  const w = (b.ue() + 1) * 16, hm = b.ue() + 1, frameOnly = b.u(1);
  if (!frameOnly) b.u(1);
  b.u(1); let [l, rt, t, bt] = [0, 0, 0, 0];
  if (b.u(1)) { l = b.ue(); rt = b.ue(); t = b.ue(); bt = b.ue(); }
  const cx = chroma === 1 || chroma === 2 ? 2 : 1, cy = (chroma === 1 ? 2 : 1) * (2 - frameOnly);
  return { codec: 'avc1.' + hex2(r[1]) + hex2(r[2]) + hex2(r[3]), width: w - (l + rt) * cx, height: hm * 16 * (2 - frameOnly) - (t + bt) * cy };
}

function h265(sps) {
  const r = unescape(sps), maxSub = (r[2] >> 1) & 7, ptl = r.subarray(3, 15);
  const b = new Bits(r, 15);
  const flags = []; for (let i = 0; i < maxSub; i++) flags.push([b.u(1), b.u(1)]);
  if (maxSub) for (let i = maxSub; i < 8; i++) b.u(2);
  for (const [p, l] of flags) { if (p) b.p += 88; if (l) b.p += 8; }
  b.ue(); const chroma = b.ue(); if (chroma === 3) b.u(1);
  let w = b.ue(), h = b.ue();
  if (b.u(1)) {
    const cx = chroma === 1 || chroma === 2 ? 2 : 1, cy = chroma === 1 ? 2 : 1;
    w -= (b.ue() + b.ue()) * cx; h -= (b.ue() + b.ue()) * cy;
  }
  const space = ['', 'A', 'B', 'C'][ptl[0] >> 6], compat = ptl.readUInt32BE(1);
  let rev = 0; for (let i = 0; i < 32; i++) if (compat & (1 << i)) rev += 2 ** (31 - i);
  const cons = [...ptl.subarray(5, 11)]; while (cons.length && !cons[cons.length - 1]) cons.pop();
  const codec = ['hev1', space + (ptl[0] & 31), rev.toString(16), (ptl[0] & 32 ? 'H' : 'L') + ptl[11], ...cons.map((c) => c.toString(16))].join('.');
  return { codec, width: w, height: h, ptl: Buffer.from(ptl), chroma, maxSub };
}
module.exports = { h264, h265 };
