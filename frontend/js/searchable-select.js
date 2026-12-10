import { el } from './dom.js';

let openPopup = null;

function closePopup() {
  if (!openPopup) return;
  openPopup.popup.remove();
  document.removeEventListener('mousedown', openPopup.onDocDown, true);
  document.removeEventListener('keydown', openPopup.onKey, true);
  window.removeEventListener('resize', closePopup);
  openPopup = null;
}

function collectItems(selectEl) {
  const items = [];
  Array.from(selectEl.children).forEach((child) => {
    if (child.tagName === 'OPTGROUP') {
      items.push({ group: child.label });
      Array.from(child.children).forEach((o) => items.push({ value: o.value, text: o.textContent }));
    } else {
      items.push({ value: child.value, text: child.textContent });
    }
  });
  return items;
}

function openFor(selectEl, btn) {
  closePopup();
  const popup = document.createElement('div');
  popup.className = 'ss-popup';
  const input = document.createElement('input');
  input.className = 'ss-filter';
  input.type = 'text';
  input.placeholder = 'Filter branches';
  input.autocomplete = 'off';
  input.spellcheck = false;
  const list = document.createElement('div');
  list.className = 'ss-list';
  popup.append(input, list);
  document.body.appendChild(popup);

  const items = collectItems(selectEl);
  let visible = [];
  let active = -1;

  const choose = (value) => {
    closePopup();
    if (selectEl.value !== value) {
      selectEl.value = value;
      selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      syncLabel(selectEl, btn);
    }
  };

  const render = () => {
    const q = input.value.trim().toLowerCase();
    list.innerHTML = '';
    visible = [];
    let pendingGroup = null;
    items.forEach((it) => {
      if (it.group !== undefined) { pendingGroup = it.group; return; }
      if (q && !it.text.toLowerCase().includes(q)) return;
      if (pendingGroup !== null) {
        const g = document.createElement('div');
        g.className = 'ss-group';
        g.textContent = pendingGroup;
        list.appendChild(g);
        pendingGroup = null;
      }
      const row = document.createElement('div');
      row.className = 'ss-row' + (it.value === selectEl.value ? ' selected' : '');
      row.textContent = it.text;
      row.title = it.text;
      row.onclick = () => choose(it.value);
      list.appendChild(row);
      visible.push({ row, value: it.value });
    });
    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'ss-empty';
      empty.textContent = 'No matching branches';
      list.appendChild(empty);
    }
    active = visible.findIndex((v) => v.value === selectEl.value);
    if (q || active < 0) active = visible.length ? 0 : -1;
    highlight(true);
  };

  const highlight = (scroll) => {
    visible.forEach((v, i) => v.row.classList.toggle('active', i === active));
    if (scroll && visible[active]) visible[active].row.scrollIntoView({ block: 'nearest' });
  };

  input.oninput = render;
  render();

  const r = btn.getBoundingClientRect();
  const width = Math.max(r.width, 300);
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
  const below = window.innerHeight - r.bottom - 12;
  const above = r.top - 12;
  const useAbove = below < 200 && above > below;
  const maxH = Math.max(160, Math.min(380, useAbove ? above : below));
  popup.style.width = width + 'px';
  popup.style.left = left + 'px';
  popup.style.maxHeight = maxH + 'px';
  if (useAbove) popup.style.bottom = window.innerHeight - r.top + 4 + 'px';
  else popup.style.top = r.bottom + 4 + 'px';
  list.style.maxHeight = maxH - 44 + 'px';

  const onDocDown = (e) => { if (!popup.contains(e.target) && !btn.contains(e.target)) closePopup(); };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closePopup(); btn.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (visible.length) { active = (active + 1) % visible.length; highlight(true); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (visible.length) { active = (active - 1 + visible.length) % visible.length; highlight(true); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (visible[active]) choose(visible[active].value); }
  };
  document.addEventListener('mousedown', onDocDown, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', closePopup);
  openPopup = { popup, onDocDown, onKey };
  input.focus();
}

function syncLabel(selectEl, btn) {
  const opt = selectEl.options[selectEl.selectedIndex];
  const text = opt ? opt.textContent : '';
  btn.querySelector('.ss-btn-label').textContent = text || 'Select branch…';
  btn.title = text || selectEl.title || '';
}

function enhance(selectEl) {
  if (!selectEl) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'git-select ss-btn';
  btn.style.cssText = selectEl.style.cssText;
  btn.innerHTML = '<span class="ss-btn-label"></span><span class="ss-caret">▾</span>';
  selectEl.style.display = 'none';
  selectEl.after(btn);
  btn.onclick = () => (openPopup ? closePopup() : openFor(selectEl, btn));
  btn.oncontextmenu = (e) => { if (selectEl.oncontextmenu) selectEl.oncontextmenu(e); };
  new MutationObserver(() => syncLabel(selectEl, btn)).observe(selectEl, { childList: true, subtree: true, attributes: true });
  selectEl.addEventListener('change', () => syncLabel(selectEl, btn));
  syncLabel(selectEl, btn);
}

[el.branchSelect, el.newBranchBase, el.rebaseTargetSelect, el.historyBranchSelect].forEach(enhance);
