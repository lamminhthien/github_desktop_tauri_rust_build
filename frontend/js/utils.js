import { el } from './dom.js';

const { invoke } = window.__TAURI__.core;

function openFolderDialog(title) {
  return window.__TAURI__.dialog.open({
    directory: true,
    multiple: false,
    title,
  });
}

function openUrlInBrowser(url) {
  if (window.__TAURI__.opener && window.__TAURI__.opener.openUrl) {
    return window.__TAURI__.opener.openUrl(url);
  }
  window.open(url, '_blank');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
}

function parseRustError(err) {
  const raw = typeof err === 'string' ? err : (err && err.message) || String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.message === 'string') {
      return parsed;
    }
  } catch {}
  return { message: raw, hasConflicts: false, operation: null };
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 0.1;

function clampZoom(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1.0;
  return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, num)) * 100) / 100;
}

export { ZOOM_STEP, clampZoom, escapeHtml, invoke, openFolderDialog, openUrlInBrowser, parseRustError, showToast };
