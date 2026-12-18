'use strict';
// View tự xếp: mỗi view là một lưới vuông n × n, mỗi camera chiếm một khối { c, x, y, w, h } trên lưới.
// Camera của mọi đầu ghi dùng chung một dãy số nên trộn được trong cùng một view.
const MAXN = 8;
const curView = () => pref.views.find((v) => v.id === pref.view) || null;
const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const reading = (items) => [...items].sort((a, b) => a.y - b.y || a.x - b.x);
function freeSpot(items, n, w, h) {
  for (let y = 0; y + h <= n; y++) for (let x = 0; x + w <= n; x++) { const b = { x, y, w, h }; if (!items.some((i) => hits(i, b))) return b; }
  return null;
}
// Xếp lại từ đầu theo thứ tự đọc. Không đủ chỗ thì trả null.
function pack(items, n) {
  const out = []; for (const i of items) { const s = freeSpot(out, n, Math.min(n, i.w), Math.min(n, i.h)); if (!s) return null; out.push({ c: i.c, ...s }); } return out;
}
// Các view cũ bị xếp lệch vì khi lưới nở, ô đã thêm trước đó giữ nguyên tọa độ.
// Chỉ tự sửa view khớp chính xác với cách xếp cũ; không đụng vào view người dùng đã kéo thả.
function repairLegacyOrder() {
  const legacy = (cams) => {
    let n = 2, items = [];
    for (const c of cams) { let s = freeSpot(items, n, 1, 1); while (!s && n < MAXN) { n++; s = freeSpot(items, n, 1, 1); } if (!s) return null; items.push({ c, ...s }); }
    return { n, items };
  };
  let changed = false;
  for (const v of pref.views) {
    if (!v.items.length || v.items.some((i) => (i.w || 1) !== 1 || (i.h || 1) !== 1)) continue;
    const cams = v.items.map((i) => i.c).sort((a, b) => a - b), old = legacy(cams);
    if (!old || old.n !== v.n || old.items.some((a) => { const b = v.items.find((i) => i.c === a.c); return !b || a.x !== b.x || a.y !== b.y; })) continue;
    const fixed = pack(cams.map((c) => ({ c, w: 1, h: 1 })), v.n);
    if (fixed) { v.items = fixed; changed = true; }
  }
  if (changed) savePref();
}
setTimeout(repairLegacyOrder, 0);
// Đặt một camera vào khối box; camera bị chiếm chỗ được dời sang chỗ trống, thu nhỏ nếu cần. Không đủ chỗ thì trả null.
function settle(items, n, c, box) {
  const w = Math.min(n, box.w), h = Math.min(n, box.h), me = { c, w, h, x: Math.min(box.x, n - w), y: Math.min(box.y, n - h) }, others = items.filter((i) => i.c !== c), out = [me, ...others.filter((i) => !hits(i, me))];
  for (const i of reading(others.filter((o) => hits(o, me)))) { const s = freeSpot(out, n, i.w, i.h) || freeSpot(out, n, 1, 1); if (!s) return null; out.push({ c: i.c, ...s }); }
  return out;
}
// Không vẽ lại danh sách khi đang kéo: mất phần tử nguồn thì trình duyệt bỏ dở thao tác kéo.
let dragging = false, redrawCams = false; const later = (fn) => setTimeout(fn, 0);
document.addEventListener('dragstart', () => (dragging = true)); document.addEventListener('pointerdown', (e) => { if (e.target.closest('#cams')) dragging = true; }, true); for (const k of ['pointerup', 'dragend', 'drop']) document.addEventListener(k, () => later(() => { dragging = false; if (redrawCams) { redrawCams = false; drawCams(); } }), true);
const saveView = () => { savePref(); layout(); drawCams(); };

function dropCam(c, to) { // to: { c } là ô đang có camera, { x, y } là ô trống
  const v = curView(); if (!v) return swap(c, to.c);
  if (!allCams().includes(c) || c === to.c) return; const me = v.items.find((i) => i.c === c);
  if (to.c) {
    const t = v.items.find((i) => i.c === to.c); if (!t) return;
    if (me) [me.c, t.c] = [t.c, me.c]; else { toast(`Đã thay ${fullName(t.c)} bằng ${fullName(c)}`); t.c = c; }
  } else {
    const r = settle(v.items, v.n, c, { x: to.x, y: to.y, w: me ? me.w : 1, h: me ? me.h : 1 }) || settle(v.items, v.n, c, { x: to.x, y: to.y, w: 1, h: 1 }); if (r) v.items = r;
  }
  saveView();
}
function addCams(list) {
  const v = curView(), fresh = [...new Set(list)].filter((c) => allCams().includes(c) && !v.items.some((i) => i.c === c)); let left = 0;
  for (const c of fresh) {
    let s = freeSpot(v.items, v.n, 1, 1);
    if (s) { v.items.push({ c, ...s }); continue; }
    const ordered = [...reading(v.items), { c, w: 1, h: 1 }]; let n = v.n, items = null;
    while (!items && n < MAXN) items = pack(ordered, ++n);
    if (items) { v.n = n; v.items = items; } else left++;
  }
  if (left) toast(`View đã đầy, còn ${left} camera chưa thêm được`); saveView();
}
function takeOut(c) { const v = curView(); if (!v) return; v.items = v.items.filter((i) => i.c !== c); if (solo === c) solo = 0; saveView(); }
function gridTo(k) { // đổi cỡ lưới của view đang mở
  const v = curView(), list = reading(v.items); let n, items;
  if (BIG[k]) { n = LAYOUTS[k][0]; const i = Math.max(0, list.findIndex((x) => x.c === selected)), first = list.splice(i, 1); items = pack([...first.map((x) => ({ c: x.c, w: BIG[k], h: BIG[k] })), ...list.map((x) => ({ c: x.c, w: 1, h: 1 }))], n); }
  else { n = Math.sqrt(+k); items = list.every((i) => i.x + i.w <= n && i.y + i.h <= n) ? v.items : pack(list, n) || pack(list.map((i) => ({ c: i.c, w: 1, h: 1 })), n); }
  if (!items) return toast(`View này có ${v.items.length} camera, cần lưới lớn hơn`); v.n = n; v.items = items; solo = 0; saveView();
}

// Kéo góc dưới bên phải để đổi cỡ ô.
function sizer(tile) {
  const h = el('div', 'sizer'); h.title = 'Kéo để đổi cỡ ô'; h.onclick = h.ondblclick = (e) => e.stopPropagation(); let ghost = null, box = null;
  h.onpointerdown = (e) => {
    const v = curView(), i = v && v.items.find((x) => x.c === tile.ch); if (!i || e.button) return; e.stopPropagation(); tile.sizing = true; tile.root.draggable = false; h.setPointerCapture(e.pointerId);
    ghost = el('div', 'ghost'); box = { ...i }; ghost.style.gridArea = area(box); $('#grid').append(ghost);
  };
  h.onpointermove = (e) => {
    if (!ghost) return; const v = curView(), g = $('#grid').getBoundingClientRect(), span = (p, from, size) => Math.max(1, Math.min(v.n - from, Math.round((p / size) * v.n - from)));
    box.w = span(e.clientX - g.left, box.x, g.width); box.h = span(e.clientY - g.top, box.y, g.height); ghost.style.gridArea = area(box);
  };
  const end = (ok) => {
    if (!ghost) return; ghost.remove(); ghost = null; tile.sizing = false; tile.root.draggable = true; if (!ok) return;
    const v = curView(), r = settle(v.items, v.n, tile.ch, box); if (r) v.items = r; else toast('Không còn chỗ trống cho các ô khác, hãy chọn lưới lớn hơn'); saveView();
  };
  h.onpointerup = () => end(true); h.onpointercancel = () => end(false); return h;
}
const area = (i) => `${i.y + 1} / ${i.x + 1} / span ${i.h} / span ${i.w}`;
function dropZone(node, to) {
  node.ondragover = (e) => { e.preventDefault(); node.classList.add('drop'); }; node.ondragleave = () => node.classList.remove('drop');
  node.ondrop = (e) => { e.preventDefault(); node.classList.remove('drop'); const c = +e.dataTransfer.getData('text/plain'); if (c) later(() => dropCam(c, to())); };
}
function emptyCells(v) {
  const out = []; for (let y = 0; y < v.n; y++) for (let x = 0; x < v.n; x++) {
    if (v.items.some((i) => hits(i, { x, y, w: 1, h: 1 }))) continue;
    const c = el('div', 'cell', out.length || v.items.length ? '' : 'Kéo camera từ danh sách bên trái vào đây'); c.style.gridArea = area({ x, y, w: 1, h: 1 }); dropZone(c, () => ({ x, y })); out.push(c);
  }
  return out;
}

// ---------- thanh chọn view ----------
function openView(id) { pref.view = id; solo = 0; page = 0; saveView(); drawViews(); }
function drawViews() {
  const box = $('#views'); if (box.querySelector('input')) return; box.replaceChildren();
  for (const v of [{ id: 0, name: 'Tất cả camera' }, ...pref.views]) {
    const b = el('button', 'tab', v.name); b.setAttribute('aria-pressed', v.id === (curView() ? pref.view : 0)); b.onclick = () => openView(v.id); if (v.id) { b.ondblclick = () => nameView(v); b.title = 'Bấm đúp để đổi tên'; } box.append(b);
    // Kéo camera tới tên view để đưa vào view đó.
    if (v.id) { b.ondragover = (e) => { e.preventDefault(); b.classList.add('drop'); }; b.ondragleave = () => b.classList.remove('drop'); b.ondrop = (e) => { e.preventDefault(); b.classList.remove('drop'); const c = +e.dataTransfer.getData('text/plain'); if (c) later(() => { openView(v.id); addCams([c]); }); }; }
    if (v.id && v.id === pref.view) box.append(icon('edit', 'Đổi tên view', () => nameView(v)), icon('del', 'Xoá view', () => { if (!confirm(`Xoá view "${v.name}"? Camera và bản ghi không bị ảnh hưởng.`)) return; pref.views = pref.views.filter((x) => x !== v); openView(0); }));
  }
  const add = el('button', 'tab', '+ View mới'); add.onclick = () => { const id = Math.max(0, ...pref.views.map((v) => v.id)) + 1, v = { id, name: 'View ' + id, n: 2, items: [] }; pref.views.push(v); openView(id); nameView(v); }; box.append(add);
}
function nameView(v) {
  const b = [...$('#views').querySelectorAll('.tab')][pref.views.indexOf(v) + 1], i = el('input'); i.value = v.name; i.maxLength = 30; i.setAttribute('aria-label', 'Tên view'); b.replaceWith(i); i.focus(); i.select(); let done = false;
  const end = (ok) => { if (done) return; done = true; if (ok && i.value.trim()) v.name = i.value.trim(); i.remove(); savePref(); drawViews(); };
  i.onblur = () => end(true); i.onkeydown = (e) => { if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); };
}
