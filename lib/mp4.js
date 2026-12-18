'use strict';
const fs = require('fs');
const u8 = (...v) => Buffer.from(v);
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; };
const u32 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const box = (t, ...c) => { const d = Buffer.concat(c); return Buffer.concat([u32(d.length + 8), Buffer.from(t, 'latin1'), d]); };
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
const FTYP = box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isomiso2mp41'));

// Ghi thẳng H.264/H.265 gốc vào MP4, không nén lại nên gần như không tốn CPU.
class Mp4Writer {
  constructor(file, config) {
    this.file = file; this.config = config; this.sizes = []; this.offsets = []; this.times = []; this.keys = [];
    this.out = fs.createWriteStream(file); this.out.on('error', (e) => { this.error = e; });
    this.pos = FTYP.length + 16; this.out.write(FTYP);
    this.out.write(Buffer.concat([u32(1), Buffer.from('mdat'), Buffer.alloc(8)]));
  }
  add(f) {
    const d = Buffer.concat(f.nals.flatMap((n) => [u32(n.length), n]));
    this.out.write(d); this.sizes.push(d.length); this.offsets.push(this.pos); this.times.push(f.ts); this.pos += d.length;
    if (f.key) this.keys.push(this.sizes.length);
  }
  async finish() {
    const moov = this.sizes.length ? this.moov() : null;
    await new Promise((ok) => { if (this.error) return ok(); this.out.once('error', ok); if (moov) this.out.write(moov); this.out.end(ok); });
    if (this.error) throw this.error;
    if (!moov) { await fs.promises.unlink(this.file); return 0; }
    const h = await fs.promises.open(this.file, 'r+'), n = Buffer.alloc(8);
    n.writeBigUInt64BE(BigInt(this.pos - FTYP.length)); await h.write(n, 0, 8, FTYP.length + 8); await h.close();
    return this.duration / 90000;
  }
  moov() {
    const c = this.config, n = this.sizes.length, stts = []; let total = 0;
    for (let i = 0; i < n; i++) {
      let d = i + 1 < n ? Math.round(this.times[i + 1] - this.times[i]) : 3600; if (d <= 0 || d > 900000) d = 3600;
      total += d; const l = stts[stts.length - 1]; if (l && l[1] === d) l[0]++; else stts.push([1, d]);
    }
    this.duration = total;
    const { vps, sps, pps } = c.ps; let cfg;
    if (c.h265) {
      const arr = [[32, vps], [33, sps], [34, pps]].map(([t, x]) => Buffer.concat([u8(0x80 | t), u16(1), u16(x.length), x]));
      cfg = box('hvcC', u8(1), c.ptl, u16(0xf000), u8(0xfc, 0xfc | c.chroma, 0xf8, 0xf8), u16(0), u8(((c.maxSub + 1) << 3) | 7, 3), ...arr);
    } else cfg = box('avcC', u8(1, sps[1], sps[2], sps[3], 0xff, 0xe1), u16(sps.length), sps, u8(1), u16(pps.length), pps);
    const entry = box(c.h265 ? 'hvc1' : 'avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(c.width), u16(c.height),
      u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24), u16(0xffff), cfg);
    const co = Buffer.alloc(8 * n); this.offsets.forEach((v, i) => co.writeBigUInt64BE(BigInt(v), i * 8));
    const stbl = box('stbl', box('stsd', u32(0, 1), entry), box('stts', u32(0, stts.length), u32(...stts.flat())),
      box('stss', u32(0, this.keys.length), u32(...this.keys)), box('stsc', u32(0, 1, 1, 1, 1)),
      box('stsz', u32(0, 0, n), u32(...this.sizes)), box('co64', u32(0, n), co));
    const minf = box('minf', box('vmhd', u32(1, 0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))), stbl);
    const mdia = box('mdia', box('mdhd', u32(0, 0, 0, 90000, total, 0x55c40000)), box('hdlr', u32(0, 0), Buffer.from('vide'), u32(0, 0, 0), u8(0)), minf);
    const ms = Math.round(total / 90);
    const tkhd = box('tkhd', u32(3, 0, 0, 1, 0, ms, 0, 0, 0, 0), MATRIX, u32(c.width * 65536, c.height * 65536));
    const mvhd = box('mvhd', u32(0, 0, 0, 1000, ms, 0x10000, 0x01000000, 0, 0), MATRIX, Buffer.alloc(24), u32(2));
    return box('moov', mvhd, box('trak', tkhd, mdia));
  }
}
module.exports = { Mp4Writer };
