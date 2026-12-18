'use strict';
// Phần cấu hình của đầu ghi giả Hikvision (ISAPI) và Dahua (CGI): nhớ giá trị đã ghi, từ chối giá trị lạ. In mọi lần ghi ra màn hình.
const NS = 'version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema"', local = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 19);

// ---------- Hikvision: kênh 1, 2 analog, 3 và 5 là camera IP ----------
function hik() {
  const S = {}, N = { 1: 'Cổng', 2: 'Sân &amp; vườn', 3: 'Kho A', 5: 'Kho B' }; let shift = -90000;
  const st = (id, s) => `<StreamingChannel ${NS}><id>${id}0${s}</id><channelName>x</channelName><enabled>true</enabled><Transport><maxPacketSize>1000</maxPacketSize></Transport><Video><enabled>true</enabled><videoCodecType>H.264</videoCodecType><videoResolutionWidth>${s === 1 ? 1920 : 640}</videoResolutionWidth><videoResolutionHeight>${s === 1 ? 1080 : 360}</videoResolutionHeight><videoQualityControlType>VBR</videoQualityControlType><fixedQuality>60</fixedQuality><vbrUpperCap>${s === 1 ? 4096 : 512}</vbrUpperCap><maxFrameRate>2500</maxFrameRate></Video><Audio><enabled>false</enabled><audioCompressionType>G.711alaw</audioCompressionType></Audio></StreamingChannel>`;
  for (const id of [1, 2, 3, 5]) {
    for (const s of [1, 2]) { S[`/ISAPI/Streaming/channels/${id}0${s}`] = st(id, s); S[process.env.MOCK_PROXYCAP ? (id === 3 ? `/none/${id}${s}` : `/ISAPI/ContentMgmt/StreamingProxy/channels/${id}0${s}/capabilities`) : `/ISAPI/Streaming/channels/${id}0${s}/capabilities`] = st(id, s).replace('<videoCodecType>', '<videoCodecType opt="H.264,H.265">').replace('<videoResolutionWidth>', '<videoResolutionWidth opt="1920,1280,640">').replace('<videoResolutionHeight>', '<videoResolutionHeight opt="1080,720,360">').replace('<vbrUpperCap>', '<vbrUpperCap min="32" max="8192">').replace('<maxFrameRate>', '<maxFrameRate opt="0,2500,2000,1500,1000,50">'); }
    S['/ISAPI/Image/channels/' + id] = { color: '<Color><brightnessLevel>50</brightnessLevel><contrastLevel>50</contrastLevel></Color>', ircutFilter: '<IrcutFilter><IrcutFilterType>auto</IrcutFilterType></IrcutFilter>', sharpness: '<Sharpness><SharpnessLevel>40</SharpnessLevel></Sharpness>' };
    if (id < 3) S['/ISAPI/System/Video/inputs/channels/' + id] = `<VideoInputChannel ${NS}><id>${id}</id><name>${N[id]}</name></VideoInputChannel>`;
    else S['/ISAPI/ContentMgmt/InputProxy/channels/' + id] = `<InputProxyChannel ${NS}><id>${id}</id><name>${N[id]}</name><sourceInputPortDescriptor><ipAddress>192.168.9.${30 + id}</ipAddress><userName>admin</userName></sourceInputPortDescriptor></InputProxyChannel>`;
    S[`/ISAPI/System/Video/inputs/channels/${id}/overlays`] = `<VideoOverlay ${NS}><DateTimeOverlay><enabled>true</enabled></DateTimeOverlay><channelNameOverlay><enabled>true</enabled></channelNameOverlay></VideoOverlay>`;
    S[`/ISAPI/ContentMgmt/record/tracks/${id}01`] = `<Track ${NS}><id>${id}01</id><CustomExtensionList><CustomExtension><enableSchedule>true</enableSchedule></CustomExtension></CustomExtensionList></Track>`;
  }
  Object.assign(S, {
    '/ISAPI/System/deviceInfo': `<DeviceInfo ${NS}><deviceName>Kho</deviceName><model>DS-7216HQHI</model><deviceType>hybridDVR</deviceType></DeviceInfo>`, '/ISAPI/System/time/ntpServers/1': `<NTPServer ${NS}><id>1</id><addressingFormatType>hostname</addressingFormatType><hostName>time.windows.com</hostName><portNo>123</portNo></NTPServer>`,
    '/ISAPI/System/Network/interfaces/1/ipAddress': `<IPAddress ${NS}><ipVersion>dual</ipVersion><addressingType>static</addressingType><ipAddress>127.0.0.1</ipAddress><subnetMask>255.255.255.0</subnetMask><DefaultGateway><ipAddress>127.0.0.254</ipAddress></DefaultGateway><PrimaryDNS><ipAddress>8.8.8.8</ipAddress></PrimaryDNS></IPAddress>`,
    '/ISAPI/ContentMgmt/PTZCtrlProxy/channels/3/capabilities': `<PTZChanelCap ${NS}><ContinuousPanTiltSpace/><ContinuousZoomSpace/><maxPresetNum>300</maxPresetNum></PTZChanelCap>`, '/ISAPI/ContentMgmt/PTZCtrlProxy/channels/3/presets': `<PTZPresetList ${NS}><PTZPreset><enabled>true</enabled><id>1</id><presetName>Cửa kho</presetName></PTZPreset><PTZPreset><enabled>true</enabled><id>2</id><presetName>Kệ A</presetName></PTZPreset></PTZPresetList>`,
    '/ISAPI/ContentMgmt/Storage': `<storage ${NS}><hddList><hdd><id>1</id><hddName>hdd1</hddName><hddType>SATA</hddType><status>ok</status><capacity>3815447</capacity><freeSpace>10240</freeSpace></hdd></hddList></storage>`,
  });
  let mode = 'NTP', users = { 1: ['test', 'Administrator'] }; const list = (re, tag) => `<${tag} ${NS}>${Object.keys(S).filter((k) => re.test(k)).map((k) => S[k].replace(` ${NS}`, '')).join('')}</${tag}>`, done = (c = 1, t = 'OK') => ({ status: c === 1 ? 200 : 400, body: `<ResponseStatus ${NS}><statusCode>${c}</statusCode><statusString>${t}</statusString><subStatusCode>${t}</subStatusCode></ResponseStatus>` });
  const g = (b, k) => (new RegExp(`<${k}[^>]*>([^<]*)<`).exec(b) || [])[1];
  return (method, url, body = '') => {
    if (method !== 'GET') console.log('HIK', method, url, body.replace(/<\?xml[^>]*\?>\s*/, '').replace(/(assword>)[^<]*/g, '$1***').slice(0, 90)); const img = /^(\/ISAPI\/Image\/channels\/\d+)(?:\/(\w+))?$/.exec(url), usr = /^\/ISAPI\/Security\/users(?:\/(\d+))?$/.exec(url);
    if (img && S[img[1]]) { const o = S[img[1]]; if (method === 'GET') return { status: 200, body: img[2] ? o[img[2]] : `<ImageChannel ${NS}><id>1</id>${Object.values(o).join('')}</ImageChannel>` }; if (!o[img[2]]) return done(4, 'notSupport'); o[img[2]] = body.replace(/<\?xml[^>]*\?>\s*/, ''); return done(); }
    if (usr) { if (method === 'GET') return { status: 200, body: `<UserList ${NS}>${Object.entries(users).map(([i, u]) => `<User><id>${i}</id><userName>${u[0]}</userName><userLevel>${u[1]}</userLevel></User>`).join('')}</UserList>` }; if (method === 'DELETE') delete users[usr[1]]; else users[usr[1] || Object.keys(users).length + 1] = [g(body, 'userName'), g(body, 'userLevel')]; return done(); }
    if (url === '/ISAPI/System/time') { if (method === 'GET') return { status: 200, body: `<Time ${NS}><timeMode>${mode}</timeMode><localTime>${local(Date.now() + shift)}+07:00</localTime><timeZone>CST-7:00:00</timeZone></Time>` }; mode = g(body, 'timeMode'); if (g(body, 'localTime')) shift = new Date(g(body, 'localTime').slice(0, 19)) - Date.now(); return done(); }
    if (url === '/ISAPI/System/reboot' && method === 'PUT') return done();
    if (method === 'PUT' && S[url]) { if (/<maxFrameRate>(?!2500|2000|1500|1000)/.test(body)) return done(6, 'badXmlContent'); S[url] = body.replace(/<\?xml[^>]*\?>\s*/, ''); return done(); }
    const l = { '/ISAPI/System/Video/inputs/channels': [/Video\/inputs\/channels\/\d+$/, 'VideoInputChannelList'], '/ISAPI/ContentMgmt/InputProxy/channels': [/InputProxy\/channels\/\d+$/, 'InputProxyChannelList'], '/ISAPI/ContentMgmt/record/tracks': [/tracks\/\d+$/, 'TrackList'], '/ISAPI/System/time/ntpServers': [/ntpServers\/1$/, 'NTPServerList'] }[url], x = l ? list(...l) : url.endsWith('channels/status') ? `<InputProxyChannelStatusList ${NS}><InputProxyChannelStatus><id>3</id><online>true</online></InputProxyChannelStatus><InputProxyChannelStatus><id>5</id><online>false</online></InputProxyChannelStatus></InputProxyChannelStatusList>` : S[url];
    return method === 'GET' && x ? { status: 200, body: '<?xml version="1.0" encoding="UTF-8"?>\n' + x } : done(4, 'notSupport');
  };
}

// ---------- Dahua: 4 kênh ----------
function dahua() {
  const T = { 'General.MachineName': 'NVR', 'NTP.Enable': 'false', 'NTP.Address': 'clock.isc.org', 'Network.DefaultInterface': 'eth0', 'Network.eth0.IPAddress': '127.0.0.1', 'Network.eth0.SubnetMask': '255.255.255.0', 'Network.eth0.DefaultGateway': '127.0.0.254', 'Network.eth0.DnsServers[0]': '8.8.8.8', 'Network.eth0.DhcpEnable': 'false', 'StorageGroup[0].Name': 'ReadWrite', 'StorageGroup[0].OverWrite': 'true', 'RTSP.Enable': 'true', 'RTSP.Port': '8556' };
  for (let i = 0; i < 4; i++) {
    Object.assign(T, { [`ChannelTitle[${i}].Name`]: `Tầng ${i + 1}`, [`RecordMode[${i}].Mode`]: '0', [`VideoWidget[${i}].TimeTitle.EncodeBlend`]: 'true', [`VideoWidget[${i}].ChannelTitle.EncodeBlend`]: 'false', [`VideoInOptions[${i}].DayNightColor`]: '1', [`VideoInOptions[${i}].Mirror`]: 'false', [`RemoteDevice.uuid:System_CONFIG_NETCAMERA_INFO_${i}.Address`]: `192.168.9.${50 + i}`, [`RemoteDevice.uuid:System_CONFIG_NETCAMERA_INFO_${i}.Enable`]: String(i < 3), [`RemoteDevice.uuid:System_CONFIG_NETCAMERA_INFO_${i}.Password`]: 'BIMAT' });
    for (const k of ['Brightness', 'Contrast', 'Hue', 'Saturation']) for (const j of [0, 1]) T[`VideoColor[${i}][${j}].${k}`] = '50';
    for (const [p, n, w, h, b] of [['MainFormat', 3, 1920, 1080, 4096], ['ExtraFormat', 1, 704, 576, 512]]) for (let j = 0; j < n; j++) { const q = `Encode[${i}].${p}[${j}].`; Object.assign(T, { [q + 'AudioEnable']: 'true', [q + 'VideoEnable']: 'true', [q + 'Video.BitRate']: b, [q + 'Video.BitRateControl']: 'CBR', [q + 'Video.Compression']: 'H.264', [q + 'Video.CustomResolutionName']: p === 'MainFormat' ? '1080P' : 'D1', [q + 'Video.FPS']: '25', [q + 'Video.Width']: w, [q + 'Video.Height']: h }); }
  }
  const users = { test: 'admin', admin: 'admin' }; let shift = 400000; const preset = { 1: 'Cổng', 2: 'Sân' }, ok = { status: 200, body: 'OK\r\n' }, bad = { status: 400, body: 'Error\r\nBad Request!\r\n' };
  return (url) => {
    const u = new URL(url, 'http://x'), f = u.pathname.split('/').pop(), q = u.searchParams, a = q.get('action'); if (!/^get/.test(a)) console.log('DAHUA', url.replace(/(pass\w*|pwd\w*|managerPwd)=[^&]*/gi, '$1=***').slice(0, 330));
    if (a === 'getConfig') { const n = q.get('name'), l = Object.entries(T).filter(([k]) => k.startsWith(n + '.') || k.startsWith(n + '[')); return l.length ? { status: 200, body: l.map(([k, v]) => `table.${k}=${v}`).join('\r\n') } : bad; }
    if (a === 'setConfig') { const l = [...q].filter(([k]) => k !== 'action'); if (l.some(([k]) => T[k] === undefined)) return bad; for (const [k, v] of l) T[k] = v; return ok; }
    if (f === 'ptz.cgi') { // kênh 1 quay được, kênh 2 chỉ phóng, kênh 3 cố định
      const c = +q.get('channel'); if (a === 'getCurrentProtocolCaps') return { status: 200, body: `caps.Pan=${c === 1}\r\ncaps.Tile=true\r\ncaps.Tilt=${c === 1}\r\ncaps.Zoom=${c < 3}\r\ncaps.Focus=${c < 3}\r\ncaps.Iris=false\r\ncaps.Preset=${c === 1}\r\n` };
      if (a === 'getPresets') return { status: 200, body: Object.entries(preset).map(([n, t], i) => `presets[${i}].Index=${n}\r\npresets[${i}].Name=${t}`).join('\r\n') }; if (q.get('code') === 'SetPreset') preset[q.get('arg2')] = 'Preset' + q.get('arg2'); if (q.get('code') === 'ClearPreset') delete preset[q.get('arg2')]; return ok;
    }
    if (a === 'getConfigCaps' && q.has('channel')) return bad; if (a === 'getDeviceClass') return { status: 200, body: 'class=NVR\r\n' };
    if (a === 'getConfigCaps') return { status: 200, body: [0, 1, 2, 3].map((i) => 'caps.MainFormat[0].Video.BitRateOptions=448,8192\r\ncaps.MainFormat[0].Video.CompressionTypes=H.264,H.265\r\ncaps.MainFormat[0].Video.FPSMax=25\r\ncaps.MainFormat[0].Video.ResolutionTypes=1080P,720P,D1\r\ncaps.ExtraFormat[0].Video.BitRateOptions=64,1024\r\ncaps.ExtraFormat[0].Video.ResolutionTypes=D1,CIF'.replace(/caps\./g, `caps[${i}].`)).join('\r\n') };
    if (a === 'getCurrentTime') return { status: 200, body: 'result=' + local(Date.now() + shift).replace('T', ' ') }; if (a === 'setCurrentTime') { shift = new Date(q.get('time').replace(' ', 'T')) - Date.now(); return ok; } if (a === 'reboot') return ok;
    if (a === 'getDeviceAllInfo') return { status: 200, body: 'list.info[0].Detail[0].IsError=false\r\nlist.info[0].Detail[0].TotalBytes=2000398934016.000000\r\nlist.info[0].Detail[0].UsedBytes=1990000000000.000000\r\nlist.info[0].Name=/dev/sda\r\nlist.info[0].State=Success' };
    if (a === 'getUserInfoAll') return { status: 200, body: Object.entries(users).map(([n, g], i) => `users[${i}].Group=${g}\r\nusers[${i}].Name=${n}\r\nusers[${i}].Reserved=${n === 'admin'}`).join('\r\n') };
    if (a === 'addUser') { users[q.get('user.Name')] = q.get('user.Group'); return ok; } if (a === 'modifyUser') { users[q.get('name')] = q.get('user.Group'); return ok; } if (a === 'deleteUser') { delete users[q.get('name')]; return ok; } if (/modifyPassword/.test(a)) return ok; return f ? bad : bad;
  };
}
module.exports = { hik, dahua };
