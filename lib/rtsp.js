'use strict';
const net = require('net'), crypto = require('crypto'), { EventEmitter } = require('events');
const codec = require('./codec');
const START = Buffer.from([0, 0, 0, 1]);
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

// RTSP qua TCP. Phát 'config', 'video' {key,ts,nals}, 'audio' {law,data}, 'end' (Error).
class RtspClient extends EventEmitter {
  constructor(o) {
    super(); Object.assign(this, o);
    this.url = `rtsp://${o.host}:${o.port}${o.path}`;
    this.buf = Buffer.alloc(0); this.cseq = 0; this.pending = new Map(); this.auth = null; this.done = false;
    this.ps = {}; this.au = []; this.auKey = false; this.auVcl = false; this.fu = null; this.lastRtp = null; this.ts = 0;
  }
  connect() {
    return new Promise((ok, no) => {
      const s = (this.sock = net.connect({ host: this.host, port: this.port }));
      s.setNoDelay(true); s.setTimeout(10000, () => this.end(new Error('Đầu ghi không trả lời (quá thời gian)')));
      s.once('connect', ok);
      s.on('data', (d) => { try { this.feed(d); } catch (e) { this.end(e); } });
      s.on('error', (x) => { const e = new Error({ ECONNREFUSED: 'Đầu ghi từ chối kết nối RTSP', ECONNRESET: 'Đầu ghi ngắt kết nối', EHOSTUNREACH: 'Không tìm thấy đầu ghi trong mạng', ETIMEDOUT: 'Đầu ghi không phản hồi' }[x.code] || x.message); no(e); this.end(e); });
      s.on('close', () => { const e = new Error('Đầu ghi đóng kết nối'); no(e); this.end(e); });
    });
  }
  end(err) {
    if (this.done) return; this.done = true;
    clearInterval(this.ka);
    for (const p of this.pending.values()) { clearTimeout(p.t); p.no(err); }
    this.pending.clear(); if (this.sock) this.sock.destroy(); this.emit('end', err);
  }
  stop() {
    if (!this.done && this.session) { try { this.sock.write(this.build('TEARDOWN', this.base || this.url, {})); } catch {} }
    this.end(new Error('stopped'));
  }
  authHeader(method, uri) {
    const a = this.auth; if (!a) return null;
    if (a.type === 'basic') return 'Basic ' + Buffer.from(`${this.user}:${this.pass}`).toString('base64');
    const h1 = md5(`${this.user}:${a.realm}:${this.pass}`), h2 = md5(`${method}:${uri}`);
    let h = `Digest username="${this.user}", realm="${a.realm}", nonce="${a.nonce}", uri="${uri}"`;
    if (a.qop) {
      const nc = (a.nc = (a.nc || 0) + 1).toString(16).padStart(8, '0'), cn = crypto.randomBytes(8).toString('hex');
      h += `, response="${md5(`${h1}:${a.nonce}:${nc}:${cn}:auth:${h2}`)}", qop=auth, nc=${nc}, cnonce="${cn}"`;
    } else h += `, response="${md5(`${h1}:${a.nonce}:${h2}`)}"`;
    return h + (a.opaque ? `, opaque="${a.opaque}"` : '');
  }
  build(method, uri, headers) {
    const h = { CSeq: ++this.cseq, 'User-Agent': 'CamView', ...headers };
    const a = this.authHeader(method, uri); if (a) h.Authorization = a;
    if (this.session) h.Session = this.session;
    return `${method} ${uri} RTSP/1.0\r\n` + Object.entries(h).map(([k, v]) => `${k}: ${v}\r\n`).join('') + '\r\n';
  }
  send(method, uri, headers = {}, wait = 6000) {
    return new Promise((ok, no) => {
      if (this.done) return no(new Error('Kết nối đã đóng'));
      const msg = this.build(method, uri, headers), id = this.cseq;
      const t = setTimeout(() => { this.pending.delete(id); no(new Error('Đầu ghi không trả lời lệnh ' + method)); }, wait);
      this.pending.set(id, { ok, no, t }); this.sock.write(msg);
    });
  }
  async request(method, uri, headers, wait) {
    let r = await this.send(method, uri, headers, wait);
    if (r.status === 401 && !this.triedAuth) {
      this.triedAuth = true;
      const list = [].concat(r.headers['www-authenticate'] || []), d = list.find((x) => /^digest/i.test(x));
      if (d) {
        const g = (k) => (new RegExp(`\\b${k}="?([^",]*)"?`, 'i').exec(d) || [])[1];
        this.auth = { type: 'digest', realm: g('realm') || '', nonce: g('nonce') || '', opaque: g('opaque'), qop: /qop=/i.test(d) };
      } else this.auth = { type: 'basic' };
      r = await this.send(method, uri, headers, wait);
    }
    return r;
  }
  async describe(wait) {
    if (this.preBasic) this.auth = { type: 'basic' };
    const r = await this.request('DESCRIBE', this.url, { Accept: 'application/sdp' }, wait);
    if (r.status !== 200) { const e = new Error(`RTSP ${r.status} ${r.reason}`); e.status = r.status; throw e; }
    this.base = r.headers['content-base'] || r.headers['content-location'] || this.url;
    this.tracks = this.parseSdp(r.body);
    if (!this.tracks.video) throw new Error('Luồng không có hình');
    return r.body;
  }
  parseSdp(sdp) {
    const media = []; let m = null;
    for (const line of sdp.split(/\r?\n/)) {
      if (line.startsWith('m=')) { const p = line.slice(2).split(' '); m = { kind: p[0], pt: +p[3], fmtp: '', map: '', control: '' }; media.push(m); }
      else if (m && line.startsWith('a=control:')) m.control = line.slice(10).trim();
      else if (m && line.startsWith('a=rtpmap:')) m.map = line.split(' ')[1] || '';
      else if (m && line.startsWith('a=fmtp:')) m.fmtp = line;
    }
    const video = media.find((x) => x.kind === 'video');
    if (video) {
      const n = video.map.toUpperCase();
      video.h265 = n.startsWith('H265') || n.startsWith('HEVC');
      if (!video.h265 && n && !n.startsWith('H264')) throw new Error('Chưa hỗ trợ chuẩn hình ' + video.map);
      const sets = (/sprop-parameter-sets=([^;\s]+)/i.exec(video.fmtp) || [])[1];
      const list = sets ? sets.split(',') : ['vps', 'sps', 'pps'].map((k) => (new RegExp(`sprop-${k}=([^;\\s]+)`, 'i').exec(video.fmtp) || [])[1]);
      video.sets = list.filter(Boolean).map((x) => Buffer.from(x, 'base64')).filter((x) => x.length > 2);
    }
    const audio = media.find((x) => x.kind === 'audio' && (/^PCM[AU]\/8000/i.test(x.map) || x.pt === 0 || x.pt === 8));
    if (audio) audio.law = /^PCMA/i.test(audio.map) || audio.pt === 8 ? 'A' : 'U';
    if (audio) return { video, audio };
    const aac = media.find((x) => x.kind === 'audio' && /^MPEG4-GENERIC\//i.test(x.map) && /mode=AAC-hbr/i.test(x.fmtp)), conf = aac && (/config=([0-9a-f]+)/i.exec(aac.fmtp) || [])[1];
    if (conf) { const [, rate, chans] = aac.map.split('/'); aac.aac = { rate: +rate, channels: +chans || 1, config: conf, type: parseInt(conf.slice(0, 2), 16) >> 3 }; return { video, audio: aac }; }
    return { video, audio: undefined };
  }
  trackUrl(c) {
    if (!c || c === '*') return this.base;
    if (/^rtsp:/i.test(c)) return c;
    return this.base.replace(/\/$/, '') + '/' + c.replace(/^\//, '');
  }
  async play() {
    const { video, audio } = this.tracks;
    const r = await this.request('SETUP', this.trackUrl(video.control), { Transport: 'RTP/AVP/TCP;unicast;interleaved=0-1' });
    if (r.status !== 200) throw new Error(`Đầu ghi từ chối mở luồng (${r.status} ${r.reason})`);
    const [sid, ...rest] = String(r.headers.session || '').split(';'); this.session = sid.trim();
    const ch = (x, d) => +((/interleaved=(\d+)/i.exec(x.headers.transport || '') || [])[1] ?? d);
    this.vch = ch(r, 0); this.ach = -1;
    if (audio) {
      const a = await this.request('SETUP', this.trackUrl(audio.control), { Transport: 'RTP/AVP/TCP;unicast;interleaved=2-3' }).catch(() => null);
      if (a && a.status === 200) this.ach = ch(a, 2);
    }
    for (const n of video.sets) this.nal(n);
    const p = await this.request('PLAY', this.base, { Range: 'npt=0.000-' });
    if (p.status !== 200) throw new Error(`Đầu ghi từ chối phát (${p.status} ${p.reason})`);
    const tmo = +(/timeout=(\d+)/.exec(rest.join(';')) || [0, 60])[1] || 60;
    this.ka = setInterval(() => { if (!this.done) this.sock.write(this.build('GET_PARAMETER', this.base, {})); }, Math.max(5, Math.min(25, tmo / 2)) * 1000);
  }
  feed(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    let o = 0; const b = this.buf;
    while (o < b.length && !this.done) {
      if (b[o] === 0x24) {
        if (b.length - o < 4) break;
        const len = b.readUInt16BE(o + 2); if (b.length - o < 4 + len) break;
        this.rtp(b[o + 1], b.subarray(o + 4, o + 4 + len)); o += 4 + len;
      } else if (b[o] === 0x52) { // 'R' của "RTSP/1.0"
        const e = b.indexOf('\r\n\r\n', o);
        if (e < 0) { if (b.length - o > 65536) throw new Error('Dữ liệu RTSP hỏng'); break; }
        const lines = b.toString('latin1', o, e).split('\r\n'), headers = {};
        for (const l of lines.slice(1)) {
          const i = l.indexOf(':'); if (i < 0) continue;
          const k = l.slice(0, i).trim().toLowerCase(), v = l.slice(i + 1).trim();
          headers[k] = headers[k] === undefined ? v : [].concat(headers[k], v);
        }
        const len = parseInt(headers['content-length'], 10) || 0; if (b.length < e + 4 + len) break;
        const m = /^RTSP\/1\.\d (\d+) ?(.*)/.exec(lines[0]);
        if (m) {
          // Đầu ghi không trả CSeq thì lấy lệnh đang chờ lâu nhất.
          const id = headers.cseq === undefined ? this.pending.keys().next().value : +headers.cseq, p = this.pending.get(id);
          if (p) { clearTimeout(p.t); this.pending.delete(id); p.ok({ status: +m[1], reason: m[2], headers, body: b.toString('utf8', e + 4, e + 4 + len) }); }
        }
        o = e + 4 + len;
      } else o++;
    }
    this.buf = o >= b.length ? Buffer.alloc(0) : b.subarray(o);
  }
  rtp(ch, p) {
    if (p.length < 12 || (ch !== this.vch && ch !== this.ach)) return;
    let o = 12 + (p[0] & 15) * 4, end = p.length;
    if (p[0] & 16) { if (o + 4 > end) return; o += 4 + p.readUInt16BE(o + 2) * 4; }
    if (p[0] & 32) end -= p[end - 1];
    if (o >= end) return;
    const ts = p.readUInt32BE(4), data = p.subarray(o, end);
    if (ch === this.ach && this.tracks.audio.aac) { if ((p[1] & 127) === this.tracks.audio.pt) this.aacPacket(data, !!(p[1] & 128)); return; }
    if (ch === this.ach) { if ((p[1] & 127) === this.tracks.audio.pt) this.emit('audio', { law: this.tracks.audio.law, data }); return; }
    if ((p[1] & 127) !== this.tracks.video.pt) return;
    if (this.lastRtp !== null && ts !== this.lastRtp) {
      if (this.auVcl) this.flush();
      this.ts += (ts - this.lastRtp) | 0;
    }
    this.lastRtp = ts;
    if (this.tracks.video.h265) this.de265(data); else this.de264(data);
    if (p[1] & 128 && this.auVcl) this.flush();
  }
  aacPacket(d, last) { // RFC 3640, mỗi khung có đầu 16 bit (13 bit độ dài)
    if (d.length < 4) return; const n = d.readUInt16BE(0) >> 4; let o = 2 + n * 2; if (o > d.length) return;
    for (let i = 0; i < n; i++) { const len = d.readUInt16BE(2 + i * 2) >> 3; if (o + len > d.length) { if (n === 1) { this.aacPart = this.aacPart && this.aacPart.len === len ? this.aacPart : { len, list: [] }; this.aacPart.list.push(Buffer.from(d.subarray(o))); if (last) { const b = Buffer.concat(this.aacPart.list); this.aacPart = null; if (b.length === len) this.emit('audio', { law: 'M', data: b }); } } return; } this.emit('audio', { law: 'M', data: d.subarray(o, o + len) }); o += len; }
  }
  multi(d, o) { while (o + 2 < d.length) { const n = d.readUInt16BE(o); o += 2; if (!n || o + n > d.length) return; this.nal(d.subarray(o, o + n)); o += n; } }
  frag(first, last, head, d) {
    if (first) this.fu = [head, d]; else if (this.fu) this.fu.push(d);
    if (last && this.fu) { const n = Buffer.concat(this.fu); this.fu = null; this.nal(n); }
  }
  de264(d) {
    const t = d[0] & 31;
    if (t === 24) this.multi(d, 1);
    else if (t === 28) this.frag(d[1] & 128, d[1] & 64, Buffer.from([(d[0] & 0xe0) | (d[1] & 31)]), d.subarray(2));
    else if (t > 0 && t < 24) this.nal(d);
  }
  de265(d) {
    const t = (d[0] >> 1) & 63;
    if (t === 48) this.multi(d, 2);
    else if (t === 49) this.frag(d[2] & 128, d[2] & 64, Buffer.from([(d[0] & 0x81) | ((d[2] & 63) << 1), d[1]]), d.subarray(3));
    else this.nal(d);
  }
  nal(n) {
    if (n.length < 2) return;
    const h5 = this.tracks.video.h265, t = h5 ? (n[0] >> 1) & 63 : n[0] & 31;
    const name = h5 ? { 32: 'vps', 33: 'sps', 34: 'pps' }[t] : { 7: 'sps', 8: 'pps' }[t];
    if (name) {
      if (!this.ps[name] || !this.ps[name].equals(n)) { this.ps[name] = Buffer.from(n); this.psDirty = true; }
      return;
    }
    if (h5 ? t > 31 : t < 1 || t > 5) return; // bỏ AUD, SEI
    this.auVcl = true; if (h5 ? t >= 16 && t <= 21 : t === 5) this.auKey = true;
    this.au.push(Buffer.from(n));
  }
  flush() {
    const nals = this.au, key = this.auKey; this.au = []; this.auKey = this.auVcl = false;
    const h5 = this.tracks.video.h265, ps = this.ps;
    if (!ps.sps || !ps.pps || (h5 && !ps.vps)) return;
    if (this.psDirty && key) {
      this.psDirty = false;
      const info = h5 ? codec.h265(ps.sps) : codec.h264(ps.sps);
      this.config = { ...info, h265: h5, ps: { ...ps }, audio: this.ach >= 0, aac: (this.ach >= 0 && this.tracks.audio && this.tracks.audio.aac) || undefined }; this.emit('config', this.config);
    }
    if (this.config) this.emit('video', { key, ts: this.ts, nals });
  }
}
function annexB(config, f) {
  const list = f.key ? [config.ps.vps, config.ps.sps, config.ps.pps].filter(Boolean).concat(f.nals) : f.nals;
  return Buffer.concat(list.flatMap((n) => [START, n]));
}
module.exports = { RtspClient, annexB };
