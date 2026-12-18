'use strict';
// Đầu ghi giả của ba nhóm hãng, tài khoản test / test123, kiểm tra Digest thật:
// Hikvision web 8083 RTSP 8555, Dahua web 8084 RTSP 8556, ONVIF web 8085 RTSP 8557. Trả lời cả câu hỏi tìm thiết bị trong mạng.
const http = require('http'), dgram = require('dgram'), crypto = require('crypto'), { serve } = require('./mock-dvr'), cfg = require('./mock-cfg'), hikCfg = cfg.hik(), dahuaCfg = cfg.dahua();
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex'), fails = {};
function digest(h, method, realm) {
  if (!/^Digest/i.test(h || '')) return false; const g = (k) => (new RegExp(`\\b${k}="?([^",]*)"?`).exec(h) || [])[1], a = md5(`test:${realm}:test123`), b = md5(`${method}:${g('uri')}`);
  const good = g('username') === 'test' && g('response') === (g('qop') ? md5(`${a}:${g('nonce')}:${g('nc')}:${g('cnonce')}:auth:${b}`) : md5(`${a}:${g('nonce')}:${b}`)); if (!good) { fails[realm] = (fails[realm] || 0) + 1; console.log('WRONG PASSWORD', realm, fails[realm]); } return good;
}
const guard = (realm, qop, fn, open) => (q, r) => { if (open && open(q, r)) return; if (digest(q.headers.authorization, q.method, realm)) return fn(q, r); r.writeHead(401, { 'WWW-Authenticate': `Digest realm="${realm}", ${qop ? 'qop="auth", ' : ''}nonce="n${Date.now()}", opaque=""` }); r.end(); };
const rtsp = (port, realm, path) => serve(port, (url, q) => {
  const a = path(url); if (!digest((/Authorization: (.*)/.exec(q) || [])[1], 'DESCRIBE', realm)) return `RTSP/1.0 401 Unauthorized\r\nCSeq: %\r\nWWW-Authenticate: Digest realm="${realm}", nonce="r1"\r\n\r\n`;
  if (url.includes('time=')) console.log('PLAYBACK', url); return a === null ? 'RTSP/1.0 404 Not Found\r\nCSeq: %\r\n\r\n' : a;
});

// Hikvision: kênh analog 1-2, kênh IP 3 và 5 (bỏ trống 4).
http.createServer(guard('DS-7216', true, (q, r) => {
  if (q.url === '/ISAPI/Security/adminAccesses') return r.end('<AdminAccessProtocolList><AdminAccessProtocol><id>4</id><protocol>RTSP</protocol><portNo>8555</portNo></AdminAccessProtocol></AdminAccessProtocolList>');
  let t = ''; q.on('data', (d) => (t += d)).on('end', () => { const a = hikCfg(q.method, q.url, t); r.writeHead(a.status); r.end(a.body); });
}, (q, r) => q.url === '/' && (r.end('<title>login</title>'), true))).listen(8083, '127.0.0.1');
rtsp(8555, 'DS-7216', (u) => { const m = /\/Streaming\/(?:Channels|tracks)\/([1235])0([12])(\?starttime=\d{8}t\d{6}z&endtime=\d{8}t\d{6}z)?$/.exec(u); return m ? +m[2] - 1 : null; });

// Dahua
http.createServer(guard('Login to abc', true, (q, r) => {
  const b = { '/cgi-bin/magicBox.cgi?action=getSystemInfo': 'deviceType=DHI-NVR4104\r\nprocessor=x\r\nserialNumber=BIMAT\r\n', '/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle': [0, 1, 2, 3].map((i) => `table.ChannelTitle[${i}].Name=Tầng ${i + 1}`).join('\r\n'), '/cgi-bin/configManager.cgi?action=getConfig&name=RTSP': 'table.RTSP.Enable=true\r\ntable.RTSP.Port=8556\r\n' }[q.url.includes('getSystemInfo') ? q.url : '']; if (b) return r.end(b); const a = dahuaCfg(q.url); r.writeHead(a.status); r.end(a.body);
}, (q, r) => !q.url.startsWith('/cgi-bin') && (q.url === '/' ? r.end('<title>WEB SERVICE</title>') : (r.writeHead(404), r.end()), true))).listen(8084, '127.0.0.1');
rtsp(8556, 'Login to abc', (u) => { const m = /\/cam\/(?:realmonitor|playback)\?channel=([1-4])&subtype=([01])(&starttime=\d{4}(_\d\d){5}&endtime=\d{4}(_\d\d){5})?$/.exec(u); return m ? +m[2] : null; });

// ONVIF: 2 camera, đồng hồ thiết bị chậm 1 giờ, kiểm tra UsernameToken.
const env = (b) => `<?xml version="1.0"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://www.w3.org/2003/05/soap-envelope" xmlns:tt="t" xmlns:trt="m" xmlns:tds="d"><SOAP-ENV:Body>${b}</SOAP-ENV:Body></SOAP-ENV:Envelope>`, slow = () => new Date(Date.now() - 3600e3);
const prof = (c, t, w, h, e = 'H264') => `<trt:Profiles token="P${c}${t}" fixed="true"><tt:Name>p</tt:Name><tt:VideoSourceConfiguration token="v${c}"><tt:Name>Cam ${c}</tt:Name><tt:SourceToken>S${c}</tt:SourceToken></tt:VideoSourceConfiguration><tt:VideoEncoderConfiguration token="e"><tt:Encoding>${e}</tt:Encoding><tt:Resolution><tt:Width>${w}</tt:Width><tt:Height>${h}</tt:Height></tt:Resolution></tt:VideoEncoderConfiguration></trt:Profiles>`;
http.createServer((q, r) => {
  let b = ''; q.on('data', (d) => (b += d)).on('end', () => {
    if (!q.url.startsWith('/onvif/')) { r.writeHead(q.url === '/' ? 200 : 404); return r.end(); }
    if (b.includes('GetSystemDateAndTime')) { const t = slow(); return r.end(env(`<tds:R><tt:UTCDateTime><tt:Time><tt:Hour>${t.getUTCHours()}</tt:Hour><tt:Minute>${t.getUTCMinutes()}</tt:Minute><tt:Second>${t.getUTCSeconds()}</tt:Second></tt:Time><tt:Date><tt:Year>${t.getUTCFullYear()}</tt:Year><tt:Month>${t.getUTCMonth() + 1}</tt:Month><tt:Day>${t.getUTCDate()}</tt:Day></tt:Date></tt:UTCDateTime></tds:R>`)); }
    const g = (k) => (new RegExp(`<${k}(?:\\s[^>]*)?>([^<]*)<`).exec(b) || [])[1], ok = g('Username') === 'test' && Math.abs(new Date(g('Created')) - slow()) < 60e3 && g('Password') === crypto.createHash('sha1').update(Buffer.concat([Buffer.from(g('Nonce') || '', 'base64'), Buffer.from(g('Created') + 'test123')])).digest('base64');
    if (!ok) { console.log('ONVIF DENIED'); r.writeHead(400); return r.end(env('<SOAP-ENV:Fault><SOAP-ENV:Subcode><SOAP-ENV:Value>ter:NotAuthorized</SOAP-ENV:Value></SOAP-ENV:Subcode></SOAP-ENV:Fault>')); }
    if (b.includes('GetCapabilities')) return r.end(env('<tds:R><tt:Media><tt:XAddr>http://10.0.0.9:8085/onvif/Media</tt:XAddr></tt:Media></tds:R>')); if (b.includes('GetDeviceInformation')) return r.end(env('<tds:R><tds:Manufacturer>Uniview</tds:Manufacturer><tds:Model>NVR301</tds:Model></tds:R>'));
    if (q.url !== '/onvif/Media') { r.writeHead(404); return r.end(); } if (b.includes('GetProfiles')) return r.end(env(`<trt:R>${prof(1, 's', 640, 360)}${prof(1, 'm', 1920, 1080)}${prof(1, 'j', 320, 240, 'JPEG')}${prof(2, 'm', 1280, 720)}</trt:R>`));
    r.end(env(`<trt:R><trt:MediaUri><tt:Uri>rtsp://10.0.0.9:8557/media/${g('ProfileToken')}?a=1&amp;password=BIMATHASH</tt:Uri></trt:MediaUri></trt:R>`));
  });
}).listen(8085, '127.0.0.1');
rtsp(8557, 'onv', (u) => { const m = /\/media\/P[12]([ms])\?a=1&password=BIMATHASH$/.exec(u); return m ? +(m[1] === 's') : null; });

// Tìm trong mạng (chỉ trên 127.0.0.1, cổng thật cộng 10000)
const udp = (port, fn) => { const s = dgram.createSocket('udp4'); s.on('message', (m, r) => { const a = fn(m); if (a) s.send(a, r.port, r.address); }); s.bind(port, '127.0.0.1'); };
udp(13702, (m) => m.includes('NetworkVideoTransmitter') && '<e:Envelope><d:ProbeMatches><d:ProbeMatch><d:Scopes>onvif://www.onvif.org/name/UNV%20NVR onvif://www.onvif.org/hardware/NVR301</d:Scopes><d:XAddrs>http://127.0.0.1:8085/onvif/device_service</d:XAddrs></d:ProbeMatch></d:ProbeMatches></e:Envelope>');
udp(47020, (m) => m.includes('inquiry') && '<?xml version="1.0"?><ProbeMatch><Types>inquiry</Types><DeviceDescription>DS-7216HQHI</DeviceDescription><IPv4Address>192.168.9.20</IPv4Address><HttpPort>8083</HttpPort><AnalogChannelNum>2</AnalogChannelNum><DigitalChannelNum>2</DigitalChannelNum><Activated>true</Activated></ProbeMatch>');
udp(47810, (m) => { if (m.toString('latin1', 4, 8) !== 'DHIP' || m.readUInt32LE(16) !== m.length - 32) return null; const j = Buffer.from(JSON.stringify({ mac: 'x', method: 'client.notifyDevInfo', params: { deviceInfo: { DeviceType: 'DHI-NVR4104', HttpPort: 8084, IPv4Address: { IPAddress: '192.168.9.5' }, RemoteVideoInputChannels: 4 } } }) + '\n\0'); return Buffer.concat([Buffer.alloc(32), j]); });
// Cổng riêng của Hikvision: nhận kết nối nhưng không phải web (dùng với mock-hikbridge.js).
require('net').createServer((k) => { k.on('error', () => {}); k.on('data', () => k.destroy()); }).listen(8098, '127.0.0.1');
console.log('mock brands ready');
