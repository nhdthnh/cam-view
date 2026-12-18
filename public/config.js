'use strict';
// Trang Cấu hình: một bảng cho mọi camera, chọn một hay nhiều camera rồi sửa ở khung bên phải.
const C = { mode: 'cam', data: null, picked: new Set(), tab: 'stream', busy: false, poll: null, tile: null, img: null };
const gid = (ch) => (C.dev - 1) * 100 + ch, cfgName = (ch) => camName(gid(ch));
const resText = (r) => r.replace('X', '×'), opt = (v, t) => { const o = el('option', '', t); o.value = v; return o; };
// Kênh đã ẩn khỏi CamView cũng không hiện ở đây.
const shownChans = () => { const d = devById(C.dev), h = (d && d.hidden) || []; return C.data.channels.filter((c) => !h.includes(c.ch)); };
const pickedChans = () => shownChans().filter((c) => C.picked.has(c.ch));
const common = (list, f) => { const v = [...new Set(list.map(f))]; return v.length === 1 ? v[0] : undefined; };
const flag = (text) => { const p = $('#cNote'); p.textContent = text || ''; p.hidden = !text; };
const totalText = () => `${C.data.measured === false ? 'Tổng bitrate cài đặt' : 'Tổng bitrate luồng chính'}: ${(C.data.channels.reduce((a, c) => a + c.kbps, 0) / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} Mbps`;

async function getJson(u) { const r = await fetch(`${u}${u.includes('?') ? '&' : '?'}dev=${C.dev}`), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; }
async function loadConfig(keepNote) {
  if (C.busy) return; setBusy(true, 'Đang đọc cấu hình từ đầu ghi…'); if (!keepNote) flag('');
  try { C.data = await getJson('/api/config'); const l = shownChans(); if (!C.picked.size && l.length) C.picked.add(l[0].ch); } catch (e) { flag(e.message); }
  setBusy(false); if (view === 'config') drawConfig();
}
function setBusy(b, text) { C.busy = b; $('#cBusy').textContent = b ? text : ''; for (const x of document.querySelectorAll('#config button, #config input, #config select')) x.disabled = b || x.dataset.off === '1'; }
const streamText = (s, d) => (s ? `${resText(s.res)} · ${s.fps} hình/s · ${s.kb ? `${s.q} kbps` : `mức ${s.q}`} · ${d.codec[s.enc] || '?'} ${d.rate[s.rc] || ''}` : 'Không báo');

function drawConfig() {
  const d = C.data; if (!d) return $('#cRows').replaceChildren(); const rows = shownChans(); for (const c of C.picked) if (!rows.some((x) => x.ch === c)) C.picked.delete(c);
  $('#cRows').replaceChildren(...rows.map((c) => {
    const tr = el('tr', C.picked.has(c.ch) ? 'on' : ''), box = el('input'); box.type = 'checkbox'; box.checked = C.picked.has(c.ch); box.setAttribute('aria-label', 'Chọn ' + cfgName(c.ch));
    box.onchange = () => { if (box.checked) C.picked.add(c.ch); else C.picked.delete(c.ch); drawConfig(); };
    const td = el('td'); td.append(box); tr.append(td, el('td', 'n', c.ch), el('td', '', cfgName(c.ch)), el('td', 'n', c.ip || 'Không có'), el('td', 'n live'), el('td', 'n kbps'), el('td', 'n day'));
    if (c.error) { const e = el('td', 'bad', c.error); e.colSpan = 2; tr.append(e); } else tr.append(el('td', 'n', streamText(c.main, d)), el('td', 'n', streamText(c.sub, d)));
    tr.append(el('td', '', c.rec !== undefined ? (d.recs.find((x) => x[0] === c.rec) || [])[1] || 'Không rõ' : d.recs ? '' : c.conti ? 'Có' : 'Không')); liveCells(tr, c);
    tr.onclick = (e) => { if (e.target === box || C.busy) return; if (e.ctrlKey) { if (C.picked.has(c.ch)) C.picked.delete(c.ch); else C.picked.add(c.ch); } else C.picked = new Set([c.ch]); drawConfig(); };
    return tr;
  }));
  const n = C.picked.size; $('#cAll').checked = n === rows.length; $('#cAll').indeterminate = n > 0 && n < rows.length;
  $('#cTotal').textContent = totalText();
  const k = d.clock; $('#cClock').textContent = k === null ? 'Không đọc được giờ đầu ghi' : Math.abs(k) < 5 ? 'Giờ đầu ghi khớp với máy tính' : `Giờ đầu ghi ${k < 0 ? 'chậm' : 'nhanh'} ${Math.floor(Math.abs(k) / 60)} phút ${Math.abs(k) % 60} giây`;
  off('#cSetClock', k === null || Math.abs(k) < 5); off('#cUndo', !d.undo); $('#cUndo').title = d.undo ? `Trả lại ${d.undo.what} như trước lần lưu gần nhất` : 'Chưa có lần lưu nào';
  $('#cWho').textContent = !n ? 'Chưa chọn camera' : n === 1 ? cfgName([...C.picked][0]) : `${n} camera đang chọn`; drawForm();
}
function off(sel, b) { const x = $(sel); x.dataset.off = b ? '1' : ''; x.disabled = b || C.busy; }
function liveCells(tr, c) {
  if (C.data.measured === false) { tr.querySelector('.live').textContent = c.error ? '' : c.on === false ? 'Mất kết nối' : c.on ? 'Có tín hiệu' : ''; tr.querySelector('.kbps').textContent = c.kbps ? c.kbps.toLocaleString('vi-VN') + ' kbps' : ''; tr.querySelector('.day').textContent = c.kbps && c.conti ? (c.kbps * 0.0108).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' GB' : ''; return; }
  tr.querySelector('.live').textContent = c.res ? `${resText(c.res)} · ${c.fps.toFixed(0)} hình/s` : 'Mất kết nối'; tr.querySelector('.kbps').textContent = c.res ? c.kbps.toLocaleString('vi-VN') + ' kbps' : ''; tr.querySelector('.day').textContent = c.res && c.conti ? (c.kbps * 0.0108).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' GB' : ''; }

// ---------- khung sửa ----------
function field(label, input, hint) { const l = el('label', 'f'); l.append(el('span', '', label), input); if (hint) l.append(el('small', '', hint)); return l; }
// Giá trị chung được chọn sẵn. Khi các camera khác nhau thì để "Giữ nguyên".
function choose(key, list, value) { const s = el('select'); s.dataset.k = key; if (value === undefined) s.append(opt('', 'Khác nhau, giữ nguyên')); for (const [v, t] of list) s.append(opt(v, t)); s.value = value === undefined ? '' : String(value); s.dataset.was = s.value; return s; }
const changed = (root) => Object.fromEntries([...root.querySelectorAll('[data-k]')].filter((i) => i.value !== i.dataset.was && i.value !== '').map((i) => [i.dataset.k, i.value]));
const inAll = (lists) => (lists.length ? lists[0].filter((x) => lists.every((l) => l.includes(x))) : []);
function drawForm() {
  if (C.mode === 'dvr') return; const f = $('#cForm'), list = pickedChans(); C.img = null; for (const b of $('#cTabs').children) b.setAttribute('aria-pressed', b.dataset.tab === C.tab);
  if (C.tab !== 'image' || !list.length) stopPreview(); $('#cPreview').hidden = C.tab !== 'image' || !list.length;
  $('#cSave').textContent = C.tab === 'net' ? 'Lưu địa chỉ IP' : 'Lưu vào đầu ghi';
  f.replaceChildren(); off('#cSave', !list.length); if (!list.length) return f.append(el('p', 'hint', 'Chọn camera trong bảng. Giữ Ctrl khi bấm, hoặc đánh dấu ô vuông, để chọn nhiều camera.'));
  ({ stream: formStream, image: formImage, channel: formChannel, net: formNet })[C.tab](f, list);
}
const FAST = { 4: 1024, 5: 2048, 7: 6144 }; // kbps cho đầu ghi nhận số kbps thay vì mức
function formStream(f, list) {
  const ok = list.filter((c) => !c.error), d = C.data; if (!ok.length) { off('#cSave', true); return f.append(el('p', 'hint', 'Không đọc được luồng hình của camera đang chọn.')); }
  // Chỉ điền sẵn vào các ô bên dưới, người dùng xem lại rồi mới lưu.
  const quick = el('fieldset'), row = el('div', 'quick'); quick.append(el('legend', '', 'Chọn nhanh cho luồng chính'), row); f.append(quick);
  for (const [text, fps, q, best] of [['Nhẹ ổ cứng', 10, 4], ['Cân bằng', 15, 5], ['Nét nhất', 20, 7, true]]) { const b = el('button', '', text); b.type = 'button'; b.title = `${fps} hình/giây, ${d.kb ? 'bitrate ' + FAST[q] + ' kbps' : 'mức bitrate ' + q}${best ? ', độ phân giải cao nhất' : ''}`; b.onclick = () => { const m = f.querySelector('[data-part=main]'), put = (k, v) => { const s = m && m.querySelector(`[data-k=${k}]`); if (s && [...s.options].some((o) => o.value === String(v))) s.value = v; }; put('fps', fps); if (!d.kb) put('q', q); else { const s = m && m.querySelector('[data-k=q]'), v = s ? [...s.options].map((o) => +o.value).filter(Boolean) : []; if (v.length) put('q', v.reduce((a, x) => (Math.abs(x - FAST[q]) < Math.abs(a - FAST[q]) ? x : a))); } if (best && !list.some((c) => c.main && c.main.guess)) { const r = m && m.querySelector('[data-k=res]'); if (r) put('res', [...r.options].map((o) => o.value).filter(Boolean).sort((a, z) => z.split('X').reduce((x, y) => x * y, 1) - a.split('X').reduce((x, y) => x * y, 1))[0]); } toast('Đã điền sẵn, bấm Lưu vào đầu ghi để áp dụng'); }; row.append(b); }
  for (const [part, title] of [['main', 'Luồng chính (ghi hình, xem nét)'], ['sub', 'Luồng phụ (xem nhiều ô)']]) {
    const have = ok.filter((c) => c[part]).map((c) => c[part]), box = el('fieldset'); box.dataset.part = part; box.append(el('legend', '', title));
    if (have.length < ok.length) { box.append(el('p', 'hint', have.length ? 'Một số camera đang chọn không báo luồng này. Bỏ chọn chúng để sửa.' : 'Camera không báo luồng này nên không sửa được từ đây.')); f.append(box); continue; }
    const kb = d.kb, q = kb ? [] : [Math.max(...have.map((s) => s.qMin)), Math.min(...have.map((s) => s.qMax))], steps = kb ? inAll(have.map((s) => s.qList)) : Array.from({ length: Math.max(0, q[1] - q[0] + 1) }, (_, i) => q[0] + i);
    const rates = kb ? inAll(have.map((s) => s.fpsList)) : [...new Set([1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 18, 20, 22, 25, ...have.map((s) => s.fps)])].sort((a, b) => a - b);
    if (have.some((s) => s.guess)) box.append(el('p', 'hint', 'Đầu ghi không báo các mức camera nhận, đây là các mức thông dụng. Mức camera không nhận sẽ bị đầu ghi từ chối và giữ nguyên như cũ.'));
    box.append(
      field('Độ phân giải', choose('res', inAll(have.map((s) => s.resList)).map((r) => [r, resText(r)]), common(have, (s) => s.res))),
      field('Khung hình/giây', choose('fps', rates.map((v) => [v, v]), common(have, (s) => s.fps))),
      field(kb ? 'Bitrate (kbps)' : 'Mức bitrate', choose('q', steps.map((v) => [v, v === q[0] ? `${v} (nhẹ nhất)` : v === q[1] ? `${v} (nét nhất)` : v]), common(have, (s) => s.q))),
      field('Kiểu bitrate', choose('rc', inAll(have.map((s) => s.rcList)).map((v) => [v, { 0: 'CBR, cố định', 2: 'VBR, theo chuyển động' }[v] || d.rate[v]]), common(have, (s) => s.rc))),
      field('Chuẩn nén', choose('enc', inAll(have.map((s) => s.encList)).map((v) => [v, d.codec[v]]), common(have, (s) => s.enc))),
    ); f.append(box);
  }
  f.append(el('p', 'hint', d.kb ? 'Bitrate càng cao hình càng nét và ổ cứng càng nhanh đầy. Một số camera giới hạn bitrate theo độ phân giải; nếu đầu ghi không nhận giá trị đã chọn, CamView sẽ báo.' : 'Đầu ghi này nhận mức bitrate theo bậc, không nhận số kbps. Cột Bitrate trong bảng là số đo thật, tự cập nhật để bạn so sau khi lưu.'));
}
async function formImage(f, list) {
  const ch = list[0].ch; startPreview(ch); off('#cSave', true); f.append(el('p', 'hint', 'Đang đọc…')); const token = (C.img = {});
  let m; try { m = await getJson('/api/image?ch=' + ch); } catch (e) { m = { error: e.message }; } if (C.img !== token) return;
  f.replaceChildren(); if (m.error) return f.append(el('p', 'hint', m.error));
  for (const l of m.levels) {
    const r = el('input'); r.type = 'range'; r.min = l.min; r.max = l.max; r.step = 1; r.value = l.v; r.dataset.k = l.k; r.dataset.was = r.value; const out = el('output', '', r.value), w = el('div', 'slide'); r.oninput = () => (out.textContent = r.value); w.append(r, out); f.append(field(l.label, w));
  }
  for (const x of m.modes) f.append(field(x.label, choose(x.k, x.list.map((v) => [v, x.names ? x.names[v] : { AUTO: 'Tự động', ON: 'Ban ngày (có màu)', OFF: 'Ban đêm (đen trắng)' }[v] || v]), x.v)));
  if (!m.levels.length && !m.modes.length) return f.append(el('p', 'hint', 'Camera này không cho chỉnh hình ảnh qua đầu ghi.'));
  const b = el('button', '', 'Đặt các thanh về mức giữa'); b.type = 'button'; b.onclick = () => { for (const r of f.querySelectorAll('[type=range]')) { r.value = Math.round((+r.min + +r.max) / 2); r.oninput(); } }; if (m.levels.length) f.append(b);
  if (list.length > 1) { f.append(el('p', 'hint', `Đang hiện giá trị của ${cfgName(ch)}. Chỉ những mục bạn đổi mới được áp dụng cho ${list.length} camera.`)); const c = el('label', 'check'), i = el('input'); i.type = 'checkbox'; i.id = 'cCopy'; c.append(i, `Chép mọi mục của ${cfgName(ch)} sang các camera còn lại`); f.append(c); }
  off('#cSave', false);
}
function formChannel(f, list) {
  const names = el('fieldset'); names.append(el('legend', '', 'Tên camera')); f.append(names); // sửa tên nhiều camera trong một lần lưu
  for (const c of list) { const i = el('input'); i.value = c.title; i.maxLength = C.data.titleMax || 20; i.dataset.ch = c.ch; i.dataset.was = i.value; names.append(field('Kênh ' + c.ch, i)); }
  const yn = [['1', 'Có'], ['0', 'Không']], v = (k, inv) => { const x = common(list, (c) => c[k]); return x === undefined ? undefined : x !== !!inv ? '1' : '0'; };
  const has = (k) => list.every((c) => c[k] !== undefined), recs = C.data.recs; // mục nào đầu ghi không báo thì không hiện
  if (has('hideTitle')) f.append(field('Hiện tên kênh', choose('showTitle', yn, v('hideTitle', true)))); if (has('stamp')) f.append(field('Hiện ngày giờ', choose('stamp', yn, v('stamp'))));
  if (!recs) f.append(field('Ghi liên tục', choose('conti', yn, v('conti')))); else if (has('rec')) f.append(field('Ghi hình', choose('rec', recs, common(list, (c) => c.rec)))); if (has('audio')) f.append(field('Ghi kèm âm thanh', choose('audio', yn, v('audio'))));
}
function formNet(f, list) {
  const net = el('fieldset'); net.append(el('legend', '', 'Địa chỉ IP của camera')); f.append(net); off('#cSave', true);
  if (C.data.camNet === false) net.append(el('p', 'hint', `${list.length === 1 && list[0].ip ? `Camera đang ở ${list[0].ip}. ` : ''}Đầu ghi này không cho đổi IP camera từ CamView. Hãy đổi trên trang web của camera rồi sửa địa chỉ trong đầu ghi.`));
  else if (list.length > 1) net.append(el('p', 'hint', 'Chọn một camera để sửa IP. Mỗi lần chỉ đổi một camera để không mất hình hàng loạt.'));
  else if (!list[0].net) net.append(el('p', 'hint', 'Không đọc được cấu hình mạng của camera này.'));
  else if (list[0].net.dhcp) net.append(el('p', 'hint', `Camera đang nhận IP tự động (DHCP): ${list[0].net.ip}. Hãy chuyển sang IP tĩnh trên camera trước.`));
  else {
    for (const [k, label] of [['ip', 'Địa chỉ IP'], ['mask', 'Mặt nạ mạng'], ['gw', 'Gateway'], ['dns', 'DNS']]) { const i = el('input'); i.value = list[0].net[k]; i.dataset.k = k; i.dataset.was = i.value; i.spellcheck = false; i.inputMode = 'decimal'; net.append(field(label, i)); }
    net.append(el('p', 'hint', 'Khi đổi IP, camera mất hình khoảng 1 phút. Phần mềm kiểm tra IP mới còn trống, đổi trên camera rồi sửa địa chỉ trong đầu ghi.')); off('#cSave', false);
  }
  const t = el('fieldset'), at = el('input'); t.append(el('legend', '', 'Ngày giờ')); at.type = 'datetime-local'; at.step = 1; t.append(field('Đặt thành', at, 'Để trống là lấy giờ máy tính này'));
  const when = () => (at.value ? Math.round(new Date(at.value).getTime() / 1000) : ''), say = () => (at.value ? new Date(at.value).toLocaleString('vi-VN') : 'giờ máy tính này'), act = (text, fn) => { const b = el('button', 'act', text); b.type = 'button'; b.onclick = fn; return b; }, chs = list.map((c) => c.ch);
  t.append(act('Đặt giờ đầu ghi', () => { if (confirm(`Đặt giờ đầu ghi thành ${say()}? Giờ trên các bản ghi mới sẽ đổi theo.`)) run('cfgclock', { at: when() }, 'Đang đặt giờ…', 'Đã đặt lại giờ đầu ghi'); }));
  if (C.data.camNet !== false) t.append(act(`Đặt giờ ${list.length > 1 ? list.length + ' camera' : 'camera này'}`, () => { if (confirm(`Đặt giờ ${who(chs)} thành ${say()}?`)) run('cfgcamclock', { chs, at: when() }, 'Đang đặt giờ camera…', 'Camera đã nhận lệnh, hãy nhìn giờ trên hình để kiểm tra'); })); f.append(t);
  const p = C.data.ntp; if (!p) return; const n = el('fieldset'), on = choose('on', [['1', 'Bật'], ['0', 'Tắt']], p.on ? '1' : '0'), sv = el('input'); sv.value = p.server; sv.spellcheck = false; delete on.dataset.k;
  n.append(el('legend', '', 'Đầu ghi tự lấy giờ từ Internet'), field('Tự động', on), field('Máy chủ giờ', sv), act('Lưu giờ tự động', () => run('cfgntp', { on: on.value === '1', server: sv.value }, 'Đang lưu…', 'Đã lưu, đọc lại thấy khớp'))); f.append(n);
}
function startPreview(ch) { if (C.tile && C.tile.ch === gid(ch)) return; stopPreview(); const t = (C.tile = new Tile(gid(ch))); t.root.ondblclick = t.root.onclick = t.root.ondrop = t.root.ondragover = null; t.root.ondragstart = (e) => e.preventDefault(); t.root.querySelector('.tools').remove(); t.root.querySelector('.sizer').remove(); t.cap.textContent = cfgName(ch); $('#cPreview').replaceChildren(t.root); t.open('main'); }
function stopPreview() { if (C.tile) { C.tile.close(); C.tile.root.remove(); C.tile = null; } }

// ---------- lưu ----------
const who = (chs) => (chs.length === 1 ? cfgName(chs[0]) : `${chs.length} camera`);
async function saveForm() {
  if (C.busy || $('#cSave').disabled) return;
  const f = $('#cForm'), chs = [...C.picked].sort((a, b) => a - b); let call, body = { chs }, ask;
  if (C.tab === 'stream') {
    for (const b of f.querySelectorAll('fieldset')) { const x = changed(b); for (const k in x) if (k !== 'res') x[k] = +x[k]; if (Object.keys(x).length) body[b.dataset.part] = x; }
    if (!body.main && !body.sub) return toast('Chưa có gì thay đổi'); call = 'cfgstream'; const h265 = [body.main, body.sub].some((x) => x && x.enc === 3);
    ask = `Đổi luồng hình của ${who(chs)}? Hình và ghi hình của các camera này có thể ngắt vài giây.` + (h265 ? '\n\nH.265 nhẹ hơn, nhưng máy tính hoặc điện thoại cũ có thể không xem được.' : '');
  } else if (C.tab === 'image') {
    const copy = $('#cCopy') && $('#cCopy').checked, x = copy ? Object.fromEntries([...f.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value])) : changed(f); for (const r of f.querySelectorAll('[type=range]')) if (x[r.dataset.k] !== undefined) x[r.dataset.k] = +r.value;
    if (!Object.keys(x).length) return toast('Chưa có gì thay đổi'); call = 'cfgimage'; body.set = x; if (chs.length > 1) ask = `Đổi hình ảnh của ${who(chs)}?`;
  } else if (C.tab === 'net') {
    if (!Object.keys(changed(f)).length) return toast('Chưa có gì thay đổi'); call = 'cfgnet'; body = { ch: chs[0], ...Object.fromEntries([...f.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value.trim()])) };
    const old = C.data.channels.find((c) => c.ch === chs[0]).net; ask = body.ip === old.ip ? `Đổi cấu hình mạng của ${who(chs)}?` : `Đổi IP của ${who(chs)} từ ${old.ip} sang ${body.ip}? Camera sẽ mất hình khoảng 1 phút.`;
  } else {
    const x = changed(f), names = Object.fromEntries([...f.querySelectorAll('[data-ch]')].filter((i) => i.value !== i.dataset.was).map((i) => [i.dataset.ch, i.value.trim()])), renamed = Object.keys(names).length;
    if (Object.values(names).some((v) => !v)) return toast('Tên không được để trống'); if (!Object.keys(x).length && !renamed) return toast('Chưa có gì thay đổi');
    if (renamed) { const only = !Object.keys(x).length; if (!(await run('cfgtitles', { names }, 'Đang lưu tên…', 'Đã lưu tên, đọc lại thấy khớp', !only)) || only) return; }
    if (x.showTitle) body.hideTitle = x.showTitle === '0'; for (const k of ['stamp', 'conti', 'audio']) if (x[k]) body[k] = x[k] === '1'; if (x.rec) body.rec = x.rec; call = 'cfgchannel';
    if (body.rec && (C.data.recs.find((r) => r[0] === body.rec) || [])[1] === 'Không ghi') ask = `Ngừng ghi hình của ${who(chs)}? Đầu ghi sẽ không lưu hình các camera này nữa.`; else if (body.conti === false) ask = `Tắt ghi liên tục của ${who(chs)}? Đầu ghi sẽ không còn lưu hình liên tục cho các camera này.`; else if (chs.length > 1) ask = `Lưu thay đổi cho ${who(chs)}?`;
  }
  if (ask && !confirm(ask)) return; await run(call, body, `Đang lưu ${who(chs)}…`, 'Đã lưu, đọc lại thấy khớp');
}
async function run(call, body, text, done, more) { // more: còn lệnh nữa, chưa cần đọc lại
  if (C.busy) return false; setBusy(true, text); let note = '';
  try { const r = await post(call, { ...body, dev: C.dev }), bad = (r.results || []).filter((x) => x.error); note = [...bad.map((x) => `${cfgName(x.ch)}: ${x.error}.`), r.note || ''].filter(Boolean).join(' '); if (!note) toast(done); } catch (e) { note = e.message; }
  setBusy(false); flag(note); if (!more || note) await (C.mode === 'dvr' ? loadDvr(true) : loadConfig(true)); return !note;
}
$('#cSave').onclick = saveForm; $('#cForm').onsubmit = (e) => { e.preventDefault(); saveForm(); }; $('#cReload').onclick = () => (C.mode === 'dvr' ? loadDvr() : loadConfig());
$('#cAll').onchange = (e) => { C.picked = new Set(e.target.checked && C.data ? shownChans().map((c) => c.ch) : []); drawConfig(); };
for (const b of $('#cTabs').children) b.onclick = () => { C.tab = b.dataset.tab; if (C.data) drawForm(); };
$('#cSetClock').onclick = () => { if (confirm('Đặt giờ đầu ghi theo giờ máy tính này? Giờ trên các bản ghi mới sẽ đổi theo.')) run('cfgclock', { at: '' }, 'Đang đặt giờ…', 'Đã đặt lại giờ đầu ghi'); };
$('#cUndo').onclick = () => { const u = C.data && C.data.undo; if (u && confirm(`Trả lại ${u.what} như trước lần lưu gần nhất?`)) run('cfgundo', { id: u.id }, 'Đang hoàn tác…', 'Đã gửi lại cấu hình trước đó'); };
function openConfig() {
  closeConfig(); const list = S.devices, pick = $('#cDev'), d = devById(C.dev) || list.find((x) => x.config) || list[0]; if (C.busy) return;
  pick.replaceChildren(...list.map((x) => opt(x.id, devName(x)))); pick.value = d.id; pick.hidden = list.length < 2;
  if (C.dev !== d.id) { C.dev = d.id; C.data = null; C.picked.clear(); D.data = D.user = D.old = null; }
  $('#config').classList.toggle('none', !d.config); if (!d.config) return flag(d.status === 'ready' ? `Trang này hỗ trợ Vantech V1 (iCatch), Dahua và Hikvision. Với ${d.kind || 'đầu ghi này'}, hãy cấu hình trên trang web của đầu ghi.` : `${devName(d)} chưa kết nối.`); flag('');
  if (C.mode === 'dvr') loadDvr(); else loadConfig();
  C.poll = setInterval(async () => {
    if (C.busy || !C.data || document.hidden) return;
    try { for (const x of await getJson('/api/liveinfo')) { const i = C.data.channels.findIndex((c) => c.ch === x.ch), tr = $('#cRows').children[shownChans().findIndex((c) => c.ch === x.ch)]; if (i < 0) continue; Object.assign(C.data.channels[i], x); if (tr) liveCells(tr, C.data.channels[i]); } $('#cTotal').textContent = totalText(); } catch {}
  }, 5000);
}
function closeConfig() { clearInterval(C.poll); C.poll = null; C.img = null; stopPreview(); }
$('#cDev').onchange = (e) => { C.dev = +e.target.value; C.data = null; C.picked.clear(); D.data = D.user = D.old = null; $('#cRows').replaceChildren(); $('#dPane').replaceChildren(); $('#cForm').replaceChildren(); openConfig(); };
