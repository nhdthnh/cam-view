'use strict';
const net = require('net');
// Lệnh cấu hình iCatch: POST /dvr/cmd, thân multipart chứa command.xml dạng <DVR Platform="..."><Lệnh .../></DVR>.

// ---------- XML tối giản: giữ nguyên mọi thẻ và thuộc tính, kể cả phần không hiểu ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const dec = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, k) => (k[0] === '#' ? String.fromCodePoint(/^#x/i.test(k) ? parseInt(k.slice(2), 16) : +k.slice(1)) : ENT[k] ?? m));
const enc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function parse(text) {
  const root = { name: '', attrs: {}, kids: [] }, stack = [root], re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m, end = 0;
  while ((m = re.exec(text))) {
    if (m.index !== end) throw new Error('Dữ liệu XML từ đầu ghi không hợp lệ'); end = re.lastIndex;
    const top = stack[stack.length - 1];
    if (m[2]) { if (top.name !== m[2]) throw new Error('Dữ liệu XML từ đầu ghi không hợp lệ'); stack.pop(); }
    else if (m[3]) {
      const n = { name: m[3], attrs: {}, kids: [] }; for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) n.attrs[a[1]] = dec(a[2] ?? a[3]);
      top.kids.push(n); if (!m[5]) stack.push(n);
    } else if (m[1] !== undefined) top.kids.push({ text: m[1] }); else if (m[6] && m[6].trim()) top.kids.push({ text: dec(m[6].trim()) });
  }
  if (stack.length > 1 || end !== text.length) throw new Error('Dữ liệu XML từ đầu ghi bị cắt cụt');
  return root;
}
const write = (n) => (n.text !== undefined ? enc(n.text) : `<${n.name}${Object.entries(n.attrs).map(([k, v]) => ` ${k}="${enc(v)}"`).join('')}${n.kids.length ? `>${n.kids.map(write).join('')}</${n.name}>` : '/>'}`);

function unchunk(b) {
  const out = []; let o = 0;
  while (o < b.length) { const e = b.indexOf('\r\n', o), n = parseInt(b.toString('latin1', o, e), 16); if (e < 0 || !n) break; out.push(b.subarray(e + 2, e + 2 + n)); o = e + 4 + n; }
  return Buffer.concat(out);
}
function post(d, xml, wait = 12000) {
  const body = Buffer.from(`------DVRBoundary\r\nContent-Disposition: form-data; name="datafile"; filename="command.xml"\r\nContent-Type: text/xml\r\n\r\n${xml}\r\n------DVRBoundary--\r\n`);
  return new Promise((ok, no) => {
    const s = net.connect({ host: d.host, port: d.httpPort }), c = []; let size = 0;
    const stop = (e) => { clearTimeout(t); s.destroy(); no(e); }, t = setTimeout(() => stop(new Error('Đầu ghi không trả lời lệnh cấu hình')), wait);
    const check = (closed) => {
      const b = Buffer.concat(c), h = b.indexOf('\r\n\r\n'); if (h < 0) return closed && stop(new Error('Đầu ghi đóng kết nối, không nhận lệnh cấu hình'));
      const head = b.toString('latin1', 0, h), code = +(/^HTTP\/\S+ (\d+)/.exec(head) || [])[1], len = +(/content-length:\s*(\d+)/i.exec(head) || [])[1]; let p = b.subarray(h + 4);
      if (!closed && !(len >= 0 && p.length >= len)) return; clearTimeout(t); s.destroy();
      if (/transfer-encoding:\s*chunked/i.test(head)) p = unchunk(p); else if (len >= 0) { if (p.length < len) return no(new Error('Đầu ghi trả dữ liệu bị cắt cụt')); p = p.subarray(0, len); }
      if (code === 401 || code === 403) return no(new Error('Tài khoản này không có quyền cấu hình đầu ghi')); if (code !== 200) return no(new Error(`Đầu ghi trả mã ${code || 'lạ'} cho lệnh cấu hình`));
      ok(p.toString('utf8').replace(/^﻿/, '').replace(/\0+$/, '').trim());
    };
    s.on('connect', () => { s.write(`POST /dvr/cmd HTTP/1.1\r\nHost: ${d.host}:${d.httpPort}\r\nAuthorization: Basic ${Buffer.from(`${d.user}:${d.pass}`).toString('base64')}\r\nContent-Type: multipart/form-data; boundary=----DVRBoundary\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`); s.write(body); });
    s.on('data', (x) => { size += x.length; if (size > 8e6) return stop(new Error('Dữ liệu cấu hình quá lớn')); c.push(x); check(false); });
    s.on('error', (e) => stop(new Error('Không gửi được lệnh cấu hình: ' + (e.code || e.message)))); s.on('close', () => check(true));
  });
}
// Đầu ghi là thiết bị yếu: mỗi lúc chỉ gửi một lệnh cho một đầu ghi. Các đầu ghi khác nhau không phải chờ nhau.
const lines = new Map();
// stop(): trả lời nhắn nếu tới lượt mà không nên gửi nữa.
function command(d, inner, stop) {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><DVR Platform="${d.platform || 'Hi3520'}">${inner}</DVR>`;
  const k = `${d.host}:${d.httpPort}`, p = (lines.get(k) || Promise.resolve()).then(() => { const t = stop && stop(); if (t) throw new Error(t); return post(d, xml); }); lines.set(k, p.catch(() => {})); return p;
}
module.exports = { parse, write, command, enc };
