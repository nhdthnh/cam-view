'use strict';
// Bảng điều khiển bên phải màn hình trực tiếp: quay quét, điểm nhớ, tuần tra, nghe và nói. Cuối tệp: đăng nhập và tài khoản người xem.
const PADS = [['ul', '↖', 'Lên trái'], ['up', '↑', 'Lên'], ['ur', '↗', 'Lên phải'], ['left', '←', 'Trái'], null, ['right', '→', 'Phải'], ['dl', '↙', 'Xuống trái'], ['down', '↓', 'Xuống'], ['dr', '↘', 'Xuống phải']];
const P = { ch: 0, key: '', info: null, error: '', ask: 0 }, patrols = new Map();
const section = (title, ...kids) => { const f = el('fieldset'); f.append(el('legend', '', title), ...kids); return f; };

// ---------- giữ nút để quay ----------
function holdButton(b, down, up) {
  let on = false; const start = (e) => { if (on || b.disabled) return; on = true; b.classList.add('held'); down(e); }, end = () => { if (!on) return; on = false; b.classList.remove('held'); up(); };
  b.type = 'button'; b.onpointerdown = (e) => { if (e.button) return; b.setPointerCapture(e.pointerId); start(e); }; b.onpointerup = b.onpointercancel = b.onlostpointercapture = b.onblur = end; b.oncontextmenu = (e) => e.preventDefault();
  b.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); start(e); } }; b.onkeyup = (e) => { if (e.key === ' ' || e.key === 'Enter') end(); }; addEventListener('blur', end); b.release = () => { end(); removeEventListener('blur', end); }; return b;
}
function moveButton(act, text, title) {
  const b = el('button', '', text); b.title = title + ' (giữ để quay)'; b.setAttribute('aria-label', title); let t = null; const ch = P.ch;
  return holdButton(b, () => { if (patrols.has(ch)) return stopPatrol(ch); const go = () => post('ptz', { ch, act, speed: pref.ptzSpeed || 4 }).catch(() => { clearInterval(t); }); go(); t = setInterval(go, 1500); }, () => { clearInterval(t); post('ptz', { ch, act: 'stop' }).catch(() => {}); });
}

// ---------- tuần tra: CamView lần lượt gọi các điểm nhớ ----------
function stopPatrol(ch) { const p = patrols.get(ch); if (!p) return; clearInterval(p); patrols.delete(ch); if (P.ch === ch) drawPanel(); }
function startPatrol(ch, list, secs) { let i = 0; const go = () => post('ptzpreset', { ch, op: 'go', n: list[i++ % list.length] }).catch(() => stopPatrol(ch)); patrols.set(ch, setInterval(go, secs * 1000)); go(); drawPanel(); }

// ---------- nói ----------
let talkNow = null;
async function talkStart(ch, show) {
  const t = (talkNow = { ch }); show('Đang mở…'); const end = (text) => { if (t.over) return; t.over = true; if (talkNow === t) talkNow = null; if (t.ws) t.ws.close(); if (t.mic) for (const x of t.mic.getTracks()) x.stop(); if (t.ctx) t.ctx.close(); if (gain) gain.gain.value = volume(); show('', text); }; t.end = end;
  try {
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch((e) => { throw new Error(e.name === 'NotFoundError' ? 'Máy tính này không có micro' : 'Chưa được phép dùng micro. Hãy cho phép trong cửa sổ hỏi của trình duyệt.'); });
    t.mic = mic; if (t.over) return mic.getTracks().forEach((x) => x.stop()); t.ctx = new AudioContext({ sampleRate: 8000 }); await t.ctx.audioWorklet.addModule('/mic.js'); if (t.over) return;
    t.ws = new WebSocket(`ws://${location.host}/ws/talk?ch=${ch}`); t.ws.onclose = () => end('Đường nói đã đóng');
    t.ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.error) return end(m.error); if (!m.ready) return; if (gain) gain.gain.value = 0; const n = new AudioWorkletNode(t.ctx, 'mic'); n.port.onmessage = (x) => { if (t.ws.readyState === 1 && t.ws.bufferedAmount < 16000) t.ws.send(x.data); }; t.ctx.createMediaStreamSource(mic).connect(n); show('Đang nói, thả ra để dừng'); };
  } catch (e) { end(e.message); }
}
const volume = () => pref.volume ?? 1;
// Thanh kéo âm lượng dùng chung: kéo ở đâu thì mọi thanh khác cùng chạy theo.
function setVolume(x) { pref.volume = x; savePref(); if (gain && !talkNow) gain.gain.value = x; for (const v of document.querySelectorAll('input.vol')) if (+v.value !== x) v.value = x; }
function volSlider() {
  const v = el('input', 'vol'); v.type = 'range'; v.min = 0; v.max = 2; v.step = 0.05; v.value = volume(); v.title = 'Âm lượng'; v.setAttribute('aria-label', 'Âm lượng'); v.draggable = false;
  v.oninput = () => setVolume(+v.value); v.onclick = v.ondblclick = (e) => e.stopPropagation(); v.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); setVolume(Math.min(2, Math.max(0, Math.round((volume() + (e.deltaY < 0 ? 0.1 : -0.1)) * 20) / 20))); }, { passive: false });
  v.ondragstart = (e) => { e.preventDefault(); e.stopPropagation(); }; v.onpointerdown = (e) => e.stopPropagation(); return v;
}
$('#dVol').replaceWith(Object.assign(volSlider(), { id: 'dVol', hidden: true }));

// ---------- vẽ bảng ----------
function panelSync() { // gọi mỗi khi đổi camera đang chọn hoặc trạng thái đầu ghi
  const ch = selected, d = ch && devOf(ch), open = !!pref.panel && view === 'live'; $('#panel').hidden = !open; $('#panelBtn').setAttribute('aria-pressed', !!pref.panel); if (!open) { P.key = ''; dropPanel(); return; }
  $('#panel').classList.toggle('mini', !!pref.panelMini); const t = tiles.get(ch), key = [!!pref.panelMini, ch, d && d.status, d && d.ptz, d && d.talk, can('ptz'), can('talk'), can('sound')].join(); if (key === P.key) { const w = $('#pWho'); if (w && d) w.textContent = fullName(ch); panelSound(t); return; }
  P.key = key; P.ch = ch; P.info = null; P.error = ''; const n = ++P.ask; drawPanel();
  if (!pref.panelMini && d && d.ptz && d.status === 'ready' && can('ptz')) setTimeout(async () => { if (n !== P.ask) return; let r = null, error = ''; try { r = await quiet('ptzinfo', { ch }); } catch (e) { error = e.message; } if (n === P.ask) { P.info = r; P.error = error; drawPanel(); } }, 400);
}
async function quiet(name, data) { const r = await fetch('/api/' + name, { method: 'POST', body: JSON.stringify(data) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; }
function dropPanel() { for (const b of $('#panel').querySelectorAll('button')) if (b.release) b.release(); $('#panel').replaceChildren(); }
function panelSound(t) { const b = $('#pListen'); if (!b) return; const has = !!(t && t.cfg && t.cfg.audio); b.disabled = !has; b.setAttribute('aria-pressed', soundCh === P.ch); b.textContent = soundCh === P.ch ? 'Tắt tiếng' : 'Nghe tiếng'; $('#pNoSound').hidden = has || !t || !t.cfg; }
function drawPanel() {
  const box = $('#panel'); dropPanel(); const ch = P.ch, d = ch && devOf(ch), fold = el('button', 'icon'); fold.type = 'button'; fold.id = 'pFold';
  fold.innerHTML = `<svg><use href="#i-${pref.panelMini ? 'prev' : 'next'}"/></svg>`; fold.title = pref.panelMini ? 'Mở rộng bảng điều khiển' : 'Thu gọn bảng điều khiển'; fold.setAttribute('aria-expanded', !pref.panelMini); fold.onclick = foldPanel;
  // Thu gọn: chỉ còn một dải hẹp bên phải, bấm vào là mở lại. Hình được rộng thêm.
  if (pref.panelMini) { const name = el('button', 'pname', d ? fullName(ch) : 'Điều khiển'); name.type = 'button'; name.title = 'Mở rộng bảng điều khiển'; name.onclick = foldPanel; return box.append(fold, name); }
  const top = el('div', 'phead'); box.append(top); if (!d) { top.append(el('p', 'hint', 'Chọn một camera để điều khiển.'), fold); return; }
  const who = el('h2', '', fullName(ch)); who.id = 'pWho'; top.append(who, fold); if (d.status !== 'ready') return box.append(el('p', 'hint', 'Đầu ghi chưa kết nối.')); const c = P.info && P.info.caps;
  if (can('ptz')) {
    if (!d.ptz) box.append(section('Quay quét', el('p', 'hint', 'Đầu ghi này không có đường điều khiển PTZ mà CamView biết.')));
    else if (P.error) box.append(section('Quay quét', el('p', 'hint', P.error))); else if (!c) box.append(section('Quay quét', el('p', 'hint', 'Đang hỏi camera…')));
    else if (c.blind && !c.move) box.append(section('Quay quét', el('p', 'hint', 'Đầu ghi Vantech không cho biết camera nào quay được. ' + (S.me.admin ? 'Chỉ bật cho camera có động cơ quay hoặc phóng.' : 'Hãy nhờ quản trị bật cho camera này.')), ...(S.me.admin ? [blindButton(ch, true)] : [])));
    else if (c.offer) box.append(section('Quay quét', el('p', 'hint', 'Đầu ghi không báo camera này có quay quét hoặc phóng. ' + (S.me.admin ? 'Nếu bạn chắc camera quay được thì cứ bật.' : 'Nếu camera quay được, hãy nhờ quản trị bật.')), ...(S.me.admin ? [blindButton(ch, true)] : [])));
    else if (!c.move && !c.zoom) box.append(section('Quay quét', el('p', 'hint', 'Camera không báo có quay quét hoặc phóng, nhiều khả năng là loại cố định.')));
    else {
      const kids = []; if (c.move) { const pad = el('div', 'pad'); for (const x of PADS) pad.append(x ? moveButton(...x) : el('span')); kids.push(pad); }
      const pairs = el('div', 'pairs'), pair = (name, a, b) => pairs.append(el('span', '', name), moveButton(a[0], '−', a[1]), moveButton(b[0], '+', b[1]));
      if (c.zoom) pair('Phóng', ['zout', 'Thu nhỏ'], ['zin', 'Phóng to']); if (c.focus) pair('Nét', ['fnear', 'Lấy nét gần'], ['ffar', 'Lấy nét xa']); if (c.iris) pair('Độ mở', ['iclose', 'Khép ống kính'], ['iopen', 'Mở ống kính']); kids.push(pairs);
      const s = el('input'); s.type = 'range'; s.min = 1; s.max = 8; s.value = pref.ptzSpeed || 4; s.oninput = () => { pref.ptzSpeed = +s.value; savePref(); }; const l = el('label', 'line', 'Tốc độ'); l.append(s); kids.push(l); if ((c.blind || c.forced) && S.me.admin) kids.push(blindButton(ch, false)); box.append(section('Quay quét', ...kids)); if (c.preset) drawPresets(box, ch);
    }
  }
  if (can('sound') || can('talk')) drawSound(box, ch, d);
}
function blindButton(ch, on) { const b = el('button', '', on ? 'Bật quay quét' : 'Tắt quay quét camera này'); b.type = 'button'; b.onclick = async () => { b.disabled = true; stopPatrol(ch); try { await post('ptzon', { ch, on }); P.info = await quiet('ptzinfo', { ch }); } catch {} drawPanel(); }; return b; }
function drawPresets(box, ch) {
  const blind = P.info.caps.blind;
  const saved = new Map(P.info.presets.map((p) => [p.n, p.name])), top = Math.max(blind ? 128 : 16, ...saved.keys()), s = el('select'); s.setAttribute('aria-label', 'Điểm nhớ'); for (let n = 1; n <= top; n++) { const o = el('option', '', `${n}${saved.has(n) ? '. ' + (saved.get(n) || 'đã lưu') : ''}`); o.value = n; s.append(o); } s.value = P.preset || [...saved.keys()][0] || 1; s.onchange = () => (P.preset = +s.value);
  const act = (text, op, title) => { const b = el('button', '', text); b.type = 'button'; b.title = title; b.onclick = async () => { const n = +s.value; if (op === 'del' && !confirm(`Xoá điểm nhớ ${n} của ${camName(ch)} trên đầu ghi?`)) return; if (op === 'set' && (blind || saved.has(n)) && !confirm(blind ? `Lưu hướng đang nhìn vào điểm nhớ ${n}? Nếu số này đã dùng thì hướng cũ bị thay.` : `Điểm nhớ ${n} đã có. Thay bằng hướng đang nhìn?`)) return; stopPatrol(ch); b.disabled = true; try { await post('ptzpreset', { ch, op, n }); if (op !== 'go') { toast(op === 'set' ? `Đã lưu điểm nhớ ${n}` : `Đã xoá điểm nhớ ${n}`); P.preset = n; const r = await quiet('ptzinfo', { ch }); if (P.ch === ch) { P.info = r; drawPanel(); } } } catch {} b.disabled = false; }; return b; };
  const row = el('div', 'line'); row.append(s, act('Gọi', 'go', 'Quay tới điểm nhớ này'), act('Lưu', 'set', 'Lưu hướng đang nhìn vào số này'), ...(blind ? [] : [act('Xoá', 'del', 'Xoá điểm nhớ này')])); box.append(section('Điểm nhớ', row));
  const was = (pref.patrol || {})[ch] || { list: [...saved.keys()].slice(0, 8).join(', '), secs: 10 }, on = patrols.has(ch), list = el('input'), secs = el('input'), go = el('button', '', on ? 'Dừng tuần tra' : 'Bắt đầu'); list.value = was.list; list.placeholder = '1, 2, 3'; list.setAttribute('aria-label', 'Các điểm nhớ, cách nhau bằng dấu phẩy'); secs.type = 'number'; secs.min = 3; secs.max = 600; secs.value = was.secs; list.disabled = secs.disabled = on; go.type = 'button';
  go.onclick = () => { if (on) return stopPatrol(ch); const l = list.value.split(/[^\d]+/).map(Number).filter((n) => n > 0 && n < 256), t = Math.min(600, Math.max(3, +secs.value || 10)); if (l.length < 2) return toast('Nhập ít nhất hai điểm nhớ, ví dụ 1, 2, 3'); pref.patrol = { ...pref.patrol, [ch]: { list: l.join(', '), secs: t } }; savePref(); startPatrol(ch, l, t); };
  const a = el('label', 'line', 'Điểm'); a.append(list); const b = el('label', 'line', 'Dừng mỗi điểm (giây)'); b.append(secs); box.append(section('Tuần tra', a, b, go, el('p', 'hint', 'Chạy khi CamView đang mở.')));
}
function drawSound(box, ch, d) {
  const kids = []; if (can('sound')) {
    const b = el('button'); b.id = 'pListen'; b.type = 'button'; b.onclick = () => { setSound(soundCh === ch ? 0 : ch); panelSound(tiles.get(ch)); }; const v = volSlider(); const l = el('label', 'line', 'Âm lượng'); l.append(v); const no = el('p', 'hint', 'Luồng hình này không có tiếng. Camera cần có micro và đã bật tiếng.'); no.id = 'pNoSound'; kids.push(b, l, no);
  }
  if (can('talk')) {
    if (!d.talk) kids.push(el('p', 'hint', 'CamView chưa nói được qua đầu ghi này.')); else { const b = el('button', 'talk', 'Giữ để nói'), st = el('p', 'hint'); st.setAttribute('role', 'status'); st.hidden = true; const show = (on, text) => { b.textContent = on || 'Giữ để nói'; st.hidden = !text; st.textContent = text || ''; }; holdButton(b, () => { if (talkNow) talkNow.end(); talkStart(ch, show); }, () => { if (talkNow) talkNow.end(); }); kids.push(b, st); }
  }
  box.append(section('Âm thanh', ...kids)); if (can('sound')) panelSound(tiles.get(ch));
}
function foldPanel() { pref.panelMini = !pref.panelMini; savePref(); panelSync(); layout(); for (const t of tiles.values()) t.place(); const b = $('#pFold'); if (b) b.focus(); }
$('#panelBtn').onclick = () => { pref.panel = !pref.panel; savePref(); panelSync(); layout(); for (const t of tiles.values()) t.place(); };

// ---------- mức dùng máy ----------
const gb = (n) => (n / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: n > 1e11 ? 0 : 1 });
async function machineTick() { if (document.hidden || asleep || !ready()) return; const r = await fetch('/api/machine').catch(() => null), m = r && r.ok && (await r.json()); if (m) $('#machine').textContent = [m.cpu !== null && `CPU ${m.cpu}%`, `RAM ${gb(m.ram)}/${gb(m.ramAll)} GB`, m.free && `Ổ lưu còn ${gb(m.free)} GB`].filter(Boolean).join(' · '); }
setInterval(machineTick, 4000); setTimeout(machineTick, 1200);

// ---------- đăng nhập ----------
function showSignin() { closeTiles(); stopDvr(); closeConfig(); $('#app').hidden = $('#login').hidden = true; if ($('#signin').hidden) { $('#signin').hidden = false; $('#signForm').elements.name.focus(); } }
$('#signForm').onsubmit = async (e) => { e.preventDefault(); const f = e.target.elements, err = $('#signError'), b = $('#signForm button'); err.hidden = true; b.disabled = true; try { await quiet('login', { name: f.name.value, pass: f.pass.value }); location.reload(); } catch (x) { err.textContent = x.message; err.hidden = false; f.pass.select(); } b.disabled = false; };
$('#otherUser').onclick = $('#logout').onclick = async () => { await post('logout').catch(() => {}); location.reload(); };
function drawMe() { const m = S.me; for (const x of document.querySelectorAll('[data-admin]')) x.hidden = !m.admin; $('[data-view=library]').hidden = !can('playback'); $('#recAll').hidden = !can('record'); $('#panelBtn').hidden = !can('ptz') && !can('talk') && !can('sound'); $('#logout').hidden = !m.login; $('#passBtn').hidden = !m.login || m.admin; $('#logout').textContent = m.login ? `Đăng xuất ${m.name}` : ''; if ($('#panelBtn').hidden) pref.panel = false; if (view === 'library' && !can('playback') || view === 'config' && !m.admin) show('live'); }

$('#passBtn').onclick = () => {
  const f = el('form', 'uedit'), old = el('input'), pass = el('input'), err = el('p', 'uerr'), ok = el('button', 'primary', 'Đổi mật khẩu'), put = (t, i, a) => { i.type = 'password'; i.required = true; i.autocomplete = a; const l = el('label', 'f'); l.append(el('span', '', t), i); return l; }; err.hidden = true; $('#usersTitle').textContent = 'Đổi mật khẩu CamView';
  f.append(put('Mật khẩu hiện tại', old, 'current-password'), put('Mật khẩu mới, ít nhất 6 ký tự', pass, 'new-password'), err, ok); $('#usersBody').replaceChildren(f); $('#users').showModal();
  f.onsubmit = async (e) => { e.preventDefault(); err.hidden = true; try { await quiet('mypass', { old: old.value, pass: pass.value }); $('#users').close(); toast('Đã đổi mật khẩu'); } catch (x) { err.textContent = x.message; err.hidden = false; } };
};
// ---------- tài khoản người xem ----------
const RIGHTS = [['playback', 'Xem lại và tải bản ghi'], ['record', 'Ghi hình về máy'], ['ptz', 'Điều khiển quay quét'], ['sound', 'Nghe tiếng'], ['talk', 'Nói qua loa camera']];
const tickBox = (text, on, value) => { const l = el('label', 'check'), i = el('input'); i.type = 'checkbox'; i.checked = on; if (value !== undefined) i.value = value; l.append(i, text); l.box = i; return l; };
$('#usersBtn').onclick = () => { $('#users').showModal(); listUsers(); }; $('#usersClose').onclick = () => $('#users').close();
async function listUsers() {
  const box = $('#usersBody'); let list; try { const r = await fetch('/api/users'); list = await r.json(); if (!r.ok) throw new Error(list.error); } catch (e) { return box.replaceChildren(el('p', 'hint', e.message)); }
  const ul = el('ul', 'people'); for (const u of list) { const li = el('li'); li.append(el('strong', '', u.name), el('span', '', u.admin ? 'Quản trị, toàn quyền' : `Xem ${u.cams.length} camera` + RIGHTS.filter(([k]) => u.rights[k]).map(([, t]) => ', ' + t.toLowerCase()).join('')), icon('edit', 'Sửa tài khoản ' + u.name, () => editUser(u, list)), icon('del', 'Xoá tài khoản ' + u.name, async () => { if (!confirm(list.length === 1 ? `Xoá ${u.name}? Đây là tài khoản cuối cùng, CamView sẽ không hỏi đăng nhập nữa.` : `Xoá tài khoản ${u.name}?`)) return; try { await post('userremove', { name: u.name }); if (list.length === 1 || u.name === S.me.name) return location.reload(); listUsers(); } catch {} })); ul.append(li); }
  const add = el('button', 'primary', list.length ? 'Thêm tài khoản' : 'Tạo tài khoản quản trị'); add.onclick = () => editUser(null, list);
  box.replaceChildren(el('p', 'hint', list.length ? 'Mỗi người đăng nhập CamView bằng tài khoản riêng và chỉ thấy camera được cho phép.' : 'Chưa bật đăng nhập: ai mở CamView trên máy này cũng dùng được mọi thứ. Tạo tài khoản quản trị trước, sau đó thêm người xem.'), ul, add);
}
function editUser(u, list) {
  const f = el('form', 'uedit'), first = !list.length, name = el('input'), pass = el('input'), admin = tickBox('Quản trị (toàn quyền, thấy mọi camera)', first || !!(u && u.admin)), field2 = (t, i) => { const l = el('label', 'f'); l.append(el('span', '', t), i); return l; };
  name.value = u ? u.name : ''; name.maxLength = 30; name.required = true; name.autocomplete = 'off'; pass.type = 'password'; pass.autocomplete = 'new-password'; pass.placeholder = u ? 'Để trống nếu giữ nguyên' : 'Ít nhất 6 ký tự'; admin.box.disabled = first; const more = el('div', 'umore'), rights = section('Được phép', ...RIGHTS.map(([k, t]) => tickBox(t, u ? !!u.rights[k] : k === 'sound', k))), cams = section('Được xem camera');
  for (const d of S.devices) { const l = camsOf(d), g = el('div', 'ticks'), all = tickBox(devName(d), false); all.classList.add('all'); for (const c of l) g.append(tickBox(camName(c), !!u && u.cams.includes(c), c)); const boxes = () => [...g.querySelectorAll('input')], mark = () => { const n = boxes().filter((b) => b.checked).length; all.box.checked = n === l.length; all.box.indeterminate = n > 0 && n < l.length; }; all.box.onchange = () => { for (const b of boxes()) b.checked = all.box.checked; }; g.onchange = mark; mark(); cams.append(all, g); g.dataset.cams = '1'; }
  more.append(rights, cams); const sync = () => (more.hidden = admin.box.checked); admin.box.onchange = sync; sync(); const err = el('p', 'uerr'); err.hidden = true; const ok = el('button', 'primary', 'Lưu tài khoản'), no = el('button', '', 'Quay lại'), row = el('div', 'row'); no.type = 'button'; no.onclick = listUsers; row.append(ok, no);
  f.append(el('h3', '', u ? 'Sửa ' + u.name : first ? 'Tài khoản quản trị đầu tiên' : 'Tài khoản mới'), field2('Tên đăng nhập', name), field2('Mật khẩu', pass), admin, more, err, row); $('#usersBody').replaceChildren(f); name.focus();
  f.onsubmit = async (e) => { e.preventDefault(); err.hidden = true; ok.disabled = true; try { const r = await quiet('userset', { was: u && u.name, name: name.value, pass: pass.value, admin: admin.box.checked, rights: Object.fromEntries([...rights.querySelectorAll('input')].map((i) => [i.value, i.checked])), cams: [...cams.querySelectorAll('[data-cams] input:checked')].map((i) => +i.value) }); if (r.first) return location.reload(); listUsers(); } catch (x) { err.textContent = x.message; err.hidden = false; } ok.disabled = false; };
}
