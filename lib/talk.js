'use strict';
// Nói ra loa của camera. Giao diện gửi PCM 16 bit, 8000 Hz; ở đây đổi sang G.711 rồi gửi theo cách của từng hãng.
const http = require('http'), net = require('net'), { raw, answer, xml, every, text, playKind } = require('./brands'), { RtspClient } = require('./rtsp'), { sdkChan } = require('./ptz');
const fail = (t) => { throw new Error(t); }, NO = 'Camera này không hỗ trợ nói qua loa', BAD = 'Đầu ghi báo sai tên đăng nhập hoặc mật khẩu.';

// ---------- G.711 ----------
function ulaw(s) { const sign = s < 0 ? 0x80 : 0; s = Math.min(32635, Math.abs(s)) + 132; let e = 7; for (let m = 0x4000; e > 0 && !(s & m); m >>= 1) e--; return ~(sign | e << 4 | (s >> (e + 3)) & 15) & 255; }
function alaw(s) { const sign = s >= 0 ? 0x80 : 0; s = Math.min(32767, s < 0 ? -s - 1 : s); let e = 7; for (let m = 0x4000; e > 0 && !(s & m); m >>= 1) e--; return (sign | (e ? e << 4 | (s >> (e + 3)) & 15 : s >> 4)) ^ 0x55; }
const encode = (pcm, law) => { const n = pcm.length >> 1, o = Buffer.alloc(n), f = law === 'A' ? alaw : ulaw; for (let i = 0; i < n; i++) o[i] = f(pcm.readInt16LE(i * 2)); return o; };

// ---------- Dahua: gửi một yêu cầu POST dài ----------
async function dahua(d, ch, end) {
  const url = `/cgi-bin/audio.cgi?action=postAudio&httptype=singlepart&channel=${ch}`, a = await raw(d, url, { method: 'POST', headers: { 'Content-Length': 0 } }); if (!a) fail('Đầu ghi không trả lời');
  if (a.status !== 401) fail(NO); let closed = false;
  const r = http.request({ host: d.host, port: d.httpPort, path: url, method: 'POST', agent: false, headers: { 'User-Agent': 'CamView', 'Content-Type': 'Audio/G.711A', 'Content-Length': 9999999, Authorization: answer(d, a.headers['www-authenticate'], 'POST', url) } });
  const stop = () => { closed = true; r.destroy(); }, over = (t) => { if (!closed) { stop(); end(t); } };
  r.on('response', (x) => over(x.statusCode === 401 ? BAD : x.statusCode === 200 ? '' : NO)); r.on('error', () => over('Đầu ghi đóng đường nói')); r.flushHeaders();
  await new Promise((ok) => setTimeout(ok, 250)); if (closed) return null; return { law: 'A', send: (b) => { if (!closed && r.writableLength < 16000) r.write(b); }, stop };
}

// ---------- Hikvision qua cổng web ----------
async function hikWeb(d, ch, end) {
  const id = d.ids ? d.ids[ch - 1] : ch, ask = async (method, url) => { const a = await raw(d, url, { method }); if (!a || a.status !== 401) return a; const b = await raw(d, url, { method, headers: { Authorization: answer(d, a.headers['www-authenticate'], method, url) } }); if (b && b.status === 401) fail(BAD); return b; };
  const l = await ask('GET', '/ISAPI/System/TwoWayAudio/channels'); if (!l || l.status !== 200) fail(NO); const list = every(xml(l.body), 'TwoWayAudioChannel').map((c) => { const own = (n) => text(c.kids.find((k) => k.name === n)); return { id: +own('id'), type: own('audioCompressionType') }; });
  const c = d.channels === 1 ? list[0] : list.length > 1 && list.find((x) => x.id === id); if (!c) fail('Đầu ghi không cho nói tới riêng camera này'); const law = /ulaw/i.test(c.type) ? 'U' : /alaw/i.test(c.type) ? 'A' : fail(`Camera đang dùng chuẩn tiếng ${c.type}, hãy đổi sang G.711`);
  const base = `/ISAPI/System/TwoWayAudio/channels/${c.id}`, o = await ask('PUT', base + '/open'); if (!o || o.status !== 200) fail('Camera đang bận hoặc không cho mở đường nói');
  const sid = (/<sessionId>([^<]*)/.exec(o.body) || [])[1], url = base + '/audioData' + (sid ? '?sessionId=' + encodeURIComponent(sid) : ''), a = await raw(d, url, { method: 'PUT' }), auth = a && a.status === 401 ? `Authorization: ${answer(d, a.headers['www-authenticate'], 'PUT', url)}\r\n` : '';
  const s = net.connect({ host: d.host, port: d.httpPort }); let closed = false, head = ''; s.setNoDelay(true); const stop = () => { if (closed) return; closed = true; s.destroy(); ask('PUT', base + '/close').catch(() => {}); }, over = (t) => { if (!closed) { stop(); end(t); } };
  s.on('error', () => over('Đầu ghi đóng đường nói')); s.on('close', () => over('Đầu ghi đóng đường nói')); s.on('data', (x) => { head += x.toString('latin1').slice(0, 300); const m = /^HTTP\/\S+ (\d+)/.exec(head); if (m && m[1] !== '200') over(NO); });
  await new Promise((ok) => s.once('connect', ok).once('close', ok)); if (closed) return null; s.write(`PUT ${url} HTTP/1.1\r\nHost: ${d.host}\r\nUser-Agent: CamView\r\n${auth}Content-Type: application/octet-stream\r\nContent-Length: 0\r\nConnection: keep-alive\r\n\r\n`);
  return { law, send: (b) => { if (!closed && s.writableLength < 16000) s.write(b); }, stop };
}

// ---------- Hikvision qua cổng riêng ----------
async function hikSdk(d, ch, end) {
  const { b, i, n } = await sdkChan(d, ch), ip = i.firstIp && n >= i.firstIp && i.ip > 0 && n !== i.first; if (ip && !i.firstTalk) fail('Đầu ghi không cho nói tới riêng camera này'); let h = null, closed = false, opened; const up = new Promise((ok, no) => (opened = { ok, no }));
  h = b.play({ onData: (x) => opened.ok(x.toString('latin1')), onEnd: (t) => { const e = /^TYPE/.test(t) ? 'Camera đang dùng chuẩn tiếng khác, hãy đổi sang G.711' : t === 'GONE' ? 'Mất kết nối tới đầu ghi' : 'Đầu ghi không mở được đường nói tới camera này'; opened.no(new Error(e)); if (!closed) { closed = true; end(e); } } }, 'talk', ip ? i.firstTalk + n - i.firstIp : Math.max(1, n - i.first + 1));
  const stop = () => { closed = true; b.stop(h); }, t = setTimeout(() => opened.no(new Error('Đầu ghi trả lời quá chậm')), 10000);
  try { const law = (await up).trim(); return { law, send: (x) => { if (!closed) b.write('say', h, x.toString('base64')); }, stop }; } catch (e) { closed = true; b.stop(h); throw e; } finally { clearTimeout(t); }
}

// ---------- chuẩn ONVIF: đường tiếng ngược trong RTSP ----------
const REQ = { Require: 'www.onvif.org/ver20/backchannel' };
class Back extends RtspClient {
  parseSdp(sdp) {
    let m = null; const all = []; for (const l of sdp.split(/\r?\n/)) { if (l.startsWith('m=')) { const p = l.slice(2).split(' '); m = { kind: p[0], pts: p.slice(3).map(Number), map: {}, control: '', dir: '' }; all.push(m); } else if (m) { const r = /^a=rtpmap:(\d+) (\S+)/.exec(l); if (r) m.map[r[1]] = r[2]; else if (l.startsWith('a=control:')) m.control = l.slice(10).trim(); else if (/^a=(sendonly|recvonly|sendrecv)/.test(l)) m.dir = l.slice(2).trim(); } }
    for (const a of all.filter((x) => x.kind === 'audio' && x.dir === 'sendonly')) for (const pt of a.pts) { const n = (a.map[pt] || { 0: 'PCMU/8000', 8: 'PCMA/8000' }[pt] || '').toUpperCase(), law = /^PCMU\/8000/.test(n) ? 'U' : /^PCMA\/8000/.test(n) ? 'A' : ''; if (law) return { video: { control: a.control, pt, law } }; }
    return {};
  }
  rtp() {}
  async open() {
    await this.connect(); if (this.preBasic) this.auth = { type: 'basic' }; const r = await this.request('DESCRIBE', this.url, { Accept: 'application/sdp', ...REQ }); if (r.status !== 200) fail(r.status === 401 ? BAD : NO); this.base = r.headers['content-base'] || this.url;
    const t = this.parseSdp(r.body).video; if (!t) fail(NO); this.out = t; const s = await this.request('SETUP', this.trackUrl(t.control), { Transport: 'RTP/AVP/TCP;unicast;interleaved=0-1', ...REQ }); if (s.status !== 200) fail('Camera đang bận hoặc không cho mở đường nói');
    this.session = String(s.headers.session || '').split(';')[0].trim(); this.chan = +((/interleaved=(\d+)/i.exec(s.headers.transport || '') || [])[1] || 0); const p = await this.request('PLAY', this.base, { Range: 'npt=0.000-', ...REQ }); if (p.status !== 200) fail('Camera không cho mở đường nói');
    this.sock.setTimeout(0); this.ka = setInterval(() => { if (!this.done) this.sock.write(this.build('GET_PARAMETER', this.base, {})); }, 20000); this.seq = 0; this.stamp = 0;
  }
  say(b) { if (this.done || this.sock.writableLength > 16000) return; const h = Buffer.alloc(16); h[0] = 0x24; h[1] = this.chan; h.writeUInt16BE(12 + b.length, 2); h[4] = 0x80; h[5] = this.out.pt | (this.seq ? 0 : 0x80); h.writeUInt16BE(this.seq & 0xffff, 6); h.writeUInt32BE(this.stamp >>> 0, 8); h.writeUInt32BE(0x43564d31, 12); this.seq++; this.stamp += b.length; this.sock.write(Buffer.concat([h, b])); }
}
async function back(d, src, end) {
  const c = new Back({ host: d.host, user: d.user, pass: d.pass, preBasic: d.preBasic, ...src }); let closed = false; c.on('end', () => { if (!closed && c.out) end('Camera đóng đường nói'); closed = true; });
  try { await c.open(); } catch (e) { closed = true; c.stop(); throw e; } return { law: c.out.law, send: (b) => c.say(b), stop: () => { closed = true; c.stop(); } };
}

const kind = (d) => (String(d.template).startsWith('icatch:') ? '' : d.brand === 'dahua' ? 'dahua' : d.brand === 'hik' ? 'hik' : d.brand === 'hiksdk' || (!d.brand && playKind(d) === 'hik') ? 'sdk' : 'back');
const can = (d) => !!kind(d);
// end(lý do) được gọi khi đầu ghi tự đóng. Trả { law, send(pcm), stop() }.
async function open(d, ch, src, end) {
  const k = kind(d); if (!k) fail(NO); const t = k === 'dahua' ? await dahua(d, ch, end) : k === 'hik' ? await hikWeb(d, ch, end) : k === 'sdk' ? await hikSdk(d, ch, end) : await back(d, src, end); if (!t) return null;
  // Đầu ghi nhận từng khung 20 ms (160 mẫu).
  let rest = Buffer.alloc(0); return { stop: t.stop, send: (pcm) => { rest = Buffer.concat([rest, encode(pcm, t.law)]); while (rest.length >= 160) { t.send(Buffer.from(rest.subarray(0, 160))); rest = rest.subarray(160); } } };
}
module.exports = { can, open, encode };
