'use strict';
const http = require('http'), { RtspClient } = require('./rtsp'), { probe } = require('./icatch'), { identify, viaSdk } = require('./brands'), net = require('net');
// {ch}=1.. {ch0}=0.. {ch2}=01.. {s}=0 chính/1 phụ {s1}=1/2 {ms}=main/sub {u}{p}=tài khoản
const TEMPLATES = [
  ['Raysharp', '/ch{ch2}/{s}'],
  ['Raysharp mới', '/rtsp/streaming?channel={ch2}&subtype={s}'],
  ['Vantech / XM', '/user={u}_password={p}_channel={ch}_stream={s}.sdp?real_stream'],
  ['XMeye', '/user={u}&password={p}&channel={ch}&stream={s}.sdp?real_stream'],
  ['TVT', '/?chID={ch}&streamType={ms}&linkType=tcp'],
  ['TVT cũ', '/chID={ch}&streamType={ms}'],
  ['Juan', '/ch{ch0}_{s}.264'],
  ['Dahua', '/cam/realmonitor?channel={ch}&subtype={s}'],
  ['Hikvision', '/Streaming/Channels/{ch}0{s1}'],
  ['Hikvision cũ', '/h264/ch{ch}/{ms}/av_stream'],
  ['Uniview', '/unicast/c{ch}/s{s}/live'],
  ['Sunell', '/{ch}/{s1}'],
  ['Reolink', '/h264Preview_{ch2}_{ms}'],
  ['TP-Link Tapo / VIGI', '/stream{s1}'],
  ['Hanwha / Samsung', '/profile{s2}/media.smp'],
  ['Axis', '/axis-media/media.amp?camera={ch}'],
  ['Panasonic', '/MediaInput/h264/stream_{s1}'],
  ['Khác 1', '/live/ch{ch2}_{s}'],
  ['Khác 2', '/ch{ch}/stream{s1}'],
  ['Khác 3', '/live{ch}.sdp'],
  ['Khác 4', '/ch{ch}'],
];
function fill(t, ch, s, user, pass) {
  const v = { ch, ch0: ch - 1, ch2: String(ch).padStart(2, '0'), s, s1: s + 1, s2: s + 2, ms: s ? 'sub' : 'main', u: encodeURIComponent(user), p: encodeURIComponent(pass) };
  return t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function web(d, path) {
  return new Promise((ok) => {
    const req = http.get({ host: d.host, port: d.httpPort, path, timeout: 6000, agent: false, auth: `${d.user}:${d.pass}` }, (r) => {
      const c = []; let n = 0;
      r.on('data', (x) => { n += x.length; if (n < 400000) c.push(x); });
      r.on('end', () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(c).toString('latin1') })); r.on('error', () => ok(null));
    });
    req.on('timeout', () => req.destroy()); req.on('error', () => ok(null));
  });
}
// Kiểm tra mật khẩu trước tiên, để không gửi mật khẩu sai nhiều lần làm đầu ghi khoá tài khoản.
async function checkLogin(d) {
  const r = await web(d, '/');
  if (r && r.status === 401 && /^basic/i.test(String(r.headers['www-authenticate']))) throw new Error('Đầu ghi báo sai tên đăng nhập hoặc mật khẩu.');
  return r;
}
async function tryPath(d, path, preBasic, wait) {
  const c = new RtspClient({ host: d.host, port: d.rtspPort, user: d.user, pass: d.pass, path, preBasic }); c.on('end', () => {});
  try { await c.connect(); return { ok: true, sdp: await c.describe(wait) }; } catch (e) { return { ok: false, status: e.status, error: e.message }; } finally { c.stop(); }
}

// Trả về { template, name, preBasic }. report nhận phần chẩn đoán (nơi gọi xoá mật khẩu trước khi lưu).
async function detect(d, custom, r, log, report, cancelled) {
  if (r) {
    report('web /', `HTTP ${r.status}\n${JSON.stringify(r.headers)}\n\n${r.body}`);
    log(r.status === 200 ? 'Đăng nhập web thành công' : `Cổng web trả mã ${r.status}`);
    const links = [...new Set([...r.body.matchAll(/(?:src|href|url)\s*=\s*["']?([^"'\s>]+\.(?:js|html?|xml))/gi)].map((m) => m[1]))].filter((x) => !/^(https?:)?\/\//i.test(x)).slice(0, 10);
    for (const l of links) { const x = await web(d, '/' + l.replace(/^[./]+/, '')); if (x) report('web ' + l, `HTTP ${x.status}\n${x.body}`); }
    if (/iWatchDVR|net_jpeg\.cgi|VANTECH_V1/i.test(r.body) && !custom) {
      log('Đầu ghi dòng iCatch (Vantech V1), lấy hình qua cổng web');
      const m = await web(d, '/m.html'), channels = m ? new Set([...m.body.matchAll(/<option value\s*=\s*"?(\d+)"?>CH/gi)].map((x) => x[1])).size : 0;
      for (const l of ['/dvr/brief.xml', '/manifest.xml']) { const x = await web(d, l); if (x) report('web ' + l, `HTTP ${x.status}\n${x.body}`); }
      const complete = await probe(d, channels || d.channels, log, report);
      return { template: 'icatch:' + complete, name: 'iCatch', preBasic: true, ...(channels ? { channels } : {}) };
    }
    if (!custom) { const b = await identify(d, log, cancelled); if (b) { report('thiết bị', `${b.name} ${b.model || ''}, ${b.channels || '?'} kênh, RTSP ${b.rtspPort || d.rtspPort}`); return b; } }
  } else {
    if (!custom) try { const b = await viaSdk(d, log); if (b) { report('cổng riêng Hikvision', `${b.model}, kênh ${b.ids}`); return b; } } catch (e) { report('cổng riêng Hikvision', `${e.message} (mã ${e.code || 0})`); if (e.denied || e.noSdk || d.httpPort === 8000) throw e; log(e.message); }
    log('Cổng web không trả lời, chuyển sang dò RTSP');
  }
  if (!(await new Promise((ok) => { const s = net.connect({ host: d.host, port: d.rtspPort }), end = (v) => { s.destroy(); ok(v); }; s.setTimeout(6000, () => end(false)); s.on('connect', () => end(true)); s.on('error', () => end(false)); }))) throw new Error(`Không vào được cổng RTSP ${d.rtspPort} của đầu ghi${r ? '' : `, và cổng ${d.httpPort} cũng không phải cổng web`}. Nếu xem từ xa, hãy kiểm tra phần mở cổng trên modem.`);

  const list = custom ? [['Tự nhập', custom]] : TEMPLATES; let denied = 0, silent = false;
  for (const [name, t] of list) {
    if (cancelled()) throw new Error('Đã huỷ');
    log(`Thử đường dẫn ${name}`);
    const path = fill(t, 1, 1, d.user, d.pass); let x;
    // Có đầu ghi im lặng thay vì trả 401 khi thiếu tài khoản: khi đó gửi kèm tài khoản ngay từ đầu.
    if (!silent) {
      x = await tryPath(d, path, false, 5000); report(`rtsp ${t}`, x.sdp || x.error);
      if (x.ok) return { template: t, name, preBasic: false };
      if (!x.status) { silent = true; await sleep(700); }
    }
    if (silent) { x = await tryPath(d, path, true, 5000); report(`rtsp+basic ${t}`, x.sdp || x.error); if (x.ok) return { template: t, name, preBasic: true }; }
    if (x.status === 401) { if (++denied >= 3) throw new Error('Đầu ghi từ chối tài khoản này trên cổng RTSP.'); } else denied = 0;
    await sleep(700);
  }
  throw new Error('Không tìm thấy đường dẫn hình phù hợp trên đầu ghi này.');
}
module.exports = { detect, checkLogin, fill };
