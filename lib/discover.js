'use strict';
// Tìm camera và đầu ghi trong mạng nội bộ bằng ba câu hỏi chuẩn: ONVIF (WS-Discovery), Hikvision (SADP), Dahua (DHIP).
// Chỉ hỏi "ai đang ở đây", không gửi tài khoản hay mật khẩu.
const dgram = require('dgram'), os = require('os'), crypto = require('crypto');
const TEST = process.env.CAMVIEW_DISCOVER; // chỉ dùng khi chạy thử: gửi thẳng tới địa chỉ này, cổng cộng 10000 vì Windows giữ sẵn cổng 3702
const tag = (t, n) => (new RegExp(`<(?:[\\w-]+:)?${n}(?:\\s[^>]*)?>([^<]*)<`, 'i').exec(t) || [])[1]?.trim() || '';
const isIp = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s || '') && s !== '0.0.0.0';
const say = (s) => { try { return decodeURIComponent(s).replace(/_/g, ' '); } catch { return s; } };

const wsd = () => Buffer.from(`<?xml version="1.0" encoding="utf-8"?><e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl"><e:Header><w:MessageID>uuid:${crypto.randomUUID()}</w:MessageID><w:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To><w:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header><e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>`);
const sadp = () => Buffer.from(`<?xml version="1.0" encoding="utf-8"?><Probe><Uuid>${crypto.randomUUID().toUpperCase()}</Uuid><Types>inquiry</Types></Probe>`);
const dhip = () => { const j = Buffer.from(JSON.stringify({ method: 'DHDiscover.search', params: { mac: '', uni: 1 } }) + '\n'), h = Buffer.alloc(32); h.writeUInt32LE(0x20, 0); h.write('DHIP', 4, 'latin1'); h.writeUInt32LE(j.length, 16); h.writeUInt32LE(j.length, 24); return Buffer.concat([h, j]); };
const KINDS = [
  { port: 3702, group: '239.255.255.250', ask: wsd, read(m, from) {
    const t = m.toString('utf8'); if (!/ProbeMatch/.test(t)) return null; const urls = tag(t, 'XAddrs').split(/\s+/).map((u) => { try { return new URL(u); } catch { return null; } }).filter((u) => u && isIp(u.hostname)), u = urls.find((x) => x.hostname === from) || urls[0], s = tag(t, 'Scopes'), g = (k) => say((new RegExp(`onvif://www\\.onvif\\.org/${k}/(\\S+)`, 'i').exec(s) || [])[1] || '');
    return { ip: from, http: u ? +u.port || 80 : 80, name: [g('name'), g('hardware')].filter((x, i, a) => x && a.indexOf(x) === i).join(' '), kind: 'ONVIF' }; } },
  { port: 37020, group: '239.255.255.250', ask: sadp, read(m, from) { const t = m.toString('utf8'); if (!/<ProbeMatch/i.test(t)) return null; const ip = tag(t, 'IPv4Address'); return { ip: isIp(ip) ? ip : from, http: +tag(t, 'HttpPort') || 80, name: tag(t, 'DeviceDescription'), kind: 'Hikvision', channels: (+tag(t, 'AnalogChannelNum') || 0) + (+tag(t, 'DigitalChannelNum') || 0), fresh: /^false$/i.test(tag(t, 'Activated')) }; } },
  { port: 37810, group: '239.255.255.251', ask: dhip, read(m, from) { const t = m.toString('utf8'), i = t.indexOf('{'); if (i < 0) return null; let x; try { x = JSON.parse(t.slice(i, t.lastIndexOf('}') + 1)).params.deviceInfo; } catch { return null; } if (!x) return null; const ip = x.IPv4Address && x.IPv4Address.IPAddress; return { ip: isIp(ip) ? ip : from, http: +x.HttpPort || 80, name: x.DeviceType || x.MachineName || '', kind: 'Dahua', channels: (+x.VideoInputChannels || 0) + (+x.RemoteVideoInputChannels || 0) }; } },
];
let busy = null;
function discover(wait = 3500) { return (busy ??= scan(wait).finally(() => (busy = null))); }
async function scan(wait) {
  const found = new Map(), socks = [], nets = TEST ? [TEST] : Object.values(os.networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a.address);
  for (const addr of nets) for (const k of KINDS) {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true }); socks.push(s); s.on('error', () => {});
    s.on('message', (m, r) => { let x; try { x = k.read(m, r.address); } catch {} if (!x || !x.ip) return; const old = found.get(x.ip); found.set(x.ip, !old ? x : old.kind === 'ONVIF' ? { ...x, name: x.name || old.name } : { ...old, name: old.name || x.name }); });
    s.bind(0, addr, () => { try { if (!TEST) { s.setMulticastInterface(addr); s.setMulticastTTL(1); } const to = TEST || k.group, port = k.port + (TEST ? 10000 : 0); s.send(k.ask(), port, to, () => {}); setTimeout(() => { try { s.send(k.ask(), port, to, () => {}); } catch {} }, 700); } catch {} }); // gói UDP có thể rơi nên hỏi hai lần
  }
  await new Promise((r) => setTimeout(r, wait)); for (const s of socks) try { s.close(); } catch {}
  return [...found.values()].sort((a, b) => a.ip.split('.').reduce((n, x) => n * 256 + +x, 0) - b.ip.split('.').reduce((n, x) => n * 256 + +x, 0));
}
module.exports = { discover };
