'use strict';
// Trang Cấu hình, phần Đầu ghi: ổ cứng, tài khoản, hệ thống.
const D = { data: null, user: null, old: null };
const bytesText = (b) => (b >= 1e12 ? `${(b / 1e12).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} TB` : `${(b / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} GB`);
const mkButton = (text, fn, cls) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
const mkInput = (value, type = 'text') => { const i = el('input'); i.type = type; i.value = value; i.spellcheck = false; i.autocomplete = type === 'password' ? 'new-password' : 'off'; return i; };
const dropdown = (list, v) => { const s = el('select'); for (const [k, t] of list) s.append(opt(k, t)); s.value = v; return s; };
const tick = (text, on) => { const l = el('label', 'check'), i = el('input'); i.type = 'checkbox'; i.checked = on; l.append(i, text); l.box = i; return l; };
const perDay = () => (C.data ? C.data.channels.filter((c) => c.conti).reduce((a, c) => a + c.kbps, 0) * 1000 * 86400 / 8 : 0);

function setMode(m) {
  C.mode = m; $('#config').classList.toggle('dvr', m === 'dvr'); for (const b of $('#cMode').children) b.setAttribute('aria-pressed', b.dataset.mode === m);
  if (m === 'dvr') { stopPreview(); if (!D.data && !C.busy) loadDvr(); else drawDvrPage(); } else if (C.data) drawConfig(); else if (!C.busy) loadConfig();
}
async function loadDvr(keepNote) {
  if (C.busy) return; setBusy(true, 'Đang đọc từ đầu ghi…'); if (!keepNote) flag('');
  try { if (!C.data) C.data = await getJson('/api/config'); D.data = await getJson('/api/dvr'); C.data.undo = D.data.undo; } catch (e) { flag(e.message); }
  setBusy(false); if (view === 'config' && C.mode === 'dvr') { drawConfig(); drawDvrPage(); }
}
function mkSection(title) { const s = el('section'); s.append(el('h2', '', title)); return s; }
function drawDvrPage() { const d = D.data, p = $('#dPane'); if (!d) return p.replaceChildren(); p.replaceChildren(drawDisks(d), drawUsers(d), drawSystem(d)); }

// ---------- ổ cứng ----------
function drawDisks(d) {
  const s = mkSection('Ổ cứng'); if (!d.disks.length) { s.append(el('p', 'hint', d.diskError || 'Đầu ghi không báo ổ cứng nào.')); return s; }
  for (const x of d.disks) {
    const box = el('div', 'disk'), used = x.cap - x.free, bar = el('div', 'usage'), fill = el('i'); fill.style.width = `${Math.min(100, used / x.cap * 100)}%`; bar.append(fill); bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', `Đã dùng ${bytesText(used)} trên ${bytesText(x.cap)}`);
    const state = x.error ? `Báo lỗi (mã ${x.error})` : { Record: 'Đang ghi', Idle: 'Đang nghỉ', Error: 'Lỗi' }[x.status] || x.status;
    box.append(el('strong', '', `Ổ ${x.num}: ${x.model}`), el('span', x.error || x.status === 'Error' ? 'bad' : 'dim', state), bar, el('p', 'wide', `Đã dùng ${bytesText(used)} trên ${bytesText(x.cap)}, còn trống ${bytesText(x.free)}.` + (!x.flag ? '' : x.flag === 'OVWR' ? ' Ổ gần đầy là bình thường: đầu ghi xóa bản ghi cũ nhất để ghi tiếp.' : ' Khi ổ đầy, đầu ghi sẽ ngừng ghi hình.')));
    const h = x.smart; if (h) {
      const worn = (h.moved || 0) + (h.pending || 0) + (h.lost || 0), parts = []; if (h.temp) parts.push(`Nhiệt độ ${h.temp}°C`); if (h.hours) parts.push(`đã chạy ${h.hours.toLocaleString('vi-VN')} giờ (khoảng ${(h.hours / 8766).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} năm)`); parts.push(worn ? `${worn} sector hỏng hoặc nghi hỏng` : 'không có sector hỏng');
      box.append(el('p', worn || h.temp >= 55 ? 'wide bad' : 'wide', parts.join(', ') + '.'));
      if (worn) box.append(el('p', 'wide bad', 'Nên thay ổ này sớm và tải các đoạn quan trọng về máy.')); else if (h.hours > 43800) box.append(el('p', 'wide warn', 'Ổ đã chạy hơn 5 năm. Chưa thấy lỗi, nhưng nên chuẩn bị ổ thay thế.'));
    }
    const m = dropdown([['OVWR', 'Ghi đè bản cũ nhất'], ['WR', 'Dừng ghi'], ...(['OVWR', 'WR'].includes(x.flag) ? [] : [[x.flag, x.flag === 'RDONLY' ? 'Chỉ đọc' : x.flag]])], x.flag);
    m.onchange = () => { const low = x.free < x.cap * 0.05; if (m.value === 'WR' && !confirm(`Khi ổ ${x.num} đầy, đầu ghi sẽ DỪNG GHI HÌNH.` + (low ? ` Ổ chỉ còn trống ${bytesText(x.free)} nên có thể dừng rất sớm.` : '') + ' Vẫn đổi?')) { m.value = x.flag; return; } run('dvrdisk', { id: x.id, flag: m.value }, 'Đang đổi chế độ ghi…', 'Đã đổi, đọc lại thấy khớp'); };
    if (x.flag) box.append(field('Khi ổ đầy', m)); s.append(box);
  }
  const day = perDay(), cap = d.disks.reduce((a, x) => a + x.cap, 0); if (day) s.append(el('p', '', C.data.measured === false ? `Với bitrate đang cài đặt, đầu ghi ghi nhiều nhất khoảng ${bytesText(day)} mỗi ngày, lưu được ít nhất khoảng ${Math.max(1, Math.round(cap / day))} ngày. Muốn lưu lâu hơn, giảm khung hình/giây hoặc bitrate ở phần Camera.` : `Với bitrate đang đo, đầu ghi ghi khoảng ${bytesText(day)} mỗi ngày, lưu được khoảng ${Math.max(1, Math.round(cap / day))} ngày. Đây là số đo lúc này; giờ làm việc có nhiều chuyển động nên thực tế thường ít hơn. Muốn lưu lâu hơn, giảm khung hình/giây hoặc mức bitrate ở phần Camera.`));
  if (d.brand) return s; const o = el('p', 'row'), t = el('span', '', D.old ? `Bản ghi cũ nhất: khoảng ${new Date(D.old.at * 1000).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}${D.old.more ? ' hoặc cũ hơn' : ''}` : ''); o.append(mkButton('Tìm bản ghi cũ nhất', findOldest), t); s.append(o); return s;
}
async function findOldest() {
  if (C.busy) return; setBusy(true, 'Đang tìm bản ghi cũ nhất, có thể mất 1 phút…'); flag('');
  try { const r = await post('dvroldest', { dev: C.dev }); D.old = r; } catch (e) { flag(e.message); } setBusy(false); drawDvrPage(); setBusy(false);
}

// ---------- tài khoản ----------
const RIGHT = [['login', 'Đăng nhập'], ['live', 'Xem trực tiếp'], ['playback', 'Xem lại'], ['backup', 'Tải bản ghi'], ['ptz', 'Quay quét'], ['config', 'Đổi cấu hình'], ['system', 'Hệ thống']];
const seen = (mask) => C.data.channels.filter((c) => Math.floor(mask / 2 ** (c.ch - 1)) % 2 === 1);
function drawUsers(d) {
  if (d.brand) return drawBrandUsers(d);
  const s = mkSection('Tài khoản'); if (!d.users) { s.append(el('p', 'hint', 'Tài khoản đang dùng không được xem danh sách này.')); return s; }
  const list = el('div', 'users'), row = (name, text, key, act) => { const r = el('div', 'user' + (D.user === key ? ' on' : '')); r.append(el('strong', '', name), el('span', 'dim', text), mkButton(D.user === key ? 'Đóng' : act, () => { D.user = D.user === key ? null : key; drawDvrPage(); })); list.append(r); if (D.user === key) list.append(key === 'admin' ? adminForm() : userForm(d.users.find((u) => u.id === key))); };
  if (d.admin) row('admin', 'Toàn quyền', 'admin', 'Đổi mật khẩu');
  for (const u of d.users.filter((x) => x.on)) { const n = seen(u.remote.channels).length; row(u.name, (u.remote.login ? `Xem qua mạng ${n} camera` : 'Không được xem qua mạng') + (u.remote.config || u.local.config ? ', được đổi cấu hình' : ''), u.id, 'Sửa'); }
  const free = d.users.find((x) => !x.on); s.append(list); if (free && D.user !== free.id) s.append(mkButton('Thêm tài khoản', () => { D.user = free.id; drawDvrPage(); })); else if (free) list.append(userForm(free)); else s.append(el('p', 'hint', 'Đã dùng hết số tài khoản của đầu ghi.')); return s;
}
// Dahua, Hikvision: quyền theo nhóm có sẵn của đầu ghi.
function drawBrandUsers(d) {
  const s = mkSection('Tài khoản'); if (!d.users) { s.append(el('p', 'hint', 'Tài khoản đang dùng không được xem danh sách này.')); return s; }
  const list = el('div', 'users'), label = (g) => (d.groups.find((x) => x[0] === g) || [0, { admin: 'Quản trị', Administrator: 'Quản trị' }[g] || g])[1], toggle = (k) => { D.user = D.user === k ? null : k; drawDvrPage(); };
  for (const u of d.users) {
    const mine = u.name === d.me, r = el('div', 'user' + (D.user === u.id ? ' on' : '')); r.append(el('strong', '', u.name), el('span', 'dim', label(u.group) + (mine ? ', CamView đang dùng' : u.fixed ? ', có sẵn trong đầu ghi' : '')));
    if (mine || !u.fixed) r.append(mkButton(D.user === u.id ? 'Đóng' : mine ? 'Đổi mật khẩu' : 'Sửa', () => toggle(u.id))); list.append(r); if (D.user === u.id) list.append(mine ? adminForm(u.name) : brandUserForm(d, u, label));
  }
  s.append(list); if (D.user === 'new') list.append(brandUserForm(d, null, label)); else s.append(mkButton('Thêm tài khoản', () => toggle('new')));
  s.append(el('p', 'hint', 'Muốn giới hạn từng camera cho một tài khoản, hãy đặt trên trang web hoặc màn hình của đầu ghi.')); return s;
}
function brandUserForm(d, u, label) {
  const f = el('form', 'uform'), name = mkInput(u ? u.name : ''), p1 = mkInput('', 'password'), p2 = mkInput('', 'password'), g = dropdown([...d.groups, ...(u && !d.groups.some((x) => x[0] === u.group) ? [[u.group, label(u.group)]] : [])], u ? u.group : d.groups[0][0]); name.maxLength = p1.maxLength = p2.maxLength = 16; name.disabled = !!u; if (u) name.dataset.off = '1';
  f.append(field('Tên đăng nhập', name), field('Mật khẩu', p1, (u ? 'Để trống nếu giữ mật khẩu cũ. ' : '') + '8 đến 16 ký tự, có cả chữ và số'), field('Nhập lại', p2), field('Nhóm quyền', g)); const bar = el('p', 'row'), done = (ok) => { if (ok) { D.user = null; drawDvrPage(); } };
  bar.append(el('button', 'primary', u ? 'Lưu tài khoản' : 'Tạo tài khoản')); if (u) bar.append(mkButton('Xoá tài khoản', () => { if (confirm(`Xoá tài khoản ${u.name}? Việc này không hoàn tác được.`)) run('dvruser', { uid: u.id, remove: true }, 'Đang xoá…', 'Đã xoá tài khoản').then(done); })); f.append(bar);
  f.onsubmit = (e) => { e.preventDefault(); if (p1.value !== p2.value) return toast('Hai lần nhập mật khẩu không giống nhau'); if (g.value === 'admin' && (!u || u.group !== 'admin') && !confirm('Nhóm Quản trị được đổi mọi cấu hình của đầu ghi. Tiếp tục?')) return; run('dvruser', { uid: u ? u.id : '', name: name.value.trim(), pass: p1.value, group: g.value }, 'Đang lưu tài khoản…', 'Đã lưu tài khoản').then(done); }; return f;
}
function userForm(u) {
  const f = el('form', 'uform'), fresh = !u.on, name = mkInput(fresh ? '' : u.name), p1 = mkInput('', 'password'), p2 = mkInput('', 'password'); name.maxLength = 16; p1.maxLength = p2.maxLength = 16;
  const start = fresh ? { channels: 0, login: true, live: true, playback: true, backup: false, ptz: false, config: false, system: false } : null, now = { remote: start || u.remote, local: start || u.local };
  f.append(field('Tên đăng nhập', name), field('Mật khẩu', p1, fresh ? '4 đến 16 chữ không dấu và số' : 'Để trống nếu giữ mật khẩu cũ'), field('Nhập lại', p2));
  // Một danh sách camera cho cả hai nơi, trừ khi đầu ghi đang để khác nhau.
  const apart = now.remote.channels !== now.local.channels, cams = {};
  const pickCams = (key, title) => { const b = el('fieldset'), g = el('div', 'ticks'); b.append(el('legend', '', title)); cams[key] = C.data.channels.map((c) => { const t = tick(`${c.ch}. ${cfgName(c.ch)}`, Math.floor(now[key].channels / 2 ** (c.ch - 1)) % 2 === 1); t.ch = c.ch; g.append(t); return t; }); const every = mkButton('Chọn tất cả', () => { const on = cams[key].some((t) => !t.box.checked); for (const t of cams[key]) t.box.checked = on; }, 'act'); b.append(g, every); f.append(b); };
  if (apart) { pickCams('remote', 'Camera xem qua mạng (CamView, điện thoại)'); pickCams('local', 'Camera xem trên màn hình đầu ghi'); } else { pickCams('remote', 'Camera được xem'); cams.local = cams.remote; }
  const marks = {}, b = el('fieldset'), t = el('table', 'rights'), head = el('tr'); b.append(el('legend', '', 'Quyền')); head.append(el('th'), el('th', '', 'Qua mạng'), el('th', '', 'Tại đầu ghi')); t.append(head);
  for (const [k, label] of RIGHT) { const tr = el('tr'); tr.append(el('td', '', label)); for (const w of ['remote', 'local']) { const i = el('input'), td = el('td'); i.type = 'checkbox'; i.checked = now[w][k]; i.setAttribute('aria-label', `${label}, ${w === 'remote' ? 'qua mạng' : 'tại đầu ghi'}`); (marks[w] ??= {})[k] = i; td.append(i); tr.append(td); } t.append(tr); }
  b.append(t); f.append(b); const bar = el('p', 'row'), save = (on) => {
    if (p1.value !== p2.value) return toast('Hai lần nhập mật khẩu không giống nhau'); const body = { id: u.id, on, name: name.value.trim(), pass: p1.value };
    for (const w of ['remote', 'local']) { const old = now[w].channels, known = C.data.channels.reduce((a, c) => a + 2 ** (c.ch - 1), 0), keep = fresh ? 0 : Math.floor(old / (known + 1)) * (known + 1); body[w] = { channels: keep + cams[w].filter((x) => x.box.checked).reduce((a, x) => a + 2 ** (x.ch - 1), 0), ...Object.fromEntries(RIGHT.map(([k]) => [k, marks[w][k].checked])) }; }
    if (on && !cams.remote.some((x) => x.box.checked) && !cams.local.some((x) => x.box.checked)) return toast('Hãy chọn ít nhất một camera');
    if (on && (marks.remote.config.checked || marks.remote.system.checked || marks.local.config.checked || marks.local.system.checked) && !confirm(`${body.name} sẽ được đổi cấu hình hoặc hệ thống của đầu ghi. Tiếp tục?`)) return;
    run('dvruser', body, 'Đang lưu tài khoản…', on ? 'Đã lưu tài khoản' : 'Đã khóa tài khoản').then((ok) => { if (ok) { D.user = null; drawDvrPage(); } });
  };
  const go = el('button', 'primary', fresh ? 'Tạo tài khoản' : 'Lưu tài khoản'); bar.append(go); if (!fresh) bar.append(mkButton('Khóa tài khoản', () => { if (confirm(`Khóa ${u.name}? Người này sẽ không đăng nhập được nữa.`)) save(false); })); f.append(bar); f.onsubmit = (e) => { e.preventDefault(); save(true); }; return f;
}
function adminForm(who = 'admin') { const strict = !!(D.data && D.data.brand);
  const f = el('form', 'uform'), o = mkInput('', 'password'), a = mkInput('', 'password'), b = mkInput('', 'password'); o.autocomplete = 'current-password'; a.maxLength = b.maxLength = 16;
  f.append(field('Mật khẩu hiện tại', o), field('Mật khẩu mới', a, strict ? '8 đến 16 ký tự, có cả chữ và số' : '4 đến 16 chữ không dấu và số'), field('Nhập lại', b), el('p', 'hint', `Điện thoại và phần mềm khác đang dùng ${who} sẽ phải nhập mật khẩu mới. Hãy ghi lại mật khẩu: việc này không hoàn tác được.`));
  const go = el('button', 'primary', 'Đổi mật khẩu ' + who), bar = el('p', 'row'); bar.append(go); f.append(bar);
  f.onsubmit = (e) => { e.preventDefault(); if (a.value !== b.value) return toast('Hai lần nhập mật khẩu mới không giống nhau'); if (confirm(`Đổi mật khẩu ${who} của đầu ghi?`)) run('dvradmin', { old: o.value, pass: a.value }, 'Đang đổi mật khẩu…', 'Đã đổi mật khẩu ' + who).then((ok) => { if (ok) { D.user = null; drawDvrPage(); } }); }; return f;
}

// ---------- hệ thống ----------
function drawSystem(d) {
  const s = mkSection('Hệ thống'), n = mkInput(d.name), f = el('form', 'uform plain'), bar = el('p', 'row'); n.maxLength = d.brand ? 32 : 20; f.append(field('Tên đầu ghi', n)); bar.append(el('button', '', 'Lưu tên')); f.append(bar);
  f.onsubmit = (e) => { e.preventDefault(); if (n.value.trim() === d.name) return toast('Chưa có gì thay đổi'); run('dvrname', { name: n.value }, 'Đang lưu tên…', 'Đã lưu, đọc lại thấy khớp'); }; s.append(f);
  if (d.net && !d.net.dhcp) {
    const nf = el('form', 'uform plain'), i = {}, nb = el('p', 'row'); for (const [k, label] of [['ip', 'Địa chỉ IP'], ['mask', 'Mặt nạ mạng'], ['gw', 'Gateway'], ['dns', 'DNS']]) { i[k] = mkInput(d.net[k]); i[k].inputMode = 'decimal'; nf.append(field(label, i[k])); } nb.append(el('button', '', 'Lưu mạng đầu ghi')); nf.append(nb);
    nf.onsubmit = (e) => { e.preventDefault(); const w = Object.fromEntries(Object.entries(i).map(([k, x]) => [k, x.value.trim()])); if (Object.keys(w).every((k) => w[k] === d.net[k])) return toast('Chưa có gì thay đổi'); const go = w.ip !== d.net.ip ? `Đổi IP đầu ghi từ ${d.net.ip} sang ${w.ip}? Hình sẽ mất khoảng 1 phút. Điện thoại và phần mềm khác phải nhập IP mới; nếu có xem từ xa, phải sửa mở cổng trên modem.` : 'Đổi cấu hình mạng của đầu ghi?'; if (confirm(go)) run('dvrnet', w, 'Đang đổi mạng đầu ghi, có thể mất 1 phút…', 'Đã đổi, đầu ghi trả lời ở địa chỉ mới'); };
    s.append(nf, el('p', 'hint', `Cổng web ${d.net.web || 'không rõ'}, cổng RTSP ${d.net.rtsp || '?'}. IP mới phải cùng mạng với IP cũ. Không có Hoàn tác cho mục này: muốn quay lại thì nhập IP cũ rồi lưu.`));
  } else if (d.net) { const t = el('dl'); for (const [k, v] of [['Địa chỉ IP', d.net.ip + (d.net.dhcp ? ' (tự động)' : '')], ['Mặt nạ mạng', d.net.mask], ['Gateway', d.net.gw], ['DNS', d.net.dns], ['Cổng web', d.net.web], ['Cổng RTSP', d.net.rtsp]]) t.append(el('dt', '', k), el('dd', '', v || 'Không có')); s.append(t, el('p', 'hint', 'Đầu ghi đang nhận IP tự động. Hãy chuyển sang IP tĩnh trên màn hình đầu ghi nếu muốn sửa ở đây.')); }
  const r = el('p', 'row'); r.append(mkButton('Khởi động lại đầu ghi', () => { if (confirm('Khởi động lại đầu ghi? Mọi camera ngừng ghi hình và mất hình khoảng 2 đến 3 phút.')) run('dvrreboot', {}, 'Đang gửi lệnh…', 'Đầu ghi đang khởi động lại, chờ 2 đến 3 phút rồi bấm Đọc lại', true); })); s.append(r); return s;
}
for (const b of $('#cMode').children) b.onclick = () => { if (!C.busy) setMode(b.dataset.mode); };
