'use strict';
const crypto = require('crypto'), { EventEmitter } = require('events');
// WebSocket phía máy chủ, chỉ phần phần mềm này cần.
class Ws extends EventEmitter {
  constructor(sock) {
    super(); this.sock = sock; this.buf = Buffer.alloc(0); this.open = true; sock.setNoDelay(true); sock.setTimeout(0);
    sock.on('data', (d) => this.feed(d)); for (const e of ['error', 'close', 'end']) sock.on(e, () => this.shut());
  }
  get backlog() { return this.sock.writableLength; }
  shut() { if (!this.open) return; this.open = false; this.sock.destroy(); this.emit('close'); }
  send(d) { const t = typeof d === 'string'; this.frame(t ? 1 : 2, t ? Buffer.from(d) : d); }
  frame(op, d) {
    if (!this.open) return; let h;
    if (d.length < 126) h = Buffer.from([0x80 | op, d.length]);
    else if (d.length < 65536) { h = Buffer.from([0x80 | op, 126, 0, 0]); h.writeUInt16BE(d.length, 2); }
    else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(d.length), 2); }
    this.sock.cork(); this.sock.write(h); this.sock.write(d); this.sock.uncork();
  }
  feed(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 6) {
      const b = this.buf, op = b[0] & 15; let n = b[1] & 127, o = 2;
      if (!(b[1] & 128) || n === 127) return this.shut();
      if (n === 126) { n = b.readUInt16BE(2); o = 4; }
      if (b.length < o + 4 + n) return;
      const p = Buffer.from(b.subarray(o + 4, o + 4 + n)); for (let i = 0; i < n; i++) p[i] ^= b[o + (i & 3)];
      this.buf = b.subarray(o + 4 + n);
      if (op === 8) return this.shut();
      if (op === 9) this.frame(10, p); else if (op === 1) this.emit('message', p.toString()); else if (op === 2) this.emit('binary', p);
    }
  }
}
function accept(req, sock) {
  const k = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${k}\r\n\r\n`);
  return new Ws(sock);
}
module.exports = { accept };
