import { ZOOM_STEP, clampZoom, escapeHtml, invoke, showToast } from './utils.js';
import { GITHUB_THEMES, appState } from './state.js';
import { el } from './dom.js';

// ---- Theme Management (GitHub Primer Color Schemes) ----
const systemColorSchemeMedia = window.matchMedia
  ? window.matchMedia('(prefers-color-scheme: light)')
  : null;

function resolveEffectiveTheme(themeId) {
  if (themeId === 'system') {
    return systemColorSchemeMedia && systemColorSchemeMedia.matches ? 'light' : 'dark';
  }
  const exists = GITHUB_THEMES.some((t) => t.id === themeId);
  return exists ? themeId : 'dark';
}

function getThemeMeta(themeId) {
  return GITHUB_THEMES.find((t) => t.id === themeId) || GITHUB_THEMES[1];
}

function applyTheme(themeId, { persist = false } = {}) {
  const normalized = GITHUB_THEMES.some((t) => t.id === themeId) ? themeId : 'dark';
  appState.theme = normalized;
  const effective = resolveEffectiveTheme(normalized);
  document.documentElement.dataset.theme = effective;

  try {
    localStorage.setItem('git-studio-theme', normalized);
  } catch {}

  const meta = getThemeMeta(normalized);
  if (el.themeBtnIcon) {
    el.themeBtnIcon.textContent = meta.icon;
  }
  if (el.openThemeModalBtn) {
    el.openThemeModalBtn.title = `Theme: ${meta.name} (Click to change)`;
  }
  if (el.themeActiveSummary) {
    el.themeActiveSummary.textContent =
      normalized === 'system'
        ? `Active: System (${effective === 'light' ? 'GitHub Light' : 'GitHub Dark'})`
        : `Active: ${meta.name}`;
  }
  if (el.themeModal && el.themeModal.classList.contains('open')) {
    renderThemeGrid();
  }

  if (persist) {
    invoke('set_theme', { theme: normalized }).catch(() => {});
  }
}

function renderThemeGrid() {
  if (!el.themeGrid) return;
  el.themeGrid.innerHTML = '';
  GITHUB_THEMES.forEach((t) => {
    const isActive = appState.theme === t.id;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'theme-card' + (isActive ? ' active' : '');
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', isActive ? 'true' : 'false');

    let previewHtml = '';
    if (t.split) {
      const lp = t.lightPreview;
      const dp = t.darkPreview;
      previewHtml =
        '<div class="theme-preview">' +
          '<div class="theme-preview-split">' +
            '<div class="theme-preview-half" style="background:' + lp.canvas + ';border-right:1px solid #8b949e55">' +
              '<div class="theme-preview-bar" style="width:70%;background:' + lp.accent + '"></div>' +
              '<div class="theme-preview-line" style="width:90%;background:' + lp.add + '"></div>' +
              '<div class="theme-preview-line" style="width:75%;background:' + lp.del + '"></div>' +
              '<div class="theme-preview-bar" style="width:55%;background:' + lp.rail + '"></div>' +
            '</div>' +
            '<div class="theme-preview-half" style="background:' + dp.canvas + '">' +
              '<div class="theme-preview-bar" style="width:70%;background:' + dp.accent + '"></div>' +
              '<div class="theme-preview-line" style="width:90%;background:' + dp.add + ';opacity:0.65"></div>' +
              '<div class="theme-preview-line" style="width:75%;background:' + dp.del + ';opacity:0.65"></div>' +
              '<div class="theme-preview-bar" style="width:55%;background:' + dp.rail + '"></div>' +
            '</div>' +
          '</div>' +
        '</div>';
    } else {
      const p = t.preview;
      previewHtml =
        '<div class="theme-preview" style="background:' + p.canvas + '">' +
          '<div class="theme-preview-rail" style="background:' + p.rail + '">' +
            '<div class="theme-preview-bar" style="width:85%;background:' + p.accent + '"></div>' +
            '<div class="theme-preview-bar" style="width:70%;background:' + p.bar + '"></div>' +
            '<div class="theme-preview-bar" style="width:90%;background:' + p.bar + '"></div>' +
            '<div class="theme-preview-bar" style="width:60%;background:' + p.bar + '"></div>' +
          '</div>' +
          '<div class="theme-preview-main">' +
            '<div class="theme-preview-bar" style="width:48%;background:' + p.accent + '"></div>' +
            '<div class="theme-preview-line" style="width:88%;background:' + p.add + ';opacity:0.75"></div>' +
            '<div class="theme-preview-line" style="width:72%;background:' + p.del + ';opacity:0.75"></div>' +
            '<div class="theme-preview-bar" style="width:64%;background:' + p.bar + '"></div>' +
          '</div>' +
        '</div>';
    }

    card.innerHTML =
      previewHtml +
      '<div class="theme-card-meta">' +
        '<div>' +
          '<div class="theme-card-name">' + escapeHtml(t.name) + '</div>' +
          '<div class="theme-card-sub">' + escapeHtml(t.subtitle) + '</div>' +
        '</div>' +
        '<span class="theme-card-check">✓</span>' +
      '</div>';

    card.onclick = () => {
      applyTheme(t.id, { persist: true });
      showToast(`Theme switched to ${t.name}`);
    };
    el.themeGrid.appendChild(card);
  });
}

function openThemeModal() {
  renderThemeGrid();
  applyTheme(appState.theme, { persist: false });
  el.themeModal.classList.add('open');
}

function closeThemeModal() {
  el.themeModal.classList.remove('open');
}

if (systemColorSchemeMedia) {
  const onSystemSchemeChange = () => {
    if (appState.theme === 'system') {
      applyTheme('system', { persist: false });
    }
  };
  if (systemColorSchemeMedia.addEventListener) {
    systemColorSchemeMedia.addEventListener('change', onSystemSchemeChange);
  } else if (systemColorSchemeMedia.addListener) {
    systemColorSchemeMedia.addListener(onSystemSchemeChange);
  }
}

function applyZoom(zoomValue, { persist = false, notify = false } = {}) {
  const normalized = clampZoom(zoomValue);
  appState.zoom = normalized;
  try {
    localStorage.setItem('git-studio-zoom', String(normalized));
  } catch {}

  if (persist) {
    invoke('set_zoom', { zoom: normalized }).catch(() => {});
  }
  if (notify) {
    showToast(`Zoom: ${Math.round(normalized * 100)}%`);
  }
}

function zoomIn() {
  applyZoom(appState.zoom + ZOOM_STEP, { persist: true, notify: true });
}

function zoomOut() {
  applyZoom(appState.zoom - ZOOM_STEP, { persist: true, notify: true });
}

function resetZoom() {
  applyZoom(1.0, { persist: true, notify: true });
}

export { applyTheme, applyZoom, closeThemeModal, openThemeModal, resetZoom, zoomIn, zoomOut };
