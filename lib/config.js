'use strict';
// Cấu hình tập trung cho đầu ghi iCatch / Vantech V1.
// Nguyên tắc: đọc bản mới nhất, chỉ đổi đúng thuộc tính được yêu cầu, sao lưu bản cũ, ghi, rồi đọc lại để đối chiếu.
// cams.xml, service.xml, account.xml và system.xml chứa mật khẩu dạng chữ thường: không gửi ra giao diện, bản sao lưu được Windows mã hoá.
const fs = require('fs'), path = require('path'), { execFile } = require('child_process'), vault = require('./vault'), { parse, write, command, enc } = require('./dvrcmd');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kid = (n, name) => n && n.kids.find((k) => k.name === name), all = (n, name) => (n ? n.kids.filter((k) => k.name === name) : []);
const good = (r) => r === '0' || r === 'True';
const CODEC = { 0: 'MPEG4', 1: 'JPEG', 2: 'H.264', 3: 'H.265' }, RATE = { 0: 'CBR', 1: 'Fixed', 2: 'VBR', 3: 'CVBR' };
const bits = (mask, names) => Object.keys(names).filter((i) => +mask & (1 << i)).map(Number);

async function getFile(d, file, ch) {
  const at = ch ? ` CH="${ch - 1}"` : '', r = kid(kid(parse(await command(d, `<GetConfiguration File="${file}.xml"${at}/>`)), 'DVR'), 'GetConfigurationResponse');
  const text = r && r.kids.length ? r.kids.map((k) => k.text || '').join('') : '';
  if (!r || !good(r.attrs.Return) || !text.trim()) throw new Error(ch ? 'Camera không trả cấu hình (mất kết nối hoặc không hỗ trợ)' : `Đầu ghi không trả tệp ${file}`);
  const doc = parse(text.trim()), dvr = kid(doc, 'DVR'); if (!dvr || !dvr.kids[0]) throw new Error(`Tệp ${file} có cấu trúc lạ`);
  return { file, ch, text: text.trim(), dvr, root: dvr.kids.find((k) => k.name) };
}
async function send(d, file, ch, xml) {
  if (xml.includes(']]>')) throw new Error('Nội dung cấu hình không hợp lệ');
  const at = ch ? ` CH="${ch - 1}"` : '', r = kid(kid(parse(await command(d, `<SetConfiguration File="${file}.xml"${at}><![CDATA[${xml}]]></SetConfiguration>`)), 'DVR'), 'SetConfigurationResponse');
  if (!r || !good(r.attrs.Return)) throw new Error('Đầu ghi từ chối lưu' + (r && r.attrs.Return ? ` (mã ${r.attrs.Return})` : ''));
}

// Mỗi lần lưu là một đợt sao lưu, dùng cho nút Hoàn tác.
const DIRS = { root: '' };
const setBackupDir = (p) => { DIRS.root = p; };
const batches = () => { try { return fs.readdirSync(DIRS.root).filter((f) => /^\d{8}-\d{6}-\d{3}$/.test(f)).sort(); } catch { return []; } };
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>', WAIT = +process.env.CAMVIEW_WAIT || 2000, SECRET = new Set(['cams', 'service', 'account', 'system']);
function newBatch(d, what, extra) {
  const t = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').slice(0, 19), dir = path.join(DIRS.root, t), files = [];
  return {
    async keep(g) {
      fs.mkdirSync(dir, { recursive: true }); const lock = SECRET.has(g.file), name = `${g.file}${g.ch ? '_' + g.ch : ''}.xml${lock ? '.khoa' : ''}`;
      fs.writeFileSync(path.join(dir, name), lock ? await vault.seal(g.text) : g.text); files.push({ name, file: g.file, ch: g.ch || 0 }); fs.writeFileSync(path.join(dir, 'info.json'), JSON.stringify({ host: d.host, port: d.httpPort, what, files, ...extra }));
    },
    async save(g, check) {
      await this.keep(g); await send(d, g.file, g.ch, HEAD + write(g.dvr));
      let bad = []; // camera cần chút thời gian để nhận, nên đọc lại vài lần
      for (let i = 0; i < 4; i++) { await sleep(i ? 1500 : 500); try { bad = check(await getFile(d, g.file, g.ch)); } catch (e) { bad = [e.message]; } if (!bad.length) return; }
      throw new Error('Đã gửi nhưng đọc lại chưa thấy đổi: ' + bad.join(', '));
    },
  };
}
let lock = Promise.resolve();
const exclusive = (fn) => { const p = lock.then(fn); lock = p.catch(() => {}); return p; };

// ---------- tên kênh: base64 của UTF-16LE, "tên\0tên\0" ----------
const readTitle = (b) => Buffer.from(b || '', 'base64').toString('utf16le').split('\0')[0];
const makeTitle = (s) => Buffer.from(`${s}\0${s}\0`, 'utf16le').toString('base64');

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const schemeOf = (g, i) => all(g.root, 'Scheme').find((s) => +s.attrs.ID === i);
function readStream(s) {
  if (!s) return null; const a = s.attrs, [min, max] = String(a.QualityRange || '1,10').split(',').map(Number);
  return { res: a.Resolution.toUpperCase(), q: num(a.Quality), fps: num(a.FrameRate), enc: num(a.Encoding), rc: num(a.RateControlType), resList: (a.ResolutionSupported || '').toUpperCase().split(',').filter(Boolean), qMin: min, qMax: max, encList: bits(a.EncodingSupported, CODEC), rcList: bits(a.RateControlTypeSupported, RATE) };
}
async function overview(d) {
  return exclusive(async () => {
    const chans = all((await getFile(d, 'channels')).root, 'Channel'), sch = all((await getFile(d, 'schemes')).root, 'Scheme')[0];
    const live = new Map(), info = kid(kid(parse(await command(d, '<GetIPCamInfo/>')), 'DVR'), 'GetIPCamInfoResponse'); for (const c of all(info, 'IPCAM')) live.set(+c.attrs.CH, c.attrs);
    const t0 = Date.now(), t = kid(kid(parse(await command(d, '<GetDateTime/>')), 'DVR'), 'GetDateTimeResponse'), out = [];
    for (let ch = 1; ch <= d.channels; ch++) {
      const c = chans.find((x) => +x.attrs.ID === ch - 1); if (!c) continue;
      const l = live.get(ch - 1) || {}, rec = kid(all(sch, 'Channel').find((x) => +x.attrs.ID === ch - 1), 'Conti'), o = { ch, title: readTitle(c.attrs.Title), ip: /\d/.test(l.UUID || '') ? l.UUID : '', res: /^[1-9]/.test(l.Resolution || '') ? l.Resolution.toUpperCase().replace('X1088', 'X1080') : '', fps: parseFloat(l.FPS) || 0, kbps: parseInt(l.Rate) || 0, stamp: (kid(c, 'Timestamp') || { attrs: {} }).attrs.Enable === 'True', hideTitle: c.attrs.HideTitle === 'True', conti: !!rec && rec.attrs.Enable === 'True', audio: !!rec && rec.attrs.Audio === 'True' };
      try { o.net = null; try { o.net = readNet(await getFile(d, 'NetworkIPC', ch)); } catch {} const g = await getFile(d, 'StreamSchemesONVIF', ch); o.main = readStream(schemeOf(g, 0)); o.sub = readStream(schemeOf(g, 1)); } catch (e) { o.error = e.message; }
      out.push(o);
    }
    let ntp = null; try { const a = kid((await getFile(d, 'service')).root, 'NTP').attrs; ntp = { on: a.Enable === 'True', server: a.Server || '' }; } catch {}
    return { ntp, channels: out, clock: t && +t.attrs.Time ? Math.round(+t.attrs.Time - t0 / 1000) : null, undo: lastUndo(d), codec: CODEC, rate: RATE };
  });
}
async function titles(d) { return Object.fromEntries(all((await getFile(d, 'channels')).root, 'Channel').map((c) => [+c.attrs.ID + 1, readTitle(c.attrs.Title)]).filter((x) => x[1])); }
async function liveInfo(d) { const i = kid(kid(parse(await command(d, '<GetIPCamInfo/>')), 'DVR'), 'GetIPCamInfoResponse'); return all(i, 'IPCAM').map((c) => ({ ch: +c.attrs.CH + 1, res: /^[1-9]/.test(c.attrs.Resolution || '') ? c.attrs.Resolution.toUpperCase().replace('X1088', 'X1080') : '', fps: parseFloat(c.attrs.FPS) || 0, kbps: parseInt(c.attrs.Rate) || 0 })).filter((x) => x.ch <= d.channels); }

// ---------- luồng hình ----------
const PART = { res: 'Resolution', q: 'Quality', fps: 'FrameRate', enc: 'Encoding', rc: 'RateControlType' };
function plan(want, cur, label) { // trả về các giá trị thật sự cần đổi, hoặc báo lỗi nếu camera không nhận
  const out = {}; if (!want) return out;
  for (const k of Object.keys(PART)) {
    if (want[k] === undefined) continue; if (!cur) throw new Error(`Camera không báo ${label}`); const v = k === 'res' ? String(want[k]).toUpperCase() : Number(want[k]);
    const ok = k === 'res' ? cur.resList.includes(v) : k === 'q' ? Number.isInteger(v) && v >= cur.qMin && v <= cur.qMax : k === 'fps' ? Number.isInteger(v) && v >= 1 && v <= 30 : k === 'enc' ? cur.encList.includes(v) : cur.rcList.includes(v);
    if (!ok) throw new Error(`Camera không hỗ trợ giá trị đã chọn cho ${label}`); if (v !== cur[k]) out[k] = v;
  }
  return out;
}
const differs = (g, i, ch) => { const now = readStream(schemeOf(g, i)) || {}; return Object.keys(ch).filter((k) => now[k] !== ch[k]).map((k) => PART[k]); };
function setIf(a, key, v, old) { if (a[key] !== undefined && (old === undefined || a[key] === String(old))) a[key] = String(v); }
// Đầu ghi giữ một bản nữa trong lịch ghi (schemes.xml); Vantech luôn sửa cả hai nên ở đây cũng vậy.
function patchSchedule(root, ch, m, s) {
  const id = String(ch - 1), [mw, mh] = (m.res || '').split('X'), [sw, sh] = (s.res || '').split('X');
  for (const sc of all(root, 'Scheme')) for (const c of all(sc, 'Channel').filter((x) => x.attrs.ID === id)) {
    const before = { ...(kid(c, 'Conti') || { attrs: {} }).attrs };
    for (const [tag, guard] of [['Conti', false], ['Event', true]]) {
      const a = (kid(c, tag) || {}).attrs; if (!a) continue; const put = (k, v) => v !== undefined && setIf(a, k, v, guard ? before[k] : undefined);
      put('Width', mw || undefined); put('Height', mh); put('Quality', m.q); put('FPS', m.fps); put('Width_Sub', sw || undefined); put('Height_Sub', sh); put('Quality_Sub', s.q); put('FPS_Sub', s.fps);
    }
    for (const [k, v] of [['EncodingMain', m.enc], ['EncodingSub', s.enc], ['RateControlMain', m.rc], ['RateControlSub', s.rc]]) if (v !== undefined) setIf(c.attrs, k, v);
  }
  for (const c of all(kid(root, 'ResolutionGroup'), 'channel').filter((x) => x.attrs.id === id && x.attrs.activated === '1')) {
    const a = c.attrs, pick = (list, w, h) => all(kid(c, list), 'resolution').findIndex((r) => r.attrs.width === w && r.attrs.height === h);
    for (const [k, v] of [['qualityMain', m.q], ['frameRateMain', m.fps], ['EncodingMain', m.enc], ['RateControlMain', m.rc], ['qualitySub', s.q], ['frameRateSub', s.fps], ['EncodingSub', s.enc], ['RateControlSub', s.rc]]) if (v !== undefined) setIf(a, k, v);
    for (const [k, conti, v] of [['eventVideoWidth', 'contiVideoWidth', mw || undefined], ['eventVideoHeight', 'contiVideoHeight', mh], ['eventVideoQuality', 'contiVideoQuality', m.q], ['eventVideoFPS', 'contiVideoFPS', m.fps]]) if (v !== undefined) { setIf(a, k, v, a[conti]); setIf(a, conti, v); }
    let i; if (mw && (i = pick('mainResolutions', mw, mh)) >= 0) setIf(a, 'mainSelectedResolution', i); if (sw && (i = pick('subResolutions', sw, sh)) >= 0) setIf(a, 'subSelectedResolution', i);
  }
}
function scheduleBad(root, list) {
  const c0 = all(all(root, 'Scheme')[0], 'Channel'); return list.filter(({ ch, m, s }) => {
    const c = c0.find((x) => x.attrs.ID === String(ch - 1)), a = kid(c, 'Conti').attrs, [w] = (m.res || '').split('X'), [v] = (s.res || '').split('X');
    return [[a.Width, w || undefined], [a.Quality, m.q], [a.FPS, m.fps], [a.Width_Sub, v || undefined], [a.Quality_Sub, s.q], [a.FPS_Sub, s.fps], [c.attrs.EncodingMain, m.enc], [c.attrs.RateControlMain, m.rc], [c.attrs.EncodingSub, s.enc], [c.attrs.RateControlSub, s.rc]].some(([x, y]) => y !== undefined && x !== String(y));
  }).map((x) => 'lịch ghi camera ' + x.ch);
}
const setStreams = (d, chs, main, sub) => exclusive(async () => {
  const b = newBatch(d, 'luồng hình'), results = [], done = [];
  for (const ch of chs) try {
    const g = await getFile(d, 'StreamSchemesONVIF', ch), m = plan(main, readStream(schemeOf(g, 0)), 'luồng chính'), s = plan(sub, readStream(schemeOf(g, 1)), 'luồng phụ');
    if (Object.keys(m).length + Object.keys(s).length) {
      for (const [i, x] of [[0, m], [1, s]]) for (const k of Object.keys(x)) schemeOf(g, i).attrs[PART[k]] = String(x[k]);
      await b.save(g, (n) => [...differs(n, 0, m), ...differs(n, 1, s)]);
    }
    // Lịch ghi nhận đủ giá trị đã chọn, kể cả khi camera vốn đã đúng.
    const full = (w) => Object.fromEntries(Object.keys(PART).filter((k) => w && w[k] !== undefined).map((k) => [k, k === 'res' ? String(w[k]).toUpperCase() : Number(w[k])]));
    done.push({ ch, m: full(main), s: full(sub) }); results.push({ ch, ok: true });
  } catch (e) { results.push({ ch, error: e.message }); }
  let note = '';
  if (done.length) try { const g = await getFile(d, 'schemes'), old = write(g.dvr); for (const x of done) patchSchedule(g.root, x.ch, x.m, x.s); if (write(g.dvr) !== old) await b.save(g, (n) => scheduleBad(n.root, done)); } catch (e) { note = 'Camera đã đổi nhưng lịch ghi trên đầu ghi chưa khớp: ' + e.message; }
  return { results, note };
});

// ---------- hình ảnh ----------
const LEVELS = [['Brightness', 'Độ sáng'], ['Contrast', 'Tương phản'], ['Saturation', 'Độ đậm màu'], ['Sharpness', 'Độ nét'], ['Hue', 'Sắc màu'], ['BacklightCompensationLevel', 'Mức bù ngược sáng'], ['WideDynamicRangeLevel', 'Mức WDR'], ['DeNoiseStrength', 'Mức khử nhiễu'], ['DefoggingLevel', 'Mức khử sương'], ['WhiteBalanceCrGain', 'Cân bằng trắng đỏ'], ['WhiteBalanceCbGain', 'Cân bằng trắng xanh'], ['ImageStabilizationLevel', 'Mức chống rung'], ['MinExposureTime', 'Phơi sáng tối thiểu'], ['MaxExposureTime', 'Phơi sáng tối đa'], ['ExposureTime', 'Thời gian phơi sáng'], ['ExposureMinGain', 'Gain tối thiểu'], ['ExposureMaxGain', 'Gain tối đa'], ['ExposureGain', 'Gain']];
const PARENT = { BacklightCompensationLevel: 'BacklightCompensationMode', WideDynamicRangeLevel: 'WideDynamicRangeMode', DeNoiseStrength: 'DeNoiseMode', DefoggingLevel: 'DefoggingMode', WhiteBalanceCrGain: 'WhiteBalanceMode', WhiteBalanceCbGain: 'WhiteBalanceMode', ImageStabilizationLevel: 'ImageStabilizationMode', MinExposureTime: 'ExposureMode', MaxExposureTime: 'ExposureMode', ExposureTime: 'ExposureMode', ExposureMinGain: 'ExposureMode', ExposureMaxGain: 'ExposureMode', ExposureGain: 'ExposureMode' };
const MODES = [['IrCutFilter', 'Ngày / đêm', 'IrCutFilterModes'], ['BacklightCompensationMode', 'Bù ngược sáng'], ['WideDynamicRangeMode', 'WDR'], ['DeNoiseMode', 'Khử nhiễu'], ['DefoggingMode', 'Khử sương'], ['WhiteBalanceMode', 'Cân bằng trắng'], ['ExposureMode', 'Phơi sáng'], ['ImageStabilizationMode', 'Chống rung'], ['MirrorMode', 'Lật hình'], ['IRLedMode', 'Đèn hồng ngoại']];
function readImage(a) {
  const levels = [], modes = [];
  for (const [k, label] of LEVELS) { const v = num(a[k]), r = String(a[k + 'Range'] || '').split(',').map(Number); if (a['Support_' + (PARENT[k] || k)] !== 'True' || v === null || v < 0 || !(r[1] > r[0])) continue; levels.push({ k, label, v, min: r[0], max: r[1] }); }
  for (const [k, label, o] of MODES) { const list = String(a[o || k + 'Options'] || '').split(',').filter((x) => x && x !== 'Not Supported'); if (a['Support_' + k] === 'True' && a[k] !== undefined && list.length) modes.push({ k, label, v: a[k], list }); }
  return { levels, modes };
}
const getImage = (d, ch) => exclusive(async () => readImage((await getFile(d, 'ImageIPC', ch)).root.attrs));
const setImage = (d, chs, set) => exclusive(async () => {
  const b = newBatch(d, 'hình ảnh'), results = [];
  for (const ch of chs) try {
    const g = await getFile(d, 'ImageIPC', ch), can = readImage(g.root.attrs), want = {};
    for (const [k, v] of Object.entries(set)) {
      const l = can.levels.find((x) => x.k === k), m = can.modes.find((x) => x.k === k);
      if (l && typeof v === 'number' && v >= l.min && v <= l.max) { if (v !== l.v) want[k] = String(v); } else if (m && m.list.includes(v)) { if (v !== m.v) want[k] = v; } else throw new Error('Camera không hỗ trợ mục ' + ((LEVELS.concat(MODES).find((x) => x[0] === k) || [])[1] || k));
    }
    if (Object.keys(want).length) { Object.assign(g.root.attrs, want); await b.save(g, (n) => Object.keys(want).filter((k) => (isNaN(want[k]) ? n.root.attrs[k] !== want[k] : Math.abs(n.root.attrs[k] - want[k]) > 1))); }
    results.push({ ch, ok: true });
  } catch (e) { results.push({ ch, error: e.message }); }
  return { results };
});

// ---------- tên kênh, chữ trên hình, ghi hình trên đầu ghi ----------
const YES = (v) => (v ? 'True' : 'False');
const setChannels = (d, chs, o) => exclusive(async () => {
  const b = newBatch(d, 'kênh và ghi hình'), ids = new Set(chs.map((c) => String(c - 1))), pick = (p) => all(p, 'Channel').filter((c) => ids.has(c.attrs.ID));
  if (o.title !== undefined || o.stamp !== undefined || o.hideTitle !== undefined) {
    const title = o.title === undefined ? undefined : makeTitle(String(o.title).replace(/[\0-\x1f]/g, '').trim().slice(0, 20)); if (title === makeTitle('')) throw new Error('Tên kênh không được để trống'); if (title && chs.length > 1) throw new Error('Mỗi lần chỉ đổi tên một kênh');
    const put = (r, check) => { const bad = []; for (const c of pick(r)) for (const [a, k, v, label] of [[c.attrs, 'Title', title, 'tên kênh'], [c.attrs, 'HideTitle', o.hideTitle === undefined ? undefined : YES(o.hideTitle), 'hiện tên'], [(kid(c, 'Timestamp') || { attrs: {} }).attrs, 'Enable', o.stamp === undefined ? undefined : YES(o.stamp), 'hiện giờ']]) if (v !== undefined) { if (!check) a[k] = v; else if (k === 'Title' ? readTitle(a[k]) !== readTitle(v) : a[k] !== v) bad.push(label); } return [...new Set(bad)]; };
    const g = await getFile(d, 'channels'); put(g.root, false); await b.save(g, (n) => put(n.root, true));
  }
  if (o.conti !== undefined || o.audio !== undefined) {
    const put = (r, check) => { const bad = []; for (const s of all(r, 'Scheme')) for (const c of pick(s)) for (const [k, v, label] of [['Enable', o.conti, 'ghi liên tục'], ['Audio', o.audio, 'ghi âm thanh']]) if (v !== undefined) { const a = kid(c, 'Conti').attrs; if (!check) a[k] = YES(v); else if (a[k] !== YES(v)) bad.push(label); } return [...new Set(bad)]; };
    const g = await getFile(d, 'schemes'); put(g.root, false); await b.save(g, (n) => put(n.root, true));
  }
  return { results: chs.map((ch) => ({ ch, ok: true })) };
});
// shift: số giây lệch so với giờ máy tính, 0 là đúng bằng giờ máy tính.
const setClock = (d, shift = 0) => exclusive(async () => {
  const now = () => Math.round(Date.now() / 1000) + shift, r = kid(kid(parse(await command(d, `<SetDateTime Time="${now()}"/>`)), 'DVR'), 'SetDateTimeResponse'); if (!r || !good(r.attrs.Return)) throw new Error('Đầu ghi từ chối đổi giờ');
  await sleep(800); const t = kid(kid(parse(await command(d, '<GetDateTime/>')), 'DVR'), 'GetDateTimeResponse'); if (!t || Math.abs(+t.attrs.Time - now()) > 5) throw new Error('Đã gửi nhưng giờ đầu ghi chưa đổi'); return {};
});
// Đồng hồ bên trong từng camera. Đầu ghi không cho đọc lại giờ này, chỉ biết lệnh có được nhận hay không.
const setCamClock = (d, chs, shift = 0) => exclusive(async () => {
  const results = [];
  for (const ch of chs) try {
    const r = kid(kid(parse(await command(d, `<IPC_SystemRequest CH="${ch - 1}" CMD="SetDateTime" DateTime="${Math.round(Date.now() / 1000) + shift}" TZ="0"/>`)), 'DVR'), 'IPC_SystemRequestResponse');
    if (!r || !good(r.attrs.Return)) throw new Error('Camera không nhận lệnh đặt giờ'); results.push({ ch, ok: true });
  } catch (e) { results.push({ ch, error: e.message }); }
  return { results };
});
// IP của chính đầu ghi. Trả { host } là địa chỉ đầu ghi đang trả lời sau khi đổi.
const setDvrNet = (d, w) => exclusive(async () => {
  const same = checkNet(w), g = await getFile(d, 'service'), on = (n) => (kid(g.root, n) || { attrs: {} }).attrs.Enable === 'True', s = all(g.root, 'Static').find((x) => x.attrs.Type !== 'LAN');
  if (!s || on('DHCP') || on('PPPoE')) throw new Error('Đầu ghi không dùng IP tĩnh, hãy chuyển sang IP tĩnh trên màn hình đầu ghi trước'); const a = s.attrs, old = { ip: a.IP, mask: a.Mask, gw: a.Gateway, dns: a.DNS }, moved = w.ip !== old.ip;
  if (old.ip !== d.host) throw new Error('CamView đang kết nối qua một địa chỉ khác với IP của đầu ghi, hãy kết nối thẳng trong mạng nội bộ rồi thử lại');
  if (!same(old.ip)) throw new Error('IP mới khác mạng với IP cũ. Đầu ghi sẽ mất mọi camera và CamView mất đầu ghi, nên chưa đổi gì');
  if (['ip', 'mask', 'gw', 'dns'].every((k) => w[k] === old[k])) return { host: d.host };
  if (moved) { const cams = all((await getFile(d, 'cams')).root, 'Cam'); if (cams.some((c) => c.attrs.Flag === 'True' && c.attrs.IP === w.ip)) throw new Error(`IP ${w.ip} là của một camera`); if (await ping(w.ip)) throw new Error(`IP ${w.ip} đang có thiết bị khác dùng`); }
  const b = newBatch(d, 'IP đầu ghi', { undone: true }); await b.keep(g); Object.assign(a, { IP: w.ip, Mask: w.mask, Gateway: w.gw, DNS: w.dns }); let refused = '', stored = false;
  try { await send(d, 'service', 0, HEAD + write(g.dvr)); } catch (e) { refused = e.message; } // đổi IP ngay thì có thể không kịp trả lời
  const look = async (host) => { const x = all((await getFile({ ...d, host }, 'service')).root, 'Static').find((k) => k.attrs.Type !== 'LAN').attrs; return x.IP === w.ip && x.Mask === w.mask && x.Gateway === w.gw && x.DNS === w.dns; };
  for (let i = 0; i < 15; i++) { await sleep(WAIT); if (!moved || (await ping(w.ip))) try { if (await look(w.ip)) return { host: w.ip }; } catch {} if (moved && i > 5 && (await ping(old.ip))) try { if ((stored = await look(old.ip))) break; } catch {} }
  if (stored) return { host: old.ip, note: `Đầu ghi đã lưu IP ${w.ip} nhưng vẫn đang chạy ở ${old.ip}. Hãy khởi động lại đầu ghi, rồi kết nối lại bằng IP mới.` };
  throw new Error(`Không thấy đầu ghi nhận cấu hình mạng mới. ${moved && (await ping(old.ip)) ? 'Đầu ghi vẫn ở ' + old.ip + '.' : 'Hãy xem mục Mạng trên màn hình đầu ghi.'} ${refused}`.trim());
});
const setNtp = (d, on, server) => exclusive(async () => {
  if (on && !/^[A-Za-z0-9](?:[\w.-]{0,62})$/.test(server)) throw new Error('Máy chủ giờ không hợp lệ');
  const b = newBatch(d, 'giờ tự động'), g = await getFile(d, 'service'), n = kid(g.root, 'NTP'); if (!n) throw new Error('Đầu ghi không có mục giờ tự động');
  n.attrs.Enable = YES(on); if (server) n.attrs.Server = server; await b.save(g, (x) => { const a = kid(x.root, 'NTP').attrs; return a.Enable === YES(on) && (!server || a.Server === server) ? [] : ['giờ tự động']; }); return {};
});

// ---------- IP của camera ----------
const ipNum = (s) => (/^(\d{1,3})(\.\d{1,3}){3}$/.test(s || '') && s.split('.').every((x) => +x < 256) ? s.split('.').reduce((a, x) => a * 256 + +x, 0) : null);
const readNet = (g) => { const s = kid(g.root, 'Static').attrs, h = (kid(g.root, 'DHCP') || { attrs: {} }).attrs; return { ip: s.IP || h.IP || '', mask: s.Mask || '', gw: s.Gateway || '', dns: s.DNS || '', dhcp: h.Enable === 'True' }; };
const alive = (ip) => new Promise((ok) => execFile(path.join(process.env.SystemRoot || 'C:/Windows', 'System32/ping.exe'), ['-n', '1', '-w', '800', ip], { windowsHide: true }, (e, o) => ok(/TTL=/i.test(String(o)))));
const FAKE = process.env.CAMVIEW_FAKE_PING; // chỉ dùng khi chạy thử với đầu ghi giả
const ping = FAKE ? async (ip) => (await (await fetch(FAKE + ip)).text()) === '1' : alive;
function checkNet(w) {
  const ip = ipNum(w.ip), m = ipNum(w.mask), gw = ipNum(w.gw), inv = m === null ? 0 : 2 ** 32 - 1 - m;
  if (ip === null) throw new Error('Địa chỉ IP không hợp lệ'); if (m === null || !inv || (inv & (inv + 1)) !== 0) throw new Error('Mặt nạ mạng không hợp lệ'); if (gw === null) throw new Error('Cổng mạng (gateway) không hợp lệ'); if (w.dns && ipNum(w.dns) === null) throw new Error('DNS không hợp lệ');
  const size = inv + 1, net = (x) => Math.floor(x / size); if (ip % size === 0 || ip % size === inv) throw new Error('Địa chỉ IP này không dùng được cho thiết bị'); if (net(ip) !== net(gw)) throw new Error('IP và gateway không cùng mạng'); if (ip === gw) throw new Error('IP trùng với gateway');
  return (other) => net(ipNum(other) ?? -1) === net(ip);
}
const setNetwork = (d, ch, w, isUndo) => exclusive(async () => {
  const same = checkNet(w), g = await getFile(d, 'NetworkIPC', ch), old = readNet(g), moved = w.ip !== old.ip;
  if (old.dhcp) throw new Error('Camera đang nhận IP tự động (DHCP), hãy chuyển sang IP tĩnh trên camera trước');
  if (ipNum(d.host) !== null && !same(d.host)) throw new Error('IP mới không cùng mạng với đầu ghi nên đầu ghi sẽ mất camera này');
  const cam = async () => { const c = all((await getFile(d, 'channels')).root, 'Channel').find((x) => +x.attrs.ID === ch - 1), f = await getFile(d, 'cams'); return { f, me: all(f.root, 'Cam')[+c.attrs.Cameraset], list: all(f.root, 'Cam') }; };
  const before = await cam(); if (!before.me || before.me.attrs.IP !== old.ip) throw new Error('Danh sách camera trên đầu ghi không khớp với kênh này, chưa đổi gì');
  if (moved) {
    if (w.ip === d.host || before.list.some((c) => c !== before.me && c.attrs.Flag === 'True' && c.attrs.IP === w.ip)) throw new Error(`IP ${w.ip} đã có trong danh sách của đầu ghi`);
    if (!(await ping(old.ip))) throw new Error('Máy tính này không thấy camera ở IP hiện tại nên không kiểm tra được, chưa đổi gì'); if (await ping(w.ip)) throw new Error(`IP ${w.ip} đang có thiết bị khác dùng`);
  }
  const b = newBatch(d, 'IP của camera ' + ch, isUndo ? undefined : { net: { ch, ...old } }); Object.assign(kid(g.root, 'Static').attrs, { IP: w.ip, Mask: w.mask, Gateway: w.gw, DNS: w.dns });
  if (!moved) { await b.save(g, (n) => { const r = readNet(n); return ['ip', 'mask', 'gw', 'dns'].filter((k) => r[k] !== w[k]); }); return {}; }
  await b.keep(g); await b.keep(before.f); let refused = '';
  // Camera đổi IP ngay nên có thể không kịp trả lời; kết quả thật là camera có xuất hiện ở IP mới hay không.
  try { await send(d, 'NetworkIPC', ch, HEAD + write(g.dvr)); } catch (e) { refused = e.message; }
  let up = false; for (let i = 0; i < 20 && !up; i++) { await sleep(WAIT); up = await ping(w.ip); }
  if (!up) throw new Error(`Camera không xuất hiện ở ${w.ip}. ${(await ping(old.ip)) ? 'Camera vẫn ở IP cũ.' : 'Camera cũng không còn ở IP cũ, hãy kiểm tra nguồn và dây mạng của camera.'} ${refused}`.trim());
  const now = await cam(); if (now.me && now.me.attrs.IP === old.ip) { now.me.attrs.IP = w.ip; await send(d, 'cams', 0, HEAD + write(now.f.dvr)); }
  for (let i = 0; i < 25; i++) {
    await sleep(WAIT); try { const c = all(kid(kid(parse(await command(d, '<GetIPCamInfo/>')), 'DVR'), 'GetIPCamInfoResponse'), 'IPCAM').find((x) => +x.attrs.CH === ch - 1); if (c && c.attrs.UUID === w.ip && /^[1-9]/.test(c.attrs.Resolution)) return {}; } catch {}
  }
  return { note: `Camera đã ở ${w.ip} nhưng đầu ghi chưa nhận lại hình. Chờ thêm 1-2 phút rồi bấm Đọc lại; nếu vẫn chưa có hình, bấm Hoàn tác lần lưu.` };
});
// Tên cho nhiều kênh trong một lần ghi.
const setTitles = (d, names) => exclusive(async () => {
  const want = new Map(Object.entries(names).map(([ch, t]) => [String(ch - 1), String(t).replace(/[\0-\x1f]/g, '').trim().slice(0, 20)])); if (!want.size || [...want.values()].some((t) => !t)) throw new Error('Tên camera không được để trống');
  const g = await getFile(d, 'channels'), pick = (r) => all(r, 'Channel').filter((c) => want.has(c.attrs.ID)); for (const c of pick(g.root)) c.attrs.Title = makeTitle(want.get(c.attrs.ID));
  await newBatch(d, 'tên camera').save(g, (n) => pick(n.root).filter((c) => readTitle(c.attrs.Title) !== want.get(c.attrs.ID)).map((c) => 'tên kênh ' + (+c.attrs.ID + 1))); return {};
});

// ---------- hoàn tác ----------
function readBatch(d) { for (const b of batches().reverse()) try { const i = JSON.parse(fs.readFileSync(path.join(DIRS.root, b, 'info.json'), 'utf8')); if (i.host === d.host && (i.port || d.httpPort) === d.httpPort && !i.undone) return { ...i, id: b }; } catch {} return null; }
const lastUndo = (d) => { const b = readBatch(d); return b && { id: b.id, what: b.what, n: b.files.length }; };
const markUndone = (id) => { const p = path.join(DIRS.root, id, 'info.json'); fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), undone: true })); };
const readBackup = async (id, f) => { const t = fs.readFileSync(path.join(DIRS.root, id, f.name), 'utf8'); return f.name.endsWith('.khoa') ? vault.open(t) : t; };
async function undo(d, id) {
  const b = readBatch(d); if (!b || b.id !== id) throw new Error('Không còn bản sao lưu này');
  // Trả IP cũ phải làm lại đúng trình tự đổi IP, không thể chỉ chép tệp cũ.
  if (b.net) { const { ch, ip, mask, gw, dns } = b.net, r = await setNetwork(d, ch, { ip, mask, gw, dns }, true); for (const x of batches()) if (x >= id) try { markUndone(x); } catch {} return r; }
  return undoFiles(d, id, b);
}
// Hoàn tác không được đụng tới mật khẩu admin, và tệp system có kèm một bản danh sách tài khoản.
async function keepLogin(d, file, xml) {
  if (file !== 'account' && file !== 'system') return xml; const now = (await getFile(d, 'account')).root, doc = parse(xml), dvr = kid(doc, 'DVR'), root = dvr.kids.find((k) => k.name);
  const swap = (p, name, n) => { const i = p.kids.findIndex((k) => k.name === name); if (i >= 0 && n) p.kids[i] = n; };
  if (file === 'account') swap(root, 'Admin', kid(now, 'Admin')); else swap(root, 'Account', now); return HEAD + write(dvr);
}
const undoFiles = (d, id, b) => exclusive(async () => {
  const errs = [];
  for (const f of [...b.files].reverse()) try { await send(d, f.file, f.ch, await keepLogin(d, f.file, (await readBackup(id, f)).replace(/^<\?xml[^>]*\?>\s*/, HEAD))); } catch (e) { errs.push((f.ch ? 'Camera ' + f.ch + ': ' : '') + e.message); }
  if (errs.length) throw new Error('Chưa hoàn tác hết. ' + errs.join('; '));
  markUndone(id); return {};
});
const sendFile = (d, g) => send(d, g.file, g.ch, HEAD + write(g.dvr));
module.exports = { checkNet, ping, getFile, sendFile, newBatch, exclusive, kid, all, good, YES, readTitle, makeTitle, lastUndo, setBackupDir, overview, liveInfo, titles, getImage, setStreams, setImage, setChannels, setClock, setCamClock, setNtp, setNetwork, setDvrNet, setTitles, undo };
