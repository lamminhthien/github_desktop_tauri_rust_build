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

// ---- Application State ----
const appState = {
  repositories: [],
  accounts: [],
  activeRepoId: null,
  defaultAccountId: null,
  oauthClientId: '',
  repoFilter: '',
  theme: localStorage.getItem('git-studio-theme') || 'dark',
  zoom: clampZoom(parseFloat(localStorage.getItem('git-studio-zoom')) || 1.0),
};

const GITHUB_THEMES = [
  {
    id: 'system',
    name: 'System (Auto)',
    subtitle: 'Syncs with macOS Light / Dark',
    icon: '🌗',
    split: true,
    lightPreview: { rail: '#eff2f5', canvas: '#ffffff', accent: '#0969da', add: '#dafbe1', del: '#ffebe9' },
    darkPreview: { rail: '#010409', canvas: '#0d1117', accent: '#1f6feb', add: '#238636', del: '#f85149' },
  },
  {
    id: 'dark',
    name: 'GitHub Dark',
    subtitle: 'Default dark theme',
    icon: '🌙',
    preview: { rail: '#010409', canvas: '#0d1117', bar: '#30363d', accent: '#1f6feb', add: '#2ea043', del: '#f85149' },
  },
  {
    id: 'light',
    name: 'GitHub Light',
    subtitle: 'Default light theme',
    icon: '☀️',
    preview: { rail: '#eff2f5', canvas: '#ffffff', bar: '#d0d7de', accent: '#0969da', add: '#1f883d', del: '#cf222e' },
  },
  {
    id: 'dark-dimmed',
    name: 'GitHub Dark Dimmed',
    subtitle: 'Softer slate dark theme',
    icon: '🌆',
    preview: { rail: '#1c2128', canvas: '#22272e', bar: '#444c56', accent: '#316dca', add: '#46954a', del: '#e5534b' },
  },
  {
    id: 'dark-high-contrast',
    name: 'Dark High Contrast',
    subtitle: 'Crisp high-contrast dark',
    icon: '🌑',
    preview: { rail: '#010409', canvas: '#0a0c10', bar: '#7a828e', accent: '#409eff', add: '#26cd4d', del: '#ff6b69' },
  },
  {
    id: 'light-high-contrast',
    name: 'Light High Contrast',
    subtitle: 'Crisp high-contrast light',
    icon: '🔆',
    preview: { rail: '#e7ecf0', canvas: '#ffffff', bar: '#20252c', accent: '#0349b4', add: '#055d20', del: '#a0111f' },
  },
  {
    id: 'dark-colorblind',
    name: 'Dark Colorblind',
    subtitle: 'Protanopia & Deuteranopia',
    icon: '👁️',
    preview: { rail: '#010409', canvas: '#0d1117', bar: '#30363d', accent: '#1f6feb', add: '#58a6ff', del: '#ec775c' },
  },
  {
    id: 'light-colorblind',
    name: 'Light Colorblind',
    subtitle: 'Protanopia & Deuteranopia',
    icon: '👁️',
    preview: { rail: '#eff2f5', canvas: '#ffffff', bar: '#d0d7de', accent: '#0969da', add: '#0969da', del: '#bc4c00' },
  },
];

const gitState = {
  repoRoot: '',
  activeTab: 'changes',
  status: null,
  credentials: null,
  branches: null,
  commits: [],
  selectedFile: null,
  selectedCommitSha: null,
  selectedCommitShas: [],
  commitSelectionAnchor: -1,
  selectedStashRef: null,
  cpModal: {
    open: false,
    commits: [],
    sourceBranch: '',
    targetBranch: '',
    filter: '',
  },
  conflictModal: {
    open: false,
    operation: 'cherry-pick',
    trackedFiles: [],
    activeConflicts: {},
    editingFile: null,
    editingContent: '',
  },
  cloneModal: {
    open: false,
    mode: 'github',
    remoteRepos: [],
    selectedRepo: null,
  },
  historyActionModal: {
    open: false,
    type: null,
    commits: [],
    onConfirm: null,
  },
  oauthPollTimer: null,
  oauthDeviceData: null,
};

function getActiveRepo() {
  return appState.repositories.find((r) => r.id === appState.activeRepoId) || null;
}

function getAccountById(id) {
  if (!id) return null;
  return appState.accounts.find((a) => a.id === id) || null;
}

// ---- DOM Elements ----
const el = {
  welcomeView: document.getElementById('welcomeView'),
  gitView: document.getElementById('gitStudioView'),
  repoList: document.getElementById('repoList'),
  repoFilterInput: document.getElementById('repoFilterInput'),
  accountsCountBadge: document.getElementById('accountsCountBadge'),
  railAccountSummary: document.getElementById('railAccountSummary'),
  addLocalRepoBtn: document.getElementById('addLocalRepoBtn'),
  openCloneModalBtn: document.getElementById('openCloneModalBtn'),
  openAccountsBtn: document.getElementById('openAccountsBtn'),
  welcomeAddRepoBtn: document.getElementById('welcomeAddRepoBtn'),
  welcomeCloneBtn: document.getElementById('welcomeCloneBtn'),
  welcomeAccountsBtn: document.getElementById('welcomeAccountsBtn'),

  // Git Studio
  repoName: document.getElementById('gitRepoName'),
  repoPath: document.getElementById('gitRepoPath'),
  branchSelect: document.getElementById('gitBranchSelect'),
  newBranchBtn: document.getElementById('gitNewBranchBtn'),
  deleteBranchBtn: document.getElementById('gitDeleteBranchBtn'),
  rebaseOpenBtn: document.getElementById('gitRebaseOpenBtn'),
  fetchBtn: document.getElementById('gitFetchBtn'),
  pullBtn: document.getElementById('gitPullBtn'),
  pushHeaderBtn: document.getElementById('gitPushHeaderBtn'),
  forcePushHeaderBtn: document.getElementById('gitForcePushHeaderBtn'),
  refreshBtn: document.getElementById('gitRefreshBtn'),
  openVsCodeBtn: document.getElementById('gitOpenVsCodeBtn'),
  openVsRustiumBtn: document.getElementById('gitOpenVsRustiumBtn'),
  openGhosttyBtn: document.getElementById('gitOpenGhosttyBtn'),
  openTerminalBtn: document.getElementById('gitOpenTerminalBtn'),
  openFinderBtn: document.getElementById('gitOpenFinderBtn'),
  openGithubBtn: document.getElementById('gitOpenGithubBtn'),
  credBar: document.getElementById('gitCredBar'),
  inProgressBar: document.getElementById('gitInProgressBar'),
  branchPanel: document.getElementById('gitBranchPanel'),
  newBranchInput: document.getElementById('gitNewBranchInput'),
  newBranchBase: document.getElementById('gitNewBranchBase'),
  createBranchConfirmBtn: document.getElementById('gitCreateBranchConfirmBtn'),
  branchPanelCancelBtn: document.getElementById('gitBranchPanelCancelBtn'),
  rebasePanel: document.getElementById('gitRebasePanel'),
  rebaseTargetSelect: document.getElementById('gitRebaseTargetSelect'),
  rebaseConfirmBtn: document.getElementById('gitRebaseConfirmBtn'),
  rebaseCancelBtn: document.getElementById('gitRebaseCancelBtn'),
  changesCount: document.getElementById('gitChangesCount'),
  stashesCount: document.getElementById('gitStashesCount'),
  tabChanges: document.getElementById('gitTabChanges'),
  tabHistory: document.getElementById('gitTabHistory'),
  tabStashes: document.getElementById('gitTabStashes'),
  changesList: document.getElementById('gitChangesList'),
  changesDiffHead: document.getElementById('gitChangesDiffHead'),
  changesDiffBody: document.getElementById('gitChangesDiffBody'),
  commitSummary: document.getElementById('gitCommitSummary'),
  commitDesc: document.getElementById('gitCommitDesc'),
  skipHuskyCheck: document.getElementById('gitSkipHuskyCheck'),
  commitBtn: document.getElementById('gitCommitBtn'),
  publishBtn: document.getElementById('gitPublishBtn'),
  forcePushBtn: document.getElementById('gitForcePushBtn'),
  changesStashAllBtn: document.getElementById('gitChangesStashAllBtn'),
  historyBranchSelect: document.getElementById('gitHistoryBranchSelect'),
  toggleSquashBtn: document.getElementById('gitToggleSquashBtn'),
  squashBox: document.getElementById('gitSquashBox'),
  squashCount: document.getElementById('gitSquashCount'),
  squashMessage: document.getElementById('gitSquashMessage'),
  squashConfirmBtn: document.getElementById('gitSquashConfirmBtn'),
  commitSelectionBar: document.getElementById('gitCommitSelectionBar'),
  commitSelectionLabel: document.getElementById('gitCommitSelectionLabel'),
  selectionCherryPickBtn: document.getElementById('gitSelectionCherryPickBtn'),
  selectionClearBtn: document.getElementById('gitSelectionClearBtn'),
  commitsList: document.getElementById('gitCommitsList'),
  historyDiffHead: document.getElementById('gitHistoryDiffHead'),
  historyDiffBody: document.getElementById('gitHistoryDiffBody'),
  stashMessage: document.getElementById('gitStashMessage'),
  stashUntracked: document.getElementById('gitStashUntracked'),
  stashAll: document.getElementById('gitStashAll'),
  stashPushBtn: document.getElementById('gitStashPushBtn'),
  stashesList: document.getElementById('gitStashesList'),
  stashDiffHead: document.getElementById('gitStashDiffHead'),
  stashDiffBody: document.getElementById('gitStashDiffBody'),

  // Cherry-pick modal
  cpModal: document.getElementById('gitCherryPickModal'),
  cpModalTitle: document.getElementById('gitCpModalTitle'),
  cpModalCloseBtn: document.getElementById('gitCpModalCloseBtn'),
  cpCommitPreview: document.getElementById('gitCpCommitPreview'),
  cpBranchFilter: document.getElementById('gitCpBranchFilter'),
  cpBranchList: document.getElementById('gitCpBranchList'),
  cpCallout: document.getElementById('gitCpCallout'),
  cpCancelBtn: document.getElementById('gitCpCancelBtn'),
  cpConfirmBtn: document.getElementById('gitCpConfirmBtn'),

  // Conflict modal
  conflictModal: document.getElementById('gitConflictModal'),
  conflictModalTitle: document.getElementById('gitConflictModalTitle'),
  conflictModalCloseBtn: document.getElementById('gitConflictModalCloseBtn'),
  conflictSummaryBar: document.getElementById('gitConflictSummaryBar'),
  conflictSummaryText: document.getElementById('gitConflictSummaryText'),
  conflictRecheckBtn: document.getElementById('gitConflictRecheckBtn'),
  conflictFilesList: document.getElementById('gitConflictFilesList'),
  inlineResolver: document.getElementById('gitInlineResolver'),
  resolverFileName: document.getElementById('gitResolverFileName'),
  resolverUseOursBtn: document.getElementById('gitResolverUseOursBtn'),
  resolverUseTheirsBtn: document.getElementById('gitResolverUseTheirsBtn'),
  resolverCloseBtn: document.getElementById('gitResolverCloseBtn'),
  resolverHunks: document.getElementById('gitResolverHunks'),
  resolverTextarea: document.getElementById('gitResolverTextarea'),
  resolverMarkerStatus: document.getElementById('gitResolverMarkerStatus'),
  resolverSaveBtn: document.getElementById('gitResolverSaveBtn'),
  conflictAbortBtn: document.getElementById('gitConflictAbortBtn'),
  conflictCloseFooterBtn: document.getElementById('gitConflictCloseFooterBtn'),
  conflictContinueBtn: document.getElementById('gitConflictContinueBtn'),

  // Accounts modal
  accountsModal: document.getElementById('accountsModal'),
  accountsModalCloseBtn: document.getElementById('accountsModalCloseBtn'),
  accountsDoneBtn: document.getElementById('accountsDoneBtn'),
  importGhCliBtn: document.getElementById('importGhCliBtn'),
  accountsList: document.getElementById('accountsList'),
  acctPatForm: document.getElementById('acctPatForm'),
  acctOauthForm: document.getElementById('acctOauthForm'),
  patHostInput: document.getElementById('patHostInput'),
  patTokenInput: document.getElementById('patTokenInput'),
  patLoginBtn: document.getElementById('patLoginBtn'),
  oauthHostInput: document.getElementById('oauthHostInput'),
  oauthClientIdInput: document.getElementById('oauthClientIdInput'),
  oauthStartBtn: document.getElementById('oauthStartBtn'),
  oauthDeviceBox: document.getElementById('oauthDeviceBox'),
  oauthUserCode: document.getElementById('oauthUserCode'),
  oauthPollStatus: document.getElementById('oauthPollStatus'),
  oauthCopyCodeBtn: document.getElementById('oauthCopyCodeBtn'),
  oauthOpenBrowserBtn: document.getElementById('oauthOpenBrowserBtn'),

  // Clone modal
  cloneModal: document.getElementById('cloneModal'),
  cloneModalCloseBtn: document.getElementById('cloneModalCloseBtn'),
  cloneCancelBtn: document.getElementById('cloneCancelBtn'),
  cloneAccountSelect: document.getElementById('cloneAccountSelect'),
  cloneManageAccountsBtn: document.getElementById('cloneManageAccountsBtn'),
  cloneTabGithub: document.getElementById('cloneTabGithub'),
  cloneTabUrl: document.getElementById('cloneTabUrl'),
  cloneRepoSearch: document.getElementById('cloneRepoSearch'),
  cloneRefreshReposBtn: document.getElementById('cloneRefreshReposBtn'),
  cloneGithubRepoList: document.getElementById('cloneGithubRepoList'),
  cloneUrlInput: document.getElementById('cloneUrlInput'),
  cloneParentDirInput: document.getElementById('cloneParentDirInput'),
  cloneBrowseDirBtn: document.getElementById('cloneBrowseDirBtn'),
  cloneFolderNameInput: document.getElementById('cloneFolderNameInput'),
  cloneConfigureIdentity: document.getElementById('cloneConfigureIdentity'),
  cloneStatusText: document.getElementById('cloneStatusText'),
  cloneConfirmBtn: document.getElementById('cloneConfirmBtn'),

  // History context menu & action modal
  commitContextMenu: document.getElementById('gitCommitContextMenu'),
  histActionModal: document.getElementById('gitHistoryActionModal'),
  histActionTitle: document.getElementById('gitHistActionTitle'),
  histActionCloseBtn: document.getElementById('gitHistActionCloseBtn'),
  histActionCommitPreview: document.getElementById('gitHistActionCommitPreview'),
  histActionFields: document.getElementById('gitHistActionFields'),
  histActionCancelBtn: document.getElementById('gitHistActionCancelBtn'),
  histActionConfirmBtn: document.getElementById('gitHistActionConfirmBtn'),

  // Delete branch warning modal
  deleteBranchModal: document.getElementById('gitDeleteBranchModal'),
  deleteBranchCloseBtn: document.getElementById('gitDeleteBranchCloseBtn'),
  deleteBranchCancelBtn: document.getElementById('gitDeleteBranchCancelBtn'),
  deleteBranchConfirmBtn: document.getElementById('gitDeleteBranchConfirmBtn'),
  deleteBranchMessage: document.getElementById('gitDeleteBranchMessage'),
  deleteBranchTargetNote: document.getElementById('gitDeleteBranchTargetNote'),
  deleteBranchForceCheck: document.getElementById('gitDeleteBranchForceCheck'),
  deleteBranchError: document.getElementById('gitDeleteBranchError'),

  // Theme / Appearance modal
  openThemeModalBtn: document.getElementById('openThemeModalBtn'),
  themeBtnIcon: document.getElementById('themeBtnIcon'),
  themeModal: document.getElementById('themeModal'),
  themeModalCloseBtn: document.getElementById('themeModalCloseBtn'),
  themeDoneBtn: document.getElementById('themeDoneBtn'),
  themeGrid: document.getElementById('themeGrid'),
  themeActiveSummary: document.getElementById('themeActiveSummary'),
};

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

// ---- App State Sync & Rail Rendering ----
function applyAppState(data) {
  appState.repositories = data.repositories || [];
  appState.accounts = data.accounts || [];
  appState.activeRepoId = data.activeRepoId || null;
  appState.defaultAccountId = data.defaultAccountId || null;
  appState.oauthClientId = data.oauthClientId || '';
  if (data.theme) {
    applyTheme(data.theme, { persist: false });
  } else {
    applyTheme(appState.theme, { persist: false });
  }
  if (typeof data.zoom === 'number') {
    applyZoom(data.zoom, { persist: false });
  } else {
    applyZoom(appState.zoom, { persist: true });
  }
  if (appState.oauthClientId && !el.oauthClientIdInput.value) {
    el.oauthClientIdInput.value = appState.oauthClientId;
  }
  renderRail();
}

function renderRail() {
  const accts = appState.accounts;
  el.accountsCountBadge.textContent = accts.length ? `${accts.length} Account${accts.length > 1 ? 's' : ''}` : 'Accounts';
  if (accts.length) {
    const def = getAccountById(appState.defaultAccountId) || accts[0];
    el.railAccountSummary.textContent = `Signed in: @${def.login}` + (accts.length > 1 ? ` (+${accts.length - 1} more)` : '');
  } else {
    el.railAccountSummary.textContent = 'No GitHub accounts signed in';
  }

  const query = (appState.repoFilter || '').trim().toLowerCase();
  const filtered = appState.repositories.filter(
    (r) => !query || r.name.toLowerCase().includes(query) || r.path.toLowerCase().includes(query)
  );

  el.repoList.innerHTML = '';
  if (!filtered.length) {
    el.repoList.innerHTML = '<div class="git-empty" style="padding:18px 8px">No repositories yet.<br/>Click <strong>Add Repo</strong> or <strong>Clone</strong>.</div>';
  } else {
    filtered.forEach((repo) => {
      const row = document.createElement('div');
      row.className = 'rail-repo-item' + (repo.id === appState.activeRepoId ? ' active' : '');
      const acct = getAccountById(repo.accountId);
      row.innerHTML =
        '<div class="rail-repo-top">' +
          '<span class="rail-repo-name"></span>' +
          '<button class="rail-repo-remove" title="Remove from list (keeps files on disk)">✕</button>' +
        '</div>' +
        '<div class="rail-repo-path"></div>' +
        (acct ? '<div class="rail-repo-acct">🔑 @' + escapeHtml(acct.login) + ' (' + escapeHtml(acct.host) + ')</div>' : '');
      row.querySelector('.rail-repo-name').textContent = repo.name;
      row.querySelector('.rail-repo-path').textContent = repo.path;
      row.querySelector('.rail-repo-path').title = repo.path;
      row.querySelector('.rail-repo-remove').onclick = async (e) => {
        e.stopPropagation();
        const updated = await invoke('remove_repository', { repoId: repo.id });
        applyAppState(updated);
        await syncActiveRepoView();
        showToast('Removed ' + repo.name + ' from list');
      };
      row.onclick = async () => {
        const updated = await invoke('set_active_repository', { repoId: repo.id });
        applyAppState(updated);
        await syncActiveRepoView();
      };
      el.repoList.appendChild(row);
    });
  }
}

async function syncActiveRepoView() {
  const active = getActiveRepo();
  if (!active) {
    el.welcomeView.style.display = 'flex';
    el.gitView.classList.remove('active');
    return;
  }
  el.welcomeView.style.display = 'none';
  el.gitView.classList.add('active');

  const changed = gitState.repoRoot !== active.path;
  gitState.repoRoot = active.path;
  if (changed) {
    gitState.selectedFile = null;
    gitState.selectedCommitSha = null;
    gitState.selectedCommitShas = [];
    gitState.commitSelectionAnchor = -1;
    gitState.selectedStashRef = null;
    switchGitTab('changes');
    el.changesDiffHead.textContent = 'Select a file to view code changes';
    el.changesDiffBody.innerHTML = '<div class="git-empty">Loading repository...</div>';
  }
  try {
    await refreshAllGit();
    if (changed) {
      el.changesDiffBody.innerHTML = '<div class="git-empty">Select a changed file on the left to inspect its diff.</div>';
    }
  } catch (err) {
    showToast('Git error: ' + parseRustError(err).message);
  }
}

async function handleAddLocalRepo() {
  try {
    const selected = await openFolderDialog('Select a local Git repository folder');
    if (!selected) return;
    const saved = await invoke('add_local_repository', { path: selected, accountId: null });
    const state = await invoke('get_app_state');
    applyAppState(state);
    await syncActiveRepoView();
    showToast('Added repository: ' + saved.name);
  } catch (err) {
    showToast('Add repo failed: ' + parseRustError(err).message);
  }
}

// ---- Create / Publish Repository ----
const repositoryUI = Object.fromEntries([
  'Modal', 'ModalTitle', 'Account', 'Name', 'ParentRow', 'Parent', 'BrowseBtn',
  'PublishRow', 'Publish', 'RemoteFields', 'Description', 'Private', 'Help',
  'Status', 'ConfirmBtn', 'CloseBtn', 'CancelBtn', 'AccountsBtn',
].map((key) => [key, document.getElementById('repository' + key)]));
let repositoryMode = 'publish';
let repositoryTarget = null;
let repositoryBusy = false;

function hasOrigin() {
  return !!gitState.credentials?.remotes?.some((remote) => remote.name === 'origin');
}

function updateRepositoryForm() {
  const creating = repositoryMode === 'create';
  const publishing = !creating || repositoryUI.Publish.checked;
  repositoryUI.ModalTitle.textContent = creating ? 'Create New Repository' : 'Publish Repository';
  repositoryUI.ParentRow.style.display = creating ? '' : 'none';
  repositoryUI.PublishRow.style.display = creating ? '' : 'none';
  repositoryUI.RemoteFields.style.display = publishing ? '' : 'none';
  repositoryUI.ConfirmBtn.textContent = creating
    ? (publishing ? 'Create & Publish Repository' : 'Create Repository')
    : 'Publish Repository';
  repositoryUI.ConfirmBtn.disabled = repositoryBusy || !appState.accounts.length;
  repositoryUI.Help.textContent = creating
    ? 'Creates a new folder on branch main with an empty initial commit, using the selected account identity.'
    : 'Creates a GitHub repository under the selected account, adds origin, and pushes the current branch. Uncommitted files are not uploaded.';
}

async function openRepositoryModal(mode) {
  if (repositoryBusy) return;
  repositoryMode = mode;
  repositoryTarget = mode === 'publish' ? getActiveRepo() : null;
  if (mode === 'publish' && (!repositoryTarget || hasOrigin())) return;
  repositoryUI.Name.value = repositoryTarget?.name || '';
  repositoryUI.Description.value = '';
  repositoryUI.Private.checked = true;
  repositoryUI.Publish.checked = true;
  repositoryUI.Status.textContent = '';
  repositoryUI.Account.innerHTML = appState.accounts.map((account) =>
    '<option value="' + escapeHtml(account.id) + '">@' + escapeHtml(account.login) +
    ' (' + escapeHtml(account.host) + ')</option>').join('');
  repositoryUI.Account.value = repositoryTarget?.accountId || appState.defaultAccountId || appState.accounts[0]?.id || '';
  if (!repositoryUI.Account.value && appState.accounts.length) {
    repositoryUI.Account.value = appState.accounts[0].id;
  }
  updateRepositoryForm();
  repositoryUI.Modal.classList.add('open');
  repositoryUI.Name.focus();
  if (mode === 'create' && !repositoryUI.Parent.value) {
    try { repositoryUI.Parent.value = await invoke('get_default_clone_dir'); } catch {}
  }
}

function closeRepositoryModal() {
  if (!repositoryBusy) repositoryUI.Modal.classList.remove('open');
}

repositoryUI.CloseBtn.onclick = closeRepositoryModal;
repositoryUI.CancelBtn.onclick = closeRepositoryModal;
repositoryUI.Modal.onclick = (event) => {
  if (event.target === repositoryUI.Modal) closeRepositoryModal();
};
repositoryUI.AccountsBtn.onclick = () => {
  closeRepositoryModal();
  openAccountsModal();
};
repositoryUI.Publish.onchange = updateRepositoryForm;
repositoryUI.BrowseBtn.onclick = async () => {
  const dir = await openFolderDialog('Choose parent folder for the new repository');
  if (dir) repositoryUI.Parent.value = dir;
};
repositoryUI.ConfirmBtn.onclick = async () => {
  if (repositoryBusy) return;
  const name = repositoryUI.Name.value.trim();
  const accountId = repositoryUI.Account.value;
  const creating = repositoryMode === 'create';
  const publishing = !creating || repositoryUI.Publish.checked;
  const description = repositoryUI.Description.value.trim();
  const isPrivate = repositoryUI.Private.checked;
  const parentDir = repositoryUI.Parent.value.trim();
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(name) || name === '.' || name === '..') {
    repositoryUI.Status.textContent = 'Use 1-100 letters, numbers, dots, hyphens or underscores for the name.';
    return;
  }
  if (!accountId || (creating && !parentDir)) {
    repositoryUI.Status.textContent = 'Select an account' + (creating ? ' and a parent folder.' : '.');
    return;
  }
  repositoryBusy = true;
  repositoryUI.Modal.querySelectorAll('input, select, button').forEach((node) => { node.disabled = true; });
  repositoryUI.Status.textContent = creating ? 'Creating local repository...' : 'Publishing to GitHub...';
  let success = false;
  try {
    if (creating) {
      repositoryTarget = await invoke('create_repository', { parentDir, name, accountId });
      repositoryMode = 'publish';
    }
    let message = 'Created local repository.';
    if (publishing) {
      repositoryUI.Status.textContent = 'Publishing to GitHub...';
      message = await invoke('publish_repository', {
        repoPath: repositoryTarget.path, accountId, name, description, private: isPrivate,
      });
    }
    success = true;
    showToast(message);
  } catch (error) {
    repositoryUI.Status.textContent = parseRustError(error).message;
  } finally {
    try {
      applyAppState(await invoke('get_app_state'));
      await syncActiveRepoView();
    } catch (error) {
      repositoryUI.Status.textContent += '\nRefresh failed: ' + parseRustError(error).message;
    }
    repositoryBusy = false;
    repositoryUI.Modal.querySelectorAll('input, select, button').forEach((node) => { node.disabled = false; });
    updateRepositoryForm();
    // A created remote is retained after a failed push; never create it twice.
    if (repositoryTarget && getActiveRepo()?.id === repositoryTarget.id && hasOrigin()) {
      repositoryUI.ConfirmBtn.disabled = true;
    }
    if (success) closeRepositoryModal();
  }
};

// ---- Multi-Account GitHub Modal ----
function openAccountsModal() {
  renderAccountsList();
  el.accountsModal.classList.add('open');
}

function closeAccountsModal() {
  stopOauthPolling();
  el.accountsModal.classList.remove('open');
}

function stopOauthPolling() {
  if (gitState.oauthPollTimer) {
    clearInterval(gitState.oauthPollTimer);
    gitState.oauthPollTimer = null;
  }
}

function renderAccountsList() {
  el.accountsList.innerHTML = '';
  if (!appState.accounts.length) {
    el.accountsList.innerHTML = '<div class="git-empty" style="padding:14px">No GitHub accounts added yet. Import from <code>gh</code> CLI or sign in below.</div>';
    return;
  }
  appState.accounts.forEach((acct) => {
    const isDefault = appState.defaultAccountId === acct.id;
    const card = document.createElement('div');
    card.className = 'acct-card';
    card.innerHTML =
      '<div class="acct-info">' +
        (acct.avatarUrl ? '<img class="acct-avatar" src="' + escapeHtml(acct.avatarUrl) + '" alt="" />' : '<div class="acct-avatar"></div>') +
        '<div style="min-width:0">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            '<strong>@' + escapeHtml(acct.login) + '</strong>' +
            '<span class="ghd-branch-pill">' + escapeHtml(acct.host) + '</span>' +
            '<span class="ghd-branch-pill">' + escapeHtml(acct.authMethod) + '</span>' +
            (isDefault ? '<span class="ghd-branch-pill default-pill">default</span>' : '') +
          '</div>' +
          '<div style="font-size:11.5px;color:var(--muted)">' + escapeHtml(acct.name) + ' &lt;' + escapeHtml(acct.email) + '&gt;</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-shrink:0">' +
        (!isDefault ? '<button class="ghd-btn ghd-btn-sm set-def-btn">Set Default</button>' : '') +
        '<button class="ghd-btn ghd-btn-danger ghd-btn-sm remove-acct-btn">Sign Out</button>' +
      '</div>';

    const defBtn = card.querySelector('.set-def-btn');
    if (defBtn) {
      defBtn.onclick = async () => {
        const updated = await invoke('github_set_default_account', { accountId: acct.id });
        applyAppState(updated);
        renderAccountsList();
        showToast('Default GitHub account set to @' + acct.login);
      };
    }
    card.querySelector('.remove-acct-btn').onclick = async () => {
      const updated = await invoke('github_remove_account', { accountId: acct.id });
      applyAppState(updated);
      renderAccountsList();
      if (getActiveRepo()) refreshGitStatus().catch(() => {});
      showToast('Signed out @' + acct.login);
    };
    el.accountsList.appendChild(card);
  });
}

// ---- Clone Modal ----
async function openCloneModal() {
  gitState.cloneModal.open = true;
  gitState.cloneModal.selectedRepo = null;
  el.cloneUrlInput.value = '';
  el.cloneFolderNameInput.value = '';
  el.cloneStatusText.textContent = '';

  if (!el.cloneParentDirInput.value) {
    try {
      el.cloneParentDirInput.value = await invoke('get_default_clone_dir');
    } catch {}
  }

  populateCloneAccountSelect();
  el.cloneModal.classList.add('open');

  if (appState.accounts.length > 0) {
    setCloneMode('github');
    await loadCloneGithubRepos();
  } else {
    setCloneMode('url');
  }
}

function closeCloneModal() {
  gitState.cloneModal.open = false;
  el.cloneModal.classList.remove('open');
}

function populateCloneAccountSelect() {
  el.cloneAccountSelect.innerHTML = '';
  if (!appState.accounts.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No GitHub account (Public / System SSH)';
    el.cloneAccountSelect.appendChild(opt);
    return;
  }
  appState.accounts.forEach((a) => {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = `@${a.login} (${a.host})`;
    if (a.id === appState.defaultAccountId) opt.selected = true;
    el.cloneAccountSelect.appendChild(opt);
  });
  const noneOpt = document.createElement('option');
  noneOpt.value = '';
  noneOpt.textContent = 'Anonymous / System SSH';
  el.cloneAccountSelect.appendChild(noneOpt);
}

function setCloneMode(mode) {
  gitState.cloneModal.mode = mode;
  document.querySelectorAll('[data-clone-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-clone-tab') === mode);
  });
  el.cloneTabGithub.style.display = mode === 'github' ? 'flex' : 'none';
  el.cloneTabUrl.style.display = mode === 'url' ? 'flex' : 'none';
}

async function loadCloneGithubRepos() {
  const accountId = el.cloneAccountSelect.value;
  if (!accountId) {
    gitState.cloneModal.remoteRepos = [];
    el.cloneGithubRepoList.innerHTML = '<div class="git-empty">Select or sign in to a GitHub account to browse repositories.</div>';
    return;
  }
  el.cloneGithubRepoList.innerHTML = '<div class="git-empty">Loading repositories from GitHub...</div>';
  try {
    const repos = await invoke('github_list_repos', { accountId });
    gitState.cloneModal.remoteRepos = repos || [];
    renderCloneGithubRepoList();
  } catch (err) {
    el.cloneGithubRepoList.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

function renderCloneGithubRepoList() {
  const q = (el.cloneRepoSearch.value || '').trim().toLowerCase();
  const list = (gitState.cloneModal.remoteRepos || []).filter(
    (r) => !q || r.fullName.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q)
  );
  el.cloneGithubRepoList.innerHTML = '';
  if (!list.length) {
    el.cloneGithubRepoList.innerHTML = '<div class="git-empty">No matching repositories found.</div>';
    return;
  }
  list.forEach((repo) => {
    const selected = gitState.cloneModal.selectedRepo && gitState.cloneModal.selectedRepo.id === repo.id;
    const row = document.createElement('div');
    row.className = 'ghd-branch-row' + (selected ? ' selected' : '');
    row.innerHTML =
      '<div class="ghd-branch-left">' +
        '<span>' + (repo.private ? '🔒' : '📘') + '</span>' +
        '<span class="ghd-branch-name"></span>' +
        (repo.language ? '<span class="ghd-branch-pill">' + escapeHtml(repo.language) + '</span>' : '') +
      '</div>' +
      '<span class="ghd-branch-meta"></span>';
    row.querySelector('.ghd-branch-name').textContent = repo.fullName;
    row.querySelector('.ghd-branch-meta').textContent = repo.description || repo.defaultBranch;
    row.onclick = () => {
      gitState.cloneModal.selectedRepo = repo;
      el.cloneUrlInput.value = repo.cloneUrl;
      el.cloneFolderNameInput.value = repo.name;
      renderCloneGithubRepoList();
    };
    el.cloneGithubRepoList.appendChild(row);
  });
}

// ---- Git Studio Rendering & Logic ----
function buildDiffLinesFragment(lines) {
  const frag = document.createDocumentFragment();
  lines.forEach((line) => {
    const div = document.createElement('div');
    div.className = 'git-diff-line';
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) {
      div.classList.add('git-diff-meta');
    } else if (line.startsWith('@@')) {
      div.classList.add('git-diff-hunk');
    } else if (line.startsWith('+')) {
      div.classList.add('git-diff-add');
    } else if (line.startsWith('-')) {
      div.classList.add('git-diff-del');
    }
    div.textContent = line || ' ';
    frag.appendChild(div);
  });
  return frag;
}

function renderUnifiedDiff(container, diffText) {
  if (!diffText || !diffText.trim()) {
    container.innerHTML = '<div class="git-empty">No diff output to display.</div>';
    return;
  }
  container.innerHTML = '';
  container.appendChild(buildDiffLinesFragment(diffText.split('\n')));
}

function stripDiffPathPrefix(rawPath) {
  let p = (rawPath || '').trim();
  if (p.startsWith('"') && p.endsWith('"') && p.length >= 2) {
    p = p.slice(1, -1);
  }
  if (p.startsWith('a/') || p.startsWith('b/')) {
    p = p.slice(2);
  }
  return p;
}

function parseDiffFileSection(lines) {
  const headerLine = lines[0] || '';
  let status = 'M';
  let renameFrom = '';
  let renameTo = '';
  let plusPath = '';
  let minusPath = '';
  let additions = 0;
  let deletions = 0;
  let isBinary = false;
  let inHunk = false;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!inHunk) {
      if (line.startsWith('@@')) {
        inHunk = true;
        continue;
      }
      if (line.startsWith('new file mode ')) {
        status = 'A';
      } else if (line.startsWith('deleted file mode ')) {
        status = 'D';
      } else if (line.startsWith('rename from ')) {
        status = 'R';
        renameFrom = line.slice('rename from '.length).trim();
      } else if (line.startsWith('rename to ')) {
        status = 'R';
        renameTo = line.slice('rename to '.length).trim();
      } else if (line.startsWith('copy from ')) {
        status = 'C';
        renameFrom = line.slice('copy from '.length).trim();
      } else if (line.startsWith('copy to ')) {
        status = 'C';
        renameTo = line.slice('copy to '.length).trim();
      } else if (line.startsWith('+++ ')) {
        const candidate = line.slice(4).trim();
        if (candidate !== '/dev/null') plusPath = stripDiffPathPrefix(candidate);
      } else if (line.startsWith('--- ')) {
        const candidate = line.slice(4).trim();
        if (candidate !== '/dev/null') minusPath = stripDiffPathPrefix(candidate);
      } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
        isBinary = true;
      }
    } else {
      if (line.startsWith('@@')) continue;
      if (line.startsWith('+')) additions++;
      else if (line.startsWith('-')) deletions++;
    }
  }

  let path = '';
  if (renameFrom && renameTo) {
    path = renameFrom + ' → ' + renameTo;
  } else if (plusPath) {
    path = plusPath;
  } else if (minusPath) {
    path = minusPath;
  } else if (headerLine.startsWith('diff --cc ')) {
    path = headerLine.slice('diff --cc '.length).trim();
  } else if (headerLine.startsWith('diff --combined ')) {
    path = headerLine.slice('diff --combined '.length).trim();
  } else {
    const quotedMatch = headerLine.match(/^diff --git "a\/(.+?)" "b\/(.+?)"$/);
    if (quotedMatch) {
      path = status === 'D' ? quotedMatch[1] : quotedMatch[2];
    } else {
      const simpleMatch = headerLine.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (simpleMatch) {
        path = status === 'D' ? simpleMatch[1] : simpleMatch[2];
      } else {
        path = headerLine.replace(/^diff --git\s+/, '').trim() || 'Unknown file';
      }
    }
  }

  return { path, status, additions, deletions, isBinary, lines };
}

function parseCommitDiff(diffText) {
  const allLines = diffText.split('\n');
  const preambleLines = [];
  const rawSections = [];
  let currentSection = null;

  for (const line of allLines) {
    if (/^diff --(?:git|cc|combined)\s+/.test(line)) {
      currentSection = [line];
      rawSections.push(currentSection);
    } else if (currentSection) {
      currentSection.push(line);
    } else {
      preambleLines.push(line);
    }
  }

  while (preambleLines.length && !preambleLines[preambleLines.length - 1].trim()) {
    preambleLines.pop();
  }

  const files = rawSections.map((sectionLines) => {
    while (sectionLines.length > 1 && !sectionLines[sectionLines.length - 1].trim()) {
      sectionLines.pop();
    }
    return parseDiffFileSection(sectionLines);
  });

  return { preambleLines, files };
}

function renderHistoryCommitDiff(headEl, bodyEl, titleText, diffText) {
  headEl.innerHTML = '';
  const titleSpan = document.createElement('span');
  titleSpan.className = 'git-diff-head-title';
  titleSpan.textContent = titleText;
  titleSpan.title = titleText;
  headEl.appendChild(titleSpan);

  if (!diffText || !diffText.trim()) {
    bodyEl.innerHTML = '<div class="git-empty">No diff output to display.</div>';
    return;
  }

  const { preambleLines, files } = parseCommitDiff(diffText);
  bodyEl.innerHTML = '';

  if (preambleLines.length) {
    const metaBlock = document.createElement('div');
    metaBlock.className = 'git-commit-meta-block';
    metaBlock.appendChild(buildDiffLinesFragment(preambleLines));
    bodyEl.appendChild(metaBlock);
  }

  if (!files.length) {
    if (!preambleLines.length) {
      bodyEl.innerHTML = '<div class="git-empty">No file changes to display.</div>';
    }
    return;
  }

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'git-diff-head-actions';

  const countSpan = document.createElement('span');
  countSpan.className = 'git-diff-file-count';
  countSpan.textContent = files.length + (files.length === 1 ? ' file' : ' files');
  actionsWrap.appendChild(countSpan);

  const expandAllBtn = document.createElement('button');
  expandAllBtn.type = 'button';
  expandAllBtn.id = 'gitHistoryExpandAllBtn';
  expandAllBtn.className = 'git-btn git-btn-sm';
  expandAllBtn.textContent = '＋ Expand All';
  expandAllBtn.title = 'Expand all file diffs';
  actionsWrap.appendChild(expandAllBtn);

  headEl.appendChild(actionsWrap);

  const filesWrap = document.createElement('div');
  filesWrap.className = 'git-diff-files';

  const cards = [];

  function setCardExpanded(card, expanded) {
    if (card.expanded === expanded) return;
    card.expanded = expanded;
    card.el.classList.toggle('expanded', expanded);
    card.toggleBtn.textContent = expanded ? '−' : '+';
    card.toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    card.toggleBtn.title = expanded ? 'Collapse file diff' : 'Expand file diff';
    if (expanded && !card.rendered) {
      card.bodyEl.appendChild(buildDiffLinesFragment(card.lines));
      card.rendered = true;
    }
  }

  function updateExpandAllButton() {
    const allExpanded = cards.length > 0 && cards.every((c) => c.expanded);
    expandAllBtn.textContent = allExpanded ? '− Collapse All' : '＋ Expand All';
    expandAllBtn.title = allExpanded ? 'Collapse all file diffs' : 'Expand all file diffs';
  }

  files.forEach((file) => {
    const cardEl = document.createElement('div');
    cardEl.className = 'git-diff-file';

    const fileHead = document.createElement('div');
    fileHead.className = 'git-diff-file-head';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'git-diff-file-toggle';
    toggleBtn.textContent = '+';
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.title = 'Expand file diff';

    const statusBadge = document.createElement('span');
    statusBadge.className = 'git-diff-status status-' + file.status.toLowerCase();
    statusBadge.textContent = file.status;

    const pathSpan = document.createElement('span');
    pathSpan.className = 'git-diff-file-path';
    pathSpan.textContent = file.path;
    pathSpan.title = file.path;

    fileHead.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFilePathContextMenu(e.clientX, e.clientY, file.path);
    };

    const statsSpan = document.createElement('span');
    statsSpan.className = 'git-diff-file-stats';
    if (file.isBinary) {
      const binSpan = document.createElement('span');
      binSpan.className = 'git-diff-stat-bin';
      binSpan.textContent = 'Binary';
      statsSpan.appendChild(binSpan);
    } else {
      if (file.additions > 0) {
        const addSpan = document.createElement('span');
        addSpan.className = 'git-diff-stat-add';
        addSpan.textContent = '+' + file.additions;
        statsSpan.appendChild(addSpan);
      }
      if (file.deletions > 0) {
        const delSpan = document.createElement('span');
        delSpan.className = 'git-diff-stat-del';
        delSpan.textContent = '-' + file.deletions;
        statsSpan.appendChild(delSpan);
      }
    }

    fileHead.appendChild(toggleBtn);
    fileHead.appendChild(statusBadge);
    fileHead.appendChild(pathSpan);
    fileHead.appendChild(statsSpan);

    const fileBody = document.createElement('div');
    fileBody.className = 'git-diff-file-body';

    cardEl.appendChild(fileHead);
    cardEl.appendChild(fileBody);
    filesWrap.appendChild(cardEl);

    const card = {
      el: cardEl,
      toggleBtn,
      bodyEl: fileBody,
      lines: file.lines,
      expanded: false,
      rendered: false,
    };
    cards.push(card);

    const onToggle = (ev) => {
      ev.stopPropagation();
      setCardExpanded(card, !card.expanded);
      updateExpandAllButton();
    };
    toggleBtn.onclick = onToggle;
    fileHead.onclick = onToggle;
  });

  expandAllBtn.onclick = () => {
    const allExpanded = cards.every((c) => c.expanded);
    cards.forEach((card) => setCardExpanded(card, !allExpanded));
    updateExpandAllButton();
  };

  bodyEl.appendChild(filesWrap);
}

function renderCredentialsBanner(cred) {
  const activeRepo = getActiveRepo();
  if (!cred || !activeRepo) {
    el.credBar.innerHTML = '';
    return;
  }
  const identity = [cred.userName, cred.userEmail ? '<' + cred.userEmail + '>' : ''].filter(Boolean).join(' ');
  const bound = cred.boundAccount;

  el.credBar.className = bound ? 'git-cred-bar ok' : 'git-cred-bar warn';
  const accountOptions = [
    '<option value="">System Default / SSH</option>',
    ...appState.accounts.map(
      (a) =>
        '<option value="' + escapeHtml(a.id) + '"' + (activeRepo.accountId === a.id ? ' selected' : '') + '>' +
          '@' + escapeHtml(a.login) + ' (' + escapeHtml(a.host) + ')' +
        '</option>'
    ),
  ].join('');

  el.credBar.innerHTML =
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
      '<span>🔑 Account:</span>' +
      '<select id="repoAccountBindSelect" class="git-select" style="padding:3px 7px;font-size:11.5px">' + accountOptions + '</select>' +
      (bound ? '<button id="syncRepoIdentityBtn" class="git-btn git-btn-sm" title="Set local git user.name & user.email to match this account">Sync Git Identity</button>' : '') +
      '<span style="opacity:0.85">git: ' + escapeHtml(identity || 'not configured') + '</span>' +
    '</div>' +
    '<div>' +
      '<button id="credManageAcctsBtn" class="git-btn git-btn-sm">👤 Manage Accounts</button>' +
    '</div>';

  document.getElementById('repoAccountBindSelect').onchange = async (e) => {
    const newAcctId = e.target.value || null;
    try {
      const updated = await invoke('bind_repo_account', {
        repoId: activeRepo.id,
        accountId: newAcctId,
        applyIdentity: false,
      });
      applyAppState(updated);
      await refreshGitStatus();
      showToast(newAcctId ? 'Bound GitHub account to ' + activeRepo.name : 'Using System Default / SSH for ' + activeRepo.name);
    } catch (err) {
      showToast('Failed to bind account: ' + parseRustError(err).message);
    }
  };

  const syncBtn = document.getElementById('syncRepoIdentityBtn');
  if (syncBtn) {
    syncBtn.onclick = async () => {
      try {
        const updated = await invoke('bind_repo_account', {
          repoId: activeRepo.id,
          accountId: activeRepo.accountId,
          applyIdentity: true,
        });
        applyAppState(updated);
        await refreshGitStatus();
        showToast('Updated local git user.name & user.email to match @' + bound.login);
      } catch (err) {
        showToast('Failed to sync identity: ' + parseRustError(err).message);
      }
    };
  }
  document.getElementById('credManageAcctsBtn').onclick = openAccountsModal;
}

function renderInProgressBanner(status) {
  const ip = (status && status.inProgress) || {};
  const conflictCount = status && status.conflicts ? status.conflicts.length : 0;
  if (!ip.rebase && !ip.cherryPick && !ip.merge && !ip.revert) {
    el.inProgressBar.classList.remove('visible');
    el.inProgressBar.innerHTML = '';
    return;
  }
  el.inProgressBar.classList.add('visible');
  const resolveBtnHtml = '<button id="gitOpenConflictPopupBtn" class="git-btn git-btn-primary git-btn-sm">⚠️ Resolve Conflicts' + (conflictCount ? ' (' + conflictCount + ')' : '') + '…</button>';
  if (ip.rebase) {
    el.inProgressBar.innerHTML =
      '<div>⚠️ <strong>Rebase in progress</strong> — resolve any conflicts, then continue or abort.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        resolveBtnHtml +
        '<button id="gitRebaseContBtn" class="git-btn git-btn-success git-btn-sm">Continue Rebase</button>' +
        '<button id="gitRebaseSkipBtn" class="git-btn git-btn-sm">Skip</button>' +
        '<button id="gitRebaseAbortBtn" class="git-btn git-btn-danger git-btn-sm">Abort Rebase</button>' +
      '</div>';
    document.getElementById('gitOpenConflictPopupBtn').onclick = () => openConflictModal('rebase');
    document.getElementById('gitRebaseContBtn').onclick = () => runRebaseAction('continue');
    document.getElementById('gitRebaseSkipBtn').onclick = () => runRebaseAction('skip');
    document.getElementById('gitRebaseAbortBtn').onclick = () => runRebaseAction('abort');
  } else if (ip.cherryPick) {
    el.inProgressBar.innerHTML =
      '<div>⚠️ <strong>Cherry-pick in progress</strong> — resolve any conflicts, then continue or abort.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        resolveBtnHtml +
        '<button id="gitCpContBtn" class="git-btn git-btn-success git-btn-sm">Continue Cherry-pick</button>' +
        '<button id="gitCpAbortBtn" class="git-btn git-btn-danger git-btn-sm">Abort Cherry-pick</button>' +
      '</div>';
    document.getElementById('gitOpenConflictPopupBtn').onclick = () => openConflictModal('cherry-pick');
    document.getElementById('gitCpContBtn').onclick = () => runCherryPickAction({ action: 'continue' });
    document.getElementById('gitCpAbortBtn').onclick = () => runCherryPickAction({ action: 'abort' });
  } else if (ip.revert) {
    el.inProgressBar.innerHTML =
      '<div>⚠️ <strong>Revert in progress</strong> — resolve any conflicts, then continue or abort.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        resolveBtnHtml +
        '<button id="gitRevertContBtn" class="git-btn git-btn-success git-btn-sm">Continue Revert</button>' +
        '<button id="gitRevertSkipBtn" class="git-btn git-btn-sm">Skip</button>' +
        '<button id="gitRevertAbortBtn" class="git-btn git-btn-danger git-btn-sm">Abort Revert</button>' +
      '</div>';
    document.getElementById('gitOpenConflictPopupBtn').onclick = () => openConflictModal('revert');
    document.getElementById('gitRevertContBtn').onclick = () => runRevertAction({ action: 'continue' });
    document.getElementById('gitRevertSkipBtn').onclick = () => runRevertAction({ action: 'skip' });
    document.getElementById('gitRevertAbortBtn').onclick = () => runRevertAction({ action: 'abort' });
  } else if (ip.merge) {
    el.inProgressBar.innerHTML =
      '<div>⚠️ <strong>Merge in progress</strong> — resolve conflicts before committing.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' + resolveBtnHtml + '</div>';
    document.getElementById('gitOpenConflictPopupBtn').onclick = () => openConflictModal('merge');
  }
}

function updatePushButtons(status) {
  if (!status) return;
  const origin = hasOrigin();
  const canPush = origin || !!status.upstream;
  document.getElementById('publishRepositoryBtn').style.display = origin ? 'none' : '';
  el.pushHeaderBtn.style.display = canPush ? '' : 'none';
  el.publishBtn.style.display = canPush ? '' : 'none';
  el.forcePushHeaderBtn.disabled = !canPush;
  el.forcePushBtn.disabled = !canPush;
  const needsPublish = !status.upstream;
  const aheadText = status.ahead > 0 ? ' (' + status.ahead + '↑)' : '';
  const label = needsPublish ? '🚀 Publish Branch' : '⬆️ Push' + aheadText;
  el.pushHeaderBtn.textContent = label;
  el.publishBtn.textContent = label;
  el.pullBtn.textContent = status.behind > 0 ? '⬇️ Pull (' + status.behind + '↓)' : '⬇️ Pull';
}

function renderChangesList(status) {
  const staged = status.staged || [];
  const unstaged = status.unstaged || [];
  const conflicts = status.conflicts || [];
  const total = staged.length + unstaged.length + conflicts.length;
  el.changesCount.textContent = total ? '(' + total + ')' : '';
  if (el.changesStashAllBtn) el.changesStashAllBtn.disabled = !total;

  const list = el.changesList;
  list.innerHTML = '';

  if (!total) {
    list.innerHTML = '<div class="git-empty">Working tree clean — no local changes.</div>';
    return;
  }

  const appendSection = (title, items, isStaged, actionBtnLabel, onActionAll) => {
    if (!items.length) return;
    const head = document.createElement('div');
    head.className = 'git-section-head';
    head.innerHTML = '<span>' + escapeHtml(title) + ' (' + items.length + ')</span>';
    if (onActionAll) {
      const allBtn = document.createElement('button');
      allBtn.className = 'git-btn git-btn-sm';
      allBtn.textContent = actionBtnLabel;
      allBtn.onclick = onActionAll;
      head.appendChild(allBtn);
    }
    list.appendChild(head);

    items.forEach((item) => {
      const row = document.createElement('div');
      const active =
        gitState.selectedFile &&
        gitState.selectedFile.path === item.path &&
        gitState.selectedFile.staged === isStaged;
      row.className = 'git-item' + (active ? ' active' : '');
      const badgeClass = item.untracked ? 'git-badge-untracked' : 'git-badge-' + (item.status[0] || 'M');
      row.innerHTML =
        '<span class="git-badge ' + badgeClass + '">' + escapeHtml(item.status) + '</span>' +
        '<span class="git-item-name"></span>' +
        '<div style="display:flex;gap:4px"></div>';
      row.querySelector('.git-item-name').textContent = item.path;
      row.querySelector('.git-item-name').title = item.path;

      const btns = row.querySelector('div');
      if (title === 'Conflicts') {
        const fixBtn = document.createElement('button');
        fixBtn.className = 'git-btn git-btn-primary git-btn-sm';
        fixBtn.textContent = 'Resolve';
        fixBtn.onclick = (e) => {
          e.stopPropagation();
          openConflictModal(null, item.path);
        };
        btns.appendChild(fixBtn);
      }
      const toggleBtn = document.createElement('button');
      toggleBtn.className = 'git-btn git-btn-sm';
      toggleBtn.textContent = isStaged ? '−' : '+';
      toggleBtn.title = isStaged ? 'Unstage file' : 'Stage file';
      toggleBtn.onclick = async (e) => {
        e.stopPropagation();
        await stageOrUnstage([item.path], !isStaged, false);
      };
      btns.appendChild(toggleBtn);

      if (!isStaged) {
        const discardBtn = document.createElement('button');
        discardBtn.className = 'git-btn git-btn-danger git-btn-sm';
        discardBtn.textContent = '↩';
        discardBtn.title = 'Discard changes';
        discardBtn.onclick = async (e) => {
          e.stopPropagation();
          await discardFile(item.path, item.untracked);
        };
        btns.appendChild(discardBtn);
      }

      row.onclick = () => selectChangedFile(item.path, isStaged, item.untracked);
      row.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const abs = joinRepoPath(item.path);
        openSimpleContextMenu(e.clientX, e.clientY, item.path, [
          { label: 'Copy Absolute Path', onClick: () => copyWithToast(abs, 'Copied absolute path') },
          { label: 'Copy Relative Path', onClick: () => copyWithToast(item.path, 'Copied relative path') },
        ]);
      };
      list.appendChild(row);
    });
  };

  if (conflicts.length) {
    appendSection('Conflicts', conflicts, false, 'Resolve Popup…', () => openConflictModal());
  }
  appendSection('Staged Changes', staged, true, 'Unstage All', () => stageOrUnstage([], false, true));
  appendSection('Unstaged Changes', unstaged, false, 'Stage All', () => stageOrUnstage([], true, true));
}

async function selectChangedFile(filePath, staged, untracked) {
  gitState.selectedFile = { path: filePath, staged, untracked };
  renderChangesList(gitState.status);
  el.changesDiffHead.textContent = filePath + (staged ? ' (staged)' : untracked ? ' (untracked)' : ' (unstaged)');
  el.changesDiffBody.innerHTML = '<div class="git-empty">Loading diff...</div>';
  try {
    const diff = await invoke('git_diff', {
      repoPath: gitState.repoRoot,
      filePath,
      staged,
      untracked,
    });
    renderUnifiedDiff(el.changesDiffBody, diff);
  } catch (err) {
    el.changesDiffBody.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

async function stageOrUnstage(files, stage, all) {
  try {
    await invoke('git_stage', { repoPath: gitState.repoRoot, files, stage, all });
    await refreshGitStatus();
  } catch (err) {
    showToast('Error: ' + parseRustError(err).message);
  }
}

async function discardFile(filePath, untracked) {
  if (!confirm('Discard changes to ' + filePath + '?')) return;
  try {
    await invoke('git_discard', { repoPath: gitState.repoRoot, filePath, untracked });
    if (gitState.selectedFile && gitState.selectedFile.path === filePath) {
      gitState.selectedFile = null;
      el.changesDiffHead.textContent = 'Select a file to view code changes';
      el.changesDiffBody.innerHTML = '<div class="git-empty">Select a changed file on the left.</div>';
    }
    await refreshGitStatus();
    showToast('Discarded changes in ' + filePath);
  } catch (err) {
    showToast('Error: ' + parseRustError(err).message);
  }
}

async function refreshGitBranches() {
  const data = await invoke('git_branches', { repoPath: gitState.repoRoot });
  gitState.branches = data;

  const populate = (selectEl, includeRemote = false, selectedName = data.current) => {
    selectEl.innerHTML = '';
    (data.local || []).forEach((b) => {
      const opt = document.createElement('option');
      opt.value = b.name;
      opt.textContent = b.current ? '● ' + b.name : b.name;
      if (b.name === selectedName) opt.selected = true;
      selectEl.appendChild(opt);
    });
    if (includeRemote && data.remote && data.remote.length) {
      const grp = document.createElement('optgroup');
      grp.label = 'Remote';
      data.remote.forEach((b) => {
        const opt = document.createElement('option');
        opt.value = b.name;
        opt.textContent = b.name;
        grp.appendChild(opt);
      });
      selectEl.appendChild(grp);
    }
  };

  populate(el.branchSelect, true, data.current);
  populate(el.newBranchBase, true, data.current);
  populate(el.rebaseTargetSelect, true, data.current);
  populate(el.historyBranchSelect, true, data.current);

  const localCount = (data.local || []).length;
  const canDelete = Boolean(data.current) && localCount > 1;
  el.deleteBranchBtn.disabled = !canDelete;
  if (!data.current) {
    el.deleteBranchBtn.title = 'Cannot delete branch while in detached HEAD state';
  } else if (localCount <= 1) {
    el.deleteBranchBtn.title = 'Cannot delete the only local branch in this repository';
  } else {
    el.deleteBranchBtn.title = 'Delete current branch "' + data.current + '"';
  }
}

function extractTagsFromRefs(refs) {
  if (!refs) return [];
  return refs
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('tag: '))
    .map((part) => part.slice(5).trim())
    .filter(Boolean);
}

function isViewingCurrentBranch() {
  const selected = (el.historyBranchSelect.value || '').trim();
  if (!selected) return true;
  const currentBranch = (gitState.branches && gitState.branches.current) || (gitState.status && gitState.status.branch) || '';
  return selected === currentBranch;
}

function areSelectedCommitsContiguous() {
  if (gitState.selectedCommitShas.length < 2) return false;
  const selectedSet = new Set(gitState.selectedCommitShas);
  const indices = [];
  gitState.commits.forEach((c, idx) => {
    if (selectedSet.has(c.sha)) indices.push(idx);
  });
  if (indices.length < 2) return false;
  const minIdx = indices[0];
  const maxIdx = indices[indices.length - 1];
  return maxIdx - minIdx + 1 === indices.length;
}

function buildGitHubCommitUrl(sha) {
  const remotes = (gitState.credentials && gitState.credentials.remotes) || [];
  if (!remotes.length || !sha) return null;
  const remote = remotes.find((r) => r.name === 'origin') || remotes[0];
  const url = (remote && remote.url ? remote.url : '').trim();
  if (!url) return null;

  let host = '';
  let repoPath = '';

  const sshMatch = url.match(/^git@([^:]+):(.+)$/);
  const sshProtoMatch = url.match(/^ssh:\/\/(?:[^@]+@)?([^/]+)\/(.+)$/);
  const httpMatch = url.match(/^https?:\/\/(?:[^@]+@)?([^/]+)\/(.+)$/);

  if (sshMatch) {
    host = sshMatch[1];
    repoPath = sshMatch[2];
  } else if (sshProtoMatch) {
    host = sshProtoMatch[1];
    repoPath = sshProtoMatch[2];
  } else if (httpMatch) {
    host = httpMatch[1];
    repoPath = httpMatch[2];
  } else {
    return null;
  }

  repoPath = repoPath.replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!host || !repoPath.includes('/')) return null;
  return 'https://' + host + '/' + repoPath + '/commit/' + encodeURIComponent(sha);
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

function getSelectedCommitsChronological() {
  const selectedSet = new Set(gitState.selectedCommitShas);
  return gitState.commits.filter((c) => selectedSet.has(c.sha)).reverse();
}

function getSelectedCommitsDisplayOrder() {
  const selectedSet = new Set(gitState.selectedCommitShas);
  return gitState.commits.filter((c) => selectedSet.has(c.sha));
}

function updateCommitSelectionBar() {
  const count = gitState.selectedCommitShas.length;
  if (count > 0) {
    el.commitSelectionBar.classList.add('visible');
    el.commitSelectionLabel.textContent = count === 1 ? '1 commit selected' : count + ' commits selected';
    el.selectionCherryPickBtn.textContent = count === 1 ? '🍒 Cherry-pick…' : '🍒 Cherry-pick ' + count + '…';
  } else {
    el.commitSelectionBar.classList.remove('visible');
  }
}

function renderCommitRows() {
  const commits = gitState.commits || [];
  const selectedSet = new Set(gitState.selectedCommitShas);
  el.commitsList.innerHTML = '';
  if (!commits.length) {
    el.commitsList.innerHTML = '<div class="git-empty">No commits found.</div>';
    updateCommitSelectionBar();
    return;
  }

  commits.forEach((c, idx) => {
    const row = document.createElement('div');
    const isSelected = selectedSet.has(c.sha);
    row.className = 'git-item' + (isSelected ? ' selected' : '') + (gitState.selectedCommitSha === c.sha ? ' active' : '');
    row.style.flexDirection = 'column';
    row.style.alignItems = 'stretch';
    const tags = extractTagsFromRefs(c.refs);
    const tagsHtml = tags.length
      ? '<div class="git-commit-tags">' +
          tags.map((t) => '<span class="git-commit-tag-pill" title="Tag: ' + escapeHtml(t) + '">🏷️ ' + escapeHtml(t) + '</span>').join('') +
        '</div>'
      : '';
    const unpushedBadge = c.unpushed
      ? '<span class="git-commit-unpushed" title="This commit has not been pushed to the remote" aria-label="Unpushed commit">' +
          '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">' +
            '<path d="M3.47 7.78a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.06 0l4.25 4.25a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018L9 4.81v7.44a.75.75 0 0 1-1.5 0V4.81L4.53 7.78a.75.75 0 0 1-1.06 0Z"></path>' +
          '</svg>' +
        '</span>'
      : '';
    row.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<span class="git-item-name" style="font-weight:600"></span>' +
        '<div class="git-commit-actions">' +
          unpushedBadge +
          '<button class="git-btn git-btn-sm cp-btn" title="Cherry-pick onto target branch…">🍒</button>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted)">' +
        '<span>' + escapeHtml(c.shortSha) + ' · ' + escapeHtml(c.author) + '</span>' +
        '<span>' + escapeHtml(c.relativeDate) + '</span>' +
      '</div>' +
      tagsHtml;
    row.querySelector('.git-item-name').textContent = c.subject;
    row.querySelector('.cp-btn').onclick = (e) => {
      e.stopPropagation();
      if (selectedSet.has(c.sha) && gitState.selectedCommitShas.length > 1) {
        openCherryPickModal(getSelectedCommitsChronological());
      } else {
        gitState.selectedCommitSha = c.sha;
        gitState.selectedCommitShas = [c.sha];
        gitState.commitSelectionAnchor = idx;
        renderCommitRows();
        openCherryPickModal([c]);
      }
    };
    row.onclick = (e) => handleCommitRowClick(c, idx, e);
    row.oncontextmenu = (e) => handleCommitRowContextMenu(c, idx, e);
    el.commitsList.appendChild(row);
  });
  updateCommitSelectionBar();
}

function handleCommitRowContextMenu(commit, idx, e) {
  e.preventDefault();
  e.stopPropagation();
  if (!gitState.selectedCommitShas.includes(commit.sha)) {
    gitState.selectedCommitShas = [commit.sha];
    gitState.commitSelectionAnchor = idx;
    gitState.selectedCommitSha = commit.sha;
    renderCommitRows();
    selectCommit(commit);
  }
  openCommitContextMenu(e.clientX, e.clientY);
}

function openFilePathContextMenu(x, y, rawPath) {
  const rel = String(rawPath || '').split(' → ').pop();
  openSimpleContextMenu(x, y, rel, [
    { label: 'Copy Absolute Path', onClick: () => copyWithToast(joinRepoPath(rel), 'Copied absolute path') },
    { label: 'Copy Relative Path', onClick: () => copyWithToast(rel, 'Copied relative path') },
  ]);
}

function joinRepoPath(rel) {
  const root = (gitState.repoRoot || '').replace(/\/+$/, '');
  return root + '/' + rel;
}

async function copyWithToast(text, msg) {
  await copyTextToClipboard(text);
  showToast(msg);
}

function openSimpleContextMenu(clientX, clientY, headerText, items) {
  const menu = el.commitContextMenu;
  menu.innerHTML = '';
  if (headerText) {
    const header = document.createElement('div');
    header.className = 'git-context-menu-header';
    header.textContent = headerText;
    menu.appendChild(header);
  }
  items.forEach((it) => {
    if (it.sep) {
      const sep = document.createElement('div');
      sep.className = 'git-context-menu-sep';
      menu.appendChild(sep);
      return;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'git-context-menu-item' + (it.danger ? ' danger' : '');
    btn.disabled = Boolean(it.disabled);
    if (it.title) btn.title = it.title;
    btn.innerHTML = '<span class="git-context-menu-item-left"><span>' + escapeHtml(it.label) + '</span></span>';
    btn.onclick = (ev) => {
      ev.stopPropagation();
      closeCommitContextMenu();
      if (!it.disabled && it.onClick) it.onClick();
    };
    menu.appendChild(btn);
  });
  menu.classList.add('open');
  menu.setAttribute('aria-hidden', 'false');
  const rect = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(clientX, window.innerWidth - rect.width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(clientY, window.innerHeight - rect.height - 4)) + 'px';
}

function closeCommitContextMenu() {
  el.commitContextMenu.classList.remove('open');
  el.commitContextMenu.setAttribute('aria-hidden', 'true');
  el.commitContextMenu.innerHTML = '';
}

function openCommitContextMenu(clientX, clientY) {
  const selectedChrono = getSelectedCommitsChronological();
  const selectedDisplay = getSelectedCommitsDisplayOrder();
  const count = selectedChrono.length;
  if (!count) return;

  const single = count === 1 ? selectedChrono[0] : null;
  const onCurrentBranch = isViewingCurrentBranch();
  const headOid = gitState.status && gitState.status.oid;
  const isHeadCommit = Boolean(single && headOid && single.sha === headOid && onCurrentBranch);
  const singleTags = single ? extractTagsFromRefs(single.refs) : [];
  const canSquash = count >= 2 && onCurrentBranch && areSelectedCommitsContiguous();
  const githubUrl = single ? buildGitHubCommitUrl(single.sha) : null;

  const menu = el.commitContextMenu;
  menu.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'git-context-menu-header';
  header.textContent = single
    ? single.shortSha + ' — ' + single.subject
    : count + ' commits selected';
  menu.appendChild(header);

  const addItem = ({ icon, label, disabled = false, title = '', danger = false, onClick }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'git-context-menu-item' + (danger ? ' danger' : '');
    btn.disabled = disabled;
    if (title) btn.title = title;
    btn.innerHTML =
      '<span class="git-context-menu-item-left">' +
        '<span class="git-context-menu-item-icon">' + icon + '</span>' +
        '<span>' + escapeHtml(label) + '</span>' +
      '</span>';
    btn.onclick = (ev) => {
      ev.stopPropagation();
      closeCommitContextMenu();
      if (!disabled && onClick) onClick();
    };
    menu.appendChild(btn);
  };

  const addSep = () => {
    const sep = document.createElement('div');
    sep.className = 'git-context-menu-sep';
    menu.appendChild(sep);
  };

  // Group 1: Commit history mutations
  addItem({
    icon: '🗜️',
    label: count >= 2 ? 'Squash ' + count + ' Commits…' : 'Squash Commits…',
    disabled: !canSquash,
    title: !onCurrentBranch
      ? 'Switch to this branch to squash commits'
      : count < 2
      ? 'Select 2 or more contiguous commits to squash'
      : !areSelectedCommitsContiguous()
      ? 'Selected commits must be contiguous to squash'
      : 'Squash selected commits into one commit',
    onClick: () => openSquashSelectedModal(selectedChrono),
  });

  addItem({
    icon: '✏️',
    label: 'Amend Commit…',
    disabled: !isHeadCommit,
    title: isHeadCommit
      ? 'Edit the latest commit message and include staged changes'
      : 'Only the latest commit (HEAD) on the current branch can be amended',
    onClick: () => openAmendCommitModal(single),
  });

  addItem({
    icon: '↶',
    label: 'Undo Commit',
    disabled: !isHeadCommit,
    title: isHeadCommit
      ? 'Undo the latest commit and keep its changes staged'
      : 'Only the latest commit (HEAD) on the current branch can be undone',
    onClick: () => handleUndoCommit(single),
  });

  addItem({
    icon: '↩️',
    label: count > 1 ? 'Revert Changes in ' + count + ' Commits' : 'Revert Changes in Commit',
    disabled: !onCurrentBranch,
    title: onCurrentBranch
      ? 'Create revert commit(s) undoing the selected changes'
      : 'Switch to this branch to revert commits',
    onClick: () => handleRevertSelectedCommits(selectedDisplay),
  });

  addItem({
    icon: '🍒',
    label: count > 1 ? 'Cherry-pick ' + count + ' Commits…' : 'Cherry-pick Commit…',
    onClick: () => openCherryPickModal(selectedChrono),
  });

  addSep();

  // Group 2: Branch / Tag / Checkout / Reset
  addItem({
    icon: '🌿',
    label: 'Create Branch from Commit…',
    disabled: !single,
    title: single ? 'Create a new branch starting at ' + single.shortSha : 'Select a single commit',
    onClick: () => openCreateBranchFromCommitModal(single),
  });

  addItem({
    icon: '🏷️',
    label: 'Create Tag…',
    disabled: !single,
    title: single ? 'Create a Git tag at ' + single.shortSha : 'Select a single commit',
    onClick: () => openCreateTagModal(single),
  });

  addItem({
    icon: '📌',
    label: 'Checkout Commit',
    disabled: !single,
    title: single ? 'Checkout ' + single.shortSha + ' in detached HEAD state' : 'Select a single commit',
    onClick: () => handleCheckoutCommit(single),
  });

  addItem({
    icon: '⏪',
    label: 'Reset to Commit…',
    disabled: !single || !onCurrentBranch,
    title: !single
      ? 'Select a single commit'
      : !onCurrentBranch
      ? 'Switch to this branch to reset'
      : 'Reset current branch HEAD to ' + single.shortSha,
    danger: true,
    onClick: () => openResetToCommitModal(single),
  });

  addSep();

  // Group 3: Copy & View on GitHub
  addItem({
    icon: '📋',
    label: count > 1 ? 'Copy ' + count + ' SHAs' : 'Copy SHA',
    onClick: async () => {
      const text = selectedDisplay.map((c) => c.sha).join('\n');
      await copyTextToClipboard(text);
      showToast(count > 1 ? 'Copied ' + count + ' SHAs' : 'Copied SHA: ' + single.shortSha);
    },
  });

  addItem({
    icon: '🏷️',
    label:
      singleTags.length === 1
        ? 'Copy Tag (' + singleTags[0] + ')'
        : singleTags.length > 1
        ? 'Copy Tags (' + singleTags.length + ')'
        : 'Copy Tag',
    disabled: !single || singleTags.length === 0,
    title:
      !single
        ? 'Select a single commit'
        : singleTags.length === 0
        ? 'This commit has no tags'
        : 'Copy tag name(s): ' + singleTags.join(', '),
    onClick: async () => {
      const text = singleTags.join('\n');
      await copyTextToClipboard(text);
      showToast(
        singleTags.length === 1
          ? 'Copied tag: ' + singleTags[0]
          : 'Copied ' + singleTags.length + ' tags'
      );
    },
  });

  addItem({
    icon: '🌐',
    label: 'View on GitHub',
    disabled: !single || !githubUrl,
    title: !single
      ? 'Select a single commit'
      : githubUrl
      ? 'Open ' + githubUrl + ' in browser'
      : 'No GitHub remote configured for this repository',
    onClick: () => {
      if (githubUrl) openUrlInBrowser(githubUrl);
    },
  });

  menu.classList.add('open');
  menu.setAttribute('aria-hidden', 'false');

  // Position within viewport bounds
  const rect = menu.getBoundingClientRect();
  const pad = 8;
  const left = Math.min(clientX, window.innerWidth - rect.width - pad);
  const top = Math.min(clientY, window.innerHeight - rect.height - pad);
  menu.style.left = Math.max(pad, left) + 'px';
  menu.style.top = Math.max(pad, top) + 'px';
}

// ---- History Action Modal ----
function closeHistoryActionModal() {
  gitState.historyActionModal.open = false;
  gitState.historyActionModal.type = null;
  gitState.historyActionModal.commits = [];
  gitState.historyActionModal.onConfirm = null;
  el.histActionModal.classList.remove('open');
  el.histActionConfirmBtn.disabled = false;
  el.histActionConfirmBtn.className = 'ghd-btn ghd-btn-primary';
}

function openHistoryActionModal({ type, title, commits, fieldsHtml, confirmLabel, confirmDanger = false, onMount, onConfirm }) {
  gitState.historyActionModal = { open: true, type, commits, onConfirm };
  el.histActionTitle.textContent = title;
  el.histActionCommitPreview.innerHTML = commits
    .map(
      (c) =>
        '<div class="ghd-commit-preview-row">' +
          '<span class="ghd-commit-preview-sha">' + escapeHtml(c.shortSha) + '</span>' +
          '<span class="ghd-commit-preview-subj" title="' + escapeHtml(c.subject) + '">' + escapeHtml(c.subject) + '</span>' +
        '</div>'
    )
    .join('');
  el.histActionFields.innerHTML = fieldsHtml;
  el.histActionConfirmBtn.textContent = confirmLabel;
  el.histActionConfirmBtn.disabled = false;
  el.histActionConfirmBtn.className = 'ghd-btn ' + (confirmDanger ? 'ghd-btn-danger' : 'ghd-btn-primary');
  el.histActionModal.classList.add('open');
  if (onMount) onMount();
}

function openCreateBranchFromCommitModal(commit) {
  if (!commit) return;
  openHistoryActionModal({
    type: 'create-branch',
    title: '🌿 Create Branch from Commit',
    commits: [commit],
    confirmLabel: 'Create Branch',
    fieldsHtml:
      '<div class="form-row">' +
        '<label for="histBranchNameInput">New Branch Name</label>' +
        '<input id="histBranchNameInput" class="git-input" placeholder="feature/my-branch" autocomplete="off" />' +
      '</div>' +
      '<label class="git-checkbox-row">' +
        '<input id="histBranchCheckoutCheck" type="checkbox" checked />' +
        '<span>Checkout branch immediately</span>' +
      '</label>',
    onMount: () => {
      const inp = document.getElementById('histBranchNameInput');
      if (inp) setTimeout(() => inp.focus(), 20);
    },
    onConfirm: async () => {
      const name = (document.getElementById('histBranchNameInput').value || '').trim();
      const checkout = document.getElementById('histBranchCheckoutCheck').checked;
      if (!name) {
        showToast('Please enter a branch name');
        return;
      }
      await invoke('git_create_branch', {
        repoPath: gitState.repoRoot,
        name,
        startPoint: commit.sha,
        checkout,
      });
      closeHistoryActionModal();
      await refreshAllGit();
      showToast((checkout ? 'Created & checked out ' : 'Created branch ') + name);
    },
  });
}

function openCreateTagModal(commit) {
  if (!commit) return;
  openHistoryActionModal({
    type: 'create-tag',
    title: '🏷️ Create Tag',
    commits: [commit],
    confirmLabel: 'Create Tag',
    fieldsHtml:
      '<div class="form-row">' +
        '<label for="histTagNameInput">Tag Name</label>' +
        '<input id="histTagNameInput" class="git-input" placeholder="v1.0.0" autocomplete="off" />' +
      '</div>' +
      '<div class="form-row">' +
        '<label for="histTagMessageInput">Annotation Message (optional — leave empty for lightweight tag)</label>' +
        '<textarea id="histTagMessageInput" class="git-textarea" rows="2" placeholder="Release notes or tag description"></textarea>' +
      '</div>',
    onMount: () => {
      const inp = document.getElementById('histTagNameInput');
      if (inp) setTimeout(() => inp.focus(), 20);
    },
    onConfirm: async () => {
      const name = (document.getElementById('histTagNameInput').value || '').trim();
      const message = (document.getElementById('histTagMessageInput').value || '').trim();
      if (!name) {
        showToast('Please enter a tag name');
        return;
      }
      await invoke('git_create_tag', {
        repoPath: gitState.repoRoot,
        sha: commit.sha,
        name,
        message,
      });
      closeHistoryActionModal();
      await refreshAllGit();
      showToast('Created tag ' + name + ' at ' + commit.shortSha);
    },
  });
}

async function openAmendCommitModal(commit) {
  if (!commit) return;
  let subject = commit.subject || '';
  let body = '';
  try {
    const info = await invoke('git_commit_message', { repoPath: gitState.repoRoot, sha: commit.sha });
    if (info) {
      subject = info.subject || subject;
      body = info.body || '';
    }
  } catch {}

  const stagedCount = (gitState.status && gitState.status.staged ? gitState.status.staged.length : 0);
  const stagedNotice = stagedCount > 0
    ? '<div class="ghd-callout"><span>ℹ️</span><span><strong>' + stagedCount + ' staged file' + (stagedCount === 1 ? '' : 's') + '</strong> will also be included in the amended commit.</span></div>'
    : '';

  openHistoryActionModal({
    type: 'amend',
    title: '✏️ Amend Commit',
    commits: [commit],
    confirmLabel: 'Amend Commit',
    fieldsHtml:
      stagedNotice +
      '<div class="form-row">' +
        '<label for="histAmendSummaryInput">Commit Summary</label>' +
        '<input id="histAmendSummaryInput" class="git-input" autocomplete="off" />' +
      '</div>' +
      '<div class="form-row">' +
        '<label for="histAmendDescInput">Description (optional)</label>' +
        '<textarea id="histAmendDescInput" class="git-textarea" rows="3"></textarea>' +
      '</div>' +
      '<label class="git-checkbox-row">' +
        '<input id="histAmendSkipHusky" type="checkbox"' + (el.skipHuskyCheck.checked ? ' checked' : '') + ' />' +
        '<span>Skip Husky / Hooks (<code>--no-verify</code>, <code>HUSKY=0</code>)</span>' +
      '</label>',
    onMount: () => {
      const sumEl = document.getElementById('histAmendSummaryInput');
      const descEl = document.getElementById('histAmendDescInput');
      if (sumEl) {
        sumEl.value = subject;
        setTimeout(() => { sumEl.focus(); sumEl.select(); }, 20);
      }
      if (descEl) descEl.value = body;
    },
    onConfirm: async () => {
      const message = (document.getElementById('histAmendSummaryInput').value || '').trim();
      const description = (document.getElementById('histAmendDescInput').value || '').trim();
      const skipHusky = document.getElementById('histAmendSkipHusky').checked;
      if (!message) {
        showToast('Commit summary is required');
        return;
      }
      await invoke('git_amend_commit', {
        repoPath: gitState.repoRoot,
        message,
        description,
        skipHusky,
      });
      closeHistoryActionModal();
      await refreshAllGit();
      showToast('Amended commit ' + commit.shortSha);
    },
  });
}

function openSquashSelectedModal(commitsChrono) {
  if (!commitsChrono || commitsChrono.length < 2) return;
  const defaultSummary = commitsChrono[0].subject || '';
  const defaultDesc = commitsChrono
    .slice(1)
    .map((c) => '- ' + c.subject)
    .join('\n');

  openHistoryActionModal({
    type: 'squash-selected',
    title: '🗜️ Squash ' + commitsChrono.length + ' Commits',
    commits: commitsChrono,
    confirmLabel: 'Squash ' + commitsChrono.length + ' Commits',
    fieldsHtml:
      '<div class="form-row">' +
        '<label for="histSquashSummaryInput">Squashed Commit Summary</label>' +
        '<input id="histSquashSummaryInput" class="git-input" placeholder="Combined commit summary" autocomplete="off" />' +
      '</div>' +
      '<div class="form-row">' +
        '<label for="histSquashDescInput">Description (optional)</label>' +
        '<textarea id="histSquashDescInput" class="git-textarea" rows="4"></textarea>' +
      '</div>' +
      '<label class="git-checkbox-row">' +
        '<input id="histSquashSkipHusky" type="checkbox"' + (el.skipHuskyCheck.checked ? ' checked' : '') + ' />' +
        '<span>Skip Husky / Hooks (<code>--no-verify</code>, <code>HUSKY=0</code>)</span>' +
      '</label>',
    onMount: () => {
      const sumEl = document.getElementById('histSquashSummaryInput');
      const descEl = document.getElementById('histSquashDescInput');
      if (sumEl) {
        sumEl.value = defaultSummary;
        setTimeout(() => { sumEl.focus(); sumEl.select(); }, 20);
      }
      if (descEl) descEl.value = defaultDesc;
    },
    onConfirm: async () => {
      const message = (document.getElementById('histSquashSummaryInput').value || '').trim();
      const description = (document.getElementById('histSquashDescInput').value || '').trim();
      const skipHusky = document.getElementById('histSquashSkipHusky').checked;
      if (!message) {
        showToast('Squashed commit summary is required');
        return;
      }
      try {
        const result = await invoke('git_squash_selected', {
          repoPath: gitState.repoRoot,
          shas: commitsChrono.map((c) => c.sha),
          message,
          description,
          skipHusky,
        });
        closeHistoryActionModal();
        gitState.selectedCommitShas = [];
        gitState.commitSelectionAnchor = -1;
        await refreshAllGit();
        const retainedAt = typeof result === 'string' && result.includes('Inspect or remove it at: ')
          ? result.split('Inspect or remove it at: ').pop()
          : null;
        showToast(retainedAt
          ? 'Squash succeeded; recovery workspace retained at: ' + retainedAt
          : 'Squashed ' + commitsChrono.length + ' commits');
      } catch (err) {
        try {
          await refreshAllGit();
        } catch (refreshErr) {
          showToast('Could not refresh repository state after squash failure: ' + parseRustError(refreshErr).message);
        }
        throw err;
      }
    },
  });
}

function openResetToCommitModal(commit) {
  if (!commit) return;
  openHistoryActionModal({
    type: 'reset',
    title: '⏪ Reset Current Branch to Commit',
    commits: [commit],
    confirmLabel: 'Reset (Mixed)',
    fieldsHtml:
      '<div class="git-reset-options">' +
        '<label class="git-reset-option">' +
          '<input type="radio" name="histResetMode" value="soft" />' +
          '<div>' +
            '<div class="git-reset-option-title">Soft (<code>--soft</code>)</div>' +
            '<div class="git-reset-option-desc">Move HEAD to this commit and keep all later changes staged.</div>' +
          '</div>' +
        '</label>' +
        '<label class="git-reset-option">' +
          '<input type="radio" name="histResetMode" value="mixed" checked />' +
          '<div>' +
            '<div class="git-reset-option-title">Mixed (<code>--mixed</code>)</div>' +
            '<div class="git-reset-option-desc">Move HEAD to this commit and keep later changes unstaged in your working tree.</div>' +
          '</div>' +
        '</label>' +
        '<label class="git-reset-option danger">' +
          '<input type="radio" name="histResetMode" value="hard" />' +
          '<div>' +
            '<div class="git-reset-option-title danger">Hard (<code>--hard</code>)</div>' +
            '<div class="git-reset-option-desc">Move HEAD to this commit and permanently discard all tracked changes after it.</div>' +
          '</div>' +
        '</label>' +
      '</div>',
    onMount: () => {
      document.querySelectorAll('input[name="histResetMode"]').forEach((radio) => {
        radio.onchange = () => {
          const mode = radio.value;
          const labelMap = { soft: 'Reset (Soft)', mixed: 'Reset (Mixed)', hard: 'Reset (Hard)' };
          el.histActionConfirmBtn.textContent = labelMap[mode] || 'Reset';
          el.histActionConfirmBtn.className = 'ghd-btn ' + (mode === 'hard' ? 'ghd-btn-danger' : 'ghd-btn-primary');
        };
      });
    },
    onConfirm: async () => {
      const checked = document.querySelector('input[name="histResetMode"]:checked');
      const mode = checked ? checked.value : 'mixed';
      if (mode === 'hard' && !confirm('Hard reset to ' + commit.shortSha + '? All uncommitted and subsequent tracked changes will be permanently discarded.')) {
        return;
      }
      await invoke('git_reset_to_commit', {
        repoPath: gitState.repoRoot,
        sha: commit.sha,
        mode,
      });
      closeHistoryActionModal();
      gitState.selectedCommitShas = [];
      gitState.commitSelectionAnchor = -1;
      await refreshAllGit();
      showToast('Reset (' + mode + ') to ' + commit.shortSha);
    },
  });
}

async function handleUndoCommit(commit) {
  if (!commit) return;
  try {
    const undone = await invoke('git_undo_commit', { repoPath: gitState.repoRoot });
    if (undone && undone.subject && !el.commitSummary.value.trim()) {
      el.commitSummary.value = undone.subject;
    }
    if (undone && undone.body && !el.commitDesc.value.trim()) {
      el.commitDesc.value = undone.body;
    }
    gitState.selectedCommitShas = [];
    gitState.commitSelectionAnchor = -1;
    await refreshAllGit();
    showToast('Undid commit ' + commit.shortSha + ' — changes are staged');
  } catch (err) {
    showToast('Undo commit failed: ' + parseRustError(err).message);
  }
}

async function handleCheckoutCommit(commit) {
  if (!commit) return;
  if (!confirm('Checkout commit ' + commit.shortSha + ' (' + commit.subject + ')?\n\nThis will put the repository in a detached HEAD state.')) {
    return;
  }
  try {
    await invoke('git_checkout_commit', { repoPath: gitState.repoRoot, sha: commit.sha });
    await refreshAllGit();
    showToast('Checked out commit ' + commit.shortSha + ' (detached HEAD)');
  } catch (err) {
    showToast('Checkout failed: ' + parseRustError(err).message);
  }
}

async function handleRevertSelectedCommits(commitsDisplayOrder) {
  if (!commitsDisplayOrder || !commitsDisplayOrder.length) return;
  const label = commitsDisplayOrder.length === 1
    ? commitsDisplayOrder[0].shortSha + ' (' + commitsDisplayOrder[0].subject + ')'
    : commitsDisplayOrder.length + ' selected commits';
  if (!confirm('Revert changes in ' + label + '?')) return;
  await runRevertAction({
    shas: commitsDisplayOrder.map((c) => c.sha),
    action: 'revert',
  });
}

async function runRevertAction({ shas = [], action = 'revert' }) {
  try {
    await invoke('git_revert', {
      repoPath: gitState.repoRoot,
      shas,
      action,
    });
    if (gitState.conflictModal.open) closeConflictModal();
    gitState.selectedCommitShas = [];
    gitState.commitSelectionAnchor = -1;
    await refreshAllGit();
    if (action === 'abort') showToast('Revert aborted');
    else if (action === 'skip') showToast('Skipped revert commit');
    else showToast(shas.length > 1 ? 'Reverted ' + shas.length + ' commits' : 'Reverted commit');
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Revert hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('revert');
      else await openConflictModal('revert');
    } else {
      showToast('Revert issue: ' + parsed.message);
    }
  }
}

function handleCommitRowClick(commit, idx, e) {
  if (e && e.shiftKey && gitState.commitSelectionAnchor >= 0) {
    if (window.getSelection) {
      const sel = window.getSelection();
      if (sel && sel.removeAllRanges) sel.removeAllRanges();
    }
    const start = Math.min(gitState.commitSelectionAnchor, idx);
    const end = Math.max(gitState.commitSelectionAnchor, idx);
    gitState.selectedCommitShas = gitState.commits.slice(start, end + 1).map((item) => item.sha);
    gitState.selectedCommitSha = commit.sha;
  } else if (e && (e.metaKey || e.ctrlKey)) {
    const exists = gitState.selectedCommitShas.includes(commit.sha);
    gitState.selectedCommitShas = exists
      ? gitState.selectedCommitShas.filter((s) => s !== commit.sha)
      : [...gitState.selectedCommitShas, commit.sha];
    gitState.commitSelectionAnchor = idx;
    gitState.selectedCommitSha = commit.sha;
  } else {
    gitState.selectedCommitShas = [commit.sha];
    gitState.commitSelectionAnchor = idx;
    gitState.selectedCommitSha = commit.sha;
  }
  renderCommitRows();
  selectCommit(commit);
}

async function refreshGitCommits() {
  const branch = el.historyBranchSelect.value || '';
  const commits = await invoke('git_commits', {
    repoPath: gitState.repoRoot,
    branch,
    limit: 50,
  });
  gitState.commits = commits || [];
  const validSet = new Set(gitState.commits.map((c) => c.sha));
  gitState.selectedCommitShas = gitState.selectedCommitShas.filter((sha) => validSet.has(sha));
  if (!validSet.has(gitState.selectedCommitSha)) {
    gitState.selectedCommitSha = null;
    gitState.commitSelectionAnchor = -1;
  }
  renderCommitRows();
}

async function selectCommit(commit) {
  gitState.selectedCommitSha = commit.sha;
  const selectedCommits = getSelectedCommitsChronological();
  const headTitle =
    selectedCommits.length > 1
      ? selectedCommits.length + ' commits selected — showing ' + commit.shortSha + ' (' + commit.subject + ')'
      : commit.shortSha + ' — ' + commit.subject;
  el.historyDiffHead.textContent = headTitle;
  el.historyDiffBody.innerHTML = '<div class="git-empty">Loading commit diff...</div>';
  try {
    const diff = await invoke('git_commit_diff', { repoPath: gitState.repoRoot, sha: commit.sha });
    if (gitState.selectedCommitSha !== commit.sha) return;
    renderHistoryCommitDiff(el.historyDiffHead, el.historyDiffBody, headTitle, diff);
    if (selectedCommits.length > 1) {
      const summary = document.createElement('div');
      summary.className = 'git-multi-summary';
      summary.innerHTML =
        '<div class="git-multi-summary-head">' +
          '<span>' + selectedCommits.length + ' commits selected (oldest → newest)</span>' +
          '<button id="gitMultiDiffCpBtn" class="git-btn git-btn-primary git-btn-sm">🍒 Cherry-pick ' + selectedCommits.length + ' commits…</button>' +
        '</div>' +
        '<div class="git-multi-summary-list">' +
          selectedCommits
            .map(
              (sc) =>
                '<div class="git-multi-summary-row">' +
                  '<span class="git-multi-summary-sha">' + escapeHtml(sc.shortSha) + '</span>' +
                  '<span>' + escapeHtml(sc.subject) + '</span>' +
                '</div>'
            )
            .join('') +
        '</div>';
      el.historyDiffBody.insertBefore(summary, el.historyDiffBody.firstChild);
      document.getElementById('gitMultiDiffCpBtn').onclick = () => openCherryPickModal(selectedCommits);
    }
  } catch (err) {
    if (gitState.selectedCommitSha !== commit.sha) return;
    el.historyDiffBody.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

// ---- Cherry-pick Modal ----
function openCherryPickModal(commitsList) {
  const commits = (commitsList || []).filter(Boolean);
  if (!commits.length) return;
  const sourceBranch = el.historyBranchSelect.value || (gitState.branches && gitState.branches.current) || '';
  const localBranches = (gitState.branches && gitState.branches.local) || [];
  const currentBranch = (gitState.branches && gitState.branches.current) || '';
  let defaultTarget = '';
  if (currentBranch && currentBranch !== sourceBranch) {
    defaultTarget = currentBranch;
  } else {
    const other = localBranches.find((b) => b.name !== sourceBranch);
    defaultTarget = other ? other.name : '';
  }

  gitState.cpModal = { open: true, commits, sourceBranch, targetBranch: defaultTarget, filter: '' };
  const n = commits.length;
  el.cpModalTitle.textContent = n === 1 ? '🍒 Cherry-pick 1 commit' : '🍒 Cherry-pick ' + n + ' commits';
  el.cpCommitPreview.innerHTML = commits
    .map(
      (c) =>
        '<div class="ghd-commit-preview-row">' +
          '<span class="ghd-commit-preview-sha">' + escapeHtml(c.shortSha) + '</span>' +
          '<span class="ghd-commit-preview-subj" title="' + escapeHtml(c.subject) + '">' + escapeHtml(c.subject) + '</span>' +
        '</div>'
    )
    .join('');
  el.cpBranchFilter.value = '';
  renderCherryPickBranchList();
  el.cpModal.classList.add('open');
  setTimeout(() => el.cpBranchFilter.focus(), 30);
}

function closeCherryPickModal() {
  gitState.cpModal.open = false;
  el.cpModal.classList.remove('open');
}

function updateCherryPickModalCta() {
  const n = gitState.cpModal.commits.length;
  const target = gitState.cpModal.targetBranch;
  const source = gitState.cpModal.sourceBranch;
  const commitWord = n === 1 ? '1 commit' : n + ' commits';

  if (target) {
    el.cpConfirmBtn.disabled = false;
    el.cpConfirmBtn.textContent = 'Copy ' + commitWord + ' to ' + target;
    el.cpCallout.innerHTML =
      '<span>🍒</span><span>Copy <strong>' + escapeHtml(commitWord) + '</strong>' +
      (source ? ' from <code>' + escapeHtml(source) + '</code>' : '') +
      ' to <code>' + escapeHtml(target) + '</code>.</span>';
  } else {
    el.cpConfirmBtn.disabled = true;
    el.cpConfirmBtn.textContent = 'Copy ' + commitWord;
    el.cpCallout.innerHTML = '<span>ℹ️</span><span>Select a target branch to copy ' + escapeHtml(commitWord) + ' to.</span>';
  }
}

function renderCherryPickBranchList() {
  const localBranches = (gitState.branches && gitState.branches.local) || [];
  const query = (gitState.cpModal.filter || '').trim().toLowerCase();
  const sourceBranch = gitState.cpModal.sourceBranch;
  const filtered = localBranches.filter((b) => !query || b.name.toLowerCase().includes(query));

  el.cpBranchList.innerHTML = '';
  const groupHead = document.createElement('div');
  groupHead.className = 'ghd-branch-group-label';
  groupHead.textContent = 'Local branches (' + filtered.length + ')';
  el.cpBranchList.appendChild(groupHead);

  if (!filtered.length) {
    el.cpBranchList.innerHTML += '<div class="git-empty">No matching local branches.</div>';
    updateCherryPickModalCta();
    return;
  }

  filtered.forEach((b) => {
    const isSameSource = Boolean(sourceBranch && b.name === sourceBranch);
    const isSelected = gitState.cpModal.targetBranch === b.name && !isSameSource;
    const row = document.createElement('div');
    row.className = 'ghd-branch-row' + (isSelected ? ' selected' : '') + (isSameSource ? ' disabled' : '');
    row.innerHTML =
      '<div class="ghd-branch-left">' +
        '<span>🌿</span>' +
        '<span class="ghd-branch-name"></span>' +
        (b.current ? '<span class="ghd-branch-pill">current</span>' : '') +
        (isSameSource ? '<span class="ghd-branch-pill">source</span>' : '') +
      '</div>' +
      '<span class="ghd-branch-meta"></span>';
    row.querySelector('.ghd-branch-name').textContent = b.name;
    row.querySelector('.ghd-branch-meta').textContent = (b.sha ? b.sha + ' · ' : '') + (b.subject || '');

    if (!isSameSource) {
      row.onclick = () => {
        gitState.cpModal.targetBranch = b.name;
        renderCherryPickBranchList();
      };
      row.ondblclick = () => {
        gitState.cpModal.targetBranch = b.name;
        confirmCherryPickModal();
      };
    }
    el.cpBranchList.appendChild(row);
  });
  updateCherryPickModalCta();
}

async function confirmCherryPickModal() {
  const targetBranch = gitState.cpModal.targetBranch;
  const shas = gitState.cpModal.commits.map((c) => c.sha);
  if (!targetBranch || !shas.length) return;
  closeCherryPickModal();
  await runCherryPickAction({ shas, targetBranch, action: 'pick' });
}

// ---- Conflict Resolution Modal ----
function getConflictOpLabels(op) {
  if (op === 'rebase') return { title: '⚠️ Resolve conflicts before rebasing', abort: 'Abort Rebase', cont: 'Continue Rebase' };
  if (op === 'revert') return { title: '⚠️ Resolve conflicts before reverting', abort: 'Abort Revert', cont: 'Continue Revert' };
  if (op === 'merge') return { title: '⚠️ Resolve conflicts before merging', abort: 'Close', cont: 'All Conflicts Resolved' };
  return { title: '⚠️ Resolve conflicts before cherry-picking', abort: 'Abort Cherry-pick', cont: 'Continue Cherry-pick' };
}

async function openConflictModal(preferredOp = null, focusFilePath = null) {
  gitState.conflictModal.open = true;
  gitState.conflictModal.trackedFiles = [];
  gitState.conflictModal.activeConflicts = {};
  gitState.conflictModal.editingFile = null;
  gitState.conflictModal.editingContent = '';
  el.inlineResolver.classList.remove('open');
  el.conflictModal.classList.add('open');
  await refreshConflictModal(preferredOp);
  if (focusFilePath) await openInlineConflictResolver(focusFilePath);
}

function closeConflictModal() {
  gitState.conflictModal.open = false;
  gitState.conflictModal.editingFile = null;
  el.inlineResolver.classList.remove('open');
  el.conflictModal.classList.remove('open');
}

async function refreshConflictModal(preferredOp = null) {
  try {
    const data = await invoke('git_conflicts', { repoPath: gitState.repoRoot });
    const op = data.operation || preferredOp || gitState.conflictModal.operation || 'cherry-pick';
    gitState.conflictModal.operation = op;

    const labels = getConflictOpLabels(op);
    el.conflictModalTitle.textContent = labels.title;
    el.conflictAbortBtn.textContent = labels.abort;
    el.conflictAbortBtn.style.display = op === 'merge' ? 'none' : '';
    el.conflictContinueBtn.textContent = labels.cont;

    const activeMap = {};
    (data.conflicts || []).forEach((f) => {
      activeMap[f.path] = f;
      if (!gitState.conflictModal.trackedFiles.includes(f.path)) {
        gitState.conflictModal.trackedFiles.push(f.path);
      }
    });
    gitState.conflictModal.activeConflicts = activeMap;

    const unresolvedCount = (data.conflicts || []).length;
    if (unresolvedCount > 0) {
      el.conflictSummaryBar.className = 'ghd-conflict-summary unresolved';
      el.conflictSummaryText.textContent = '⚠️ ' + unresolvedCount + (unresolvedCount === 1 ? ' conflicted file remaining' : ' conflicted files remaining');
      el.conflictContinueBtn.disabled = true;
    } else {
      el.conflictSummaryBar.className = 'ghd-conflict-summary resolved';
      el.conflictSummaryText.textContent = '✅ All conflicts resolved — ready to continue';
      el.conflictContinueBtn.disabled = false;
    }
    renderConflictFilesList();
  } catch (err) {
    showToast('Failed to inspect conflicts: ' + parseRustError(err).message);
  }
}

function renderConflictFilesList() {
  const tracked = gitState.conflictModal.trackedFiles;
  const activeMap = gitState.conflictModal.activeConflicts;
  el.conflictFilesList.innerHTML = '';

  if (!tracked.length) {
    el.conflictFilesList.innerHTML = '<div class="git-empty">No conflicted files detected.</div>';
    return;
  }

  tracked.forEach((filePath) => {
    const conflict = activeMap[filePath];
    const isResolved = !conflict;
    const isEditing = gitState.conflictModal.editingFile === filePath;
    const row = document.createElement('div');
    row.className = 'ghd-conflict-row' + (isEditing ? ' active' : '');

    const statusBadge = isResolved
      ? '<span class="ghd-conflict-badge ok">✓ Resolved</span>'
      : '<span class="ghd-conflict-badge warn">' +
          (conflict.binary
            ? 'Binary conflict'
            : conflict.markerCount == null
              ? (conflict.large ? 'Large file — markers not checked' : conflict.missing ? 'File missing' : 'Markers not checked')
              : conflict.markerCount > 0
                ? conflict.markerCount + (conflict.markerCount === 1 ? ' conflict' : ' conflicts')
                : 'Unstaged') +
        '</span>';

    row.innerHTML =
      '<div class="ghd-conflict-file-info">' +
        '<span>' + (isResolved ? '✅' : '⚠️') + '</span>' +
        '<span class="ghd-conflict-path"></span>' +
        statusBadge +
      '</div>' +
      '<div class="ghd-conflict-actions"></div>';

    row.querySelector('.ghd-conflict-path').textContent = filePath;
    const actions = row.querySelector('.ghd-conflict-actions');
    if (!isResolved) {
      const vsBtn = document.createElement('button');
      vsBtn.className = 'ghd-btn ghd-btn-sm';
      vsBtn.textContent = '💻 VS Code';
      vsBtn.onclick = () => invoke('open_external', { app: 'vscode', repoPath: gitState.repoRoot });
      actions.appendChild(vsBtn);

      const vsRustiumBtn = document.createElement('button');
      vsRustiumBtn.className = 'ghd-btn ghd-btn-sm';
      vsRustiumBtn.textContent = '🦀 VSRustium';
      vsRustiumBtn.onclick = () => invoke('open_external', { app: 'vsrustium', repoPath: gitState.repoRoot });
      actions.appendChild(vsRustiumBtn);

      if (!conflict.binary && !conflict.missing) {
        const resolveBtn = document.createElement('button');
        resolveBtn.className = 'ghd-btn ghd-btn-primary ghd-btn-sm';
        resolveBtn.textContent = isEditing ? 'Editing…' : 'Resolve';
        resolveBtn.onclick = () => openInlineConflictResolver(filePath);
        actions.appendChild(resolveBtn);
      }

      if (conflict.markerCount === 0 || conflict.missing) {
        const markBtn = document.createElement('button');
        markBtn.className = 'ghd-btn ghd-btn-success ghd-btn-sm';
        markBtn.textContent = '✓ Mark Resolved';
        markBtn.onclick = () => resolveConflictStrategy(filePath, 'mark-resolved');
        actions.appendChild(markBtn);
      } else if (conflict.markerCount == null && !conflict.binary) {
        const markBtn = document.createElement('button');
        markBtn.className = 'ghd-btn ghd-btn-success ghd-btn-sm';
        markBtn.textContent = '✓ Mark Resolved (unverified)';
        markBtn.onclick = () => {
          if (window.confirm('Conflict markers could not be checked. Mark this file resolved anyway?')) {
            resolveConflictStrategy(filePath, 'mark-resolved-allow-markers');
          }
        };
        actions.appendChild(markBtn);
      }
    }
    el.conflictFilesList.appendChild(row);
  });
}

function parseConflictHunks(text) {
  const regex = /^<{7}[^\r\n]*\r?\n([\s\S]*?)^={7}\r?\n([\s\S]*?)^>{7}[^\r\n]*(?:\r?\n|$)/gm;
  const hunks = [];
  let match;
  while ((match = regex.exec(text)) !== null) {
    hunks.push({ start: match.index, end: match.index + match[0].length, ours: match[1], theirs: match[2] });
  }
  return hunks;
}

function renderConflictHunks(text) {
  const hunks = parseConflictHunks(text);
  el.resolverHunks.innerHTML = '';
  el.resolverMarkerStatus.textContent =
    hunks.length === 0
      ? '✅ 0 conflict markers remaining'
      : '⚠️ ' + hunks.length + (hunks.length === 1 ? ' conflict block remaining' : ' conflict blocks remaining');

  hunks.forEach((hunk, i) => {
    const card = document.createElement('div');
    card.className = 'ghd-hunk-card';
    card.innerHTML =
      '<div class="ghd-hunk-bar">' +
        '<strong>Conflict #' + (i + 1) + '</strong>' +
        '<div style="display:flex;gap:5px;flex-wrap:wrap">' +
          '<button class="ghd-btn ghd-btn-sm accept-ours">Accept Current</button>' +
          '<button class="ghd-btn ghd-btn-sm accept-theirs">Accept Incoming</button>' +
          '<button class="ghd-btn ghd-btn-sm accept-both">Accept Both</button>' +
        '</div>' +
      '</div>' +
      '<div class="ghd-hunk-ours"></div>' +
      '<div class="ghd-hunk-theirs"></div>';
    card.querySelector('.ghd-hunk-ours').textContent = hunk.ours || '(empty — current)';
    card.querySelector('.ghd-hunk-theirs').textContent = hunk.theirs || '(empty — incoming)';
    card.querySelector('.accept-ours').onclick = () => applyHunkChoice(hunk, hunk.ours);
    card.querySelector('.accept-theirs').onclick = () => applyHunkChoice(hunk, hunk.theirs);
    card.querySelector('.accept-both').onclick = () => applyHunkChoice(hunk, hunk.ours + hunk.theirs);
    el.resolverHunks.appendChild(card);
  });
}

function countConflictMarkerLines(text) {
  return text.split(/\r?\n/).filter((line) => line.startsWith('<<<<<<<')).length;
}

function applyHunkChoice(hunk, replacement) {
  const current = el.resolverTextarea.value;
  const updated = current.slice(0, hunk.start) + replacement + current.slice(hunk.end);
  el.resolverTextarea.value = updated;
  gitState.conflictModal.editingContent = updated;
  renderConflictHunks(updated);
}

async function openInlineConflictResolver(filePath) {
  try {
    const data = await invoke('git_conflict_file', { repoPath: gitState.repoRoot, filePath });
    gitState.conflictModal.editingFile = filePath;
    gitState.conflictModal.editingContent = data.content || '';
    el.resolverFileName.textContent = filePath;
    el.resolverTextarea.value = gitState.conflictModal.editingContent;
    renderConflictHunks(gitState.conflictModal.editingContent);
    el.inlineResolver.classList.add('open');
    renderConflictFilesList();
  } catch (err) {
    showToast('Cannot open inline resolver: ' + parseRustError(err).message);
  }
}

async function resolveConflictStrategy(filePath, strategy, content = '') {
  try {
    await invoke('git_conflict_resolve', { repoPath: gitState.repoRoot, filePath, strategy, content });
    if (gitState.conflictModal.editingFile === filePath) {
      gitState.conflictModal.editingFile = null;
      el.inlineResolver.classList.remove('open');
    }
    await refreshGitStatus();
    await refreshConflictModal();
    showToast('Resolved ' + filePath);
  } catch (err) {
    showToast('Resolve failed: ' + parseRustError(err).message);
  }
}

// ---- Stashes ----
async function refreshGitStashes() {
  const stashes = await invoke('git_stashes', { repoPath: gitState.repoRoot });
  el.stashesCount.textContent = stashes.length ? '(' + stashes.length + ')' : '';
  el.stashesList.innerHTML = '';

  if (!stashes.length) {
    el.stashesList.innerHTML = '<div class="git-empty">No stashes saved.</div>';
    return;
  }

  stashes.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'git-item' + (gitState.selectedStashRef === s.ref ? ' active' : '');
    row.style.flexDirection = 'column';
    row.style.alignItems = 'stretch';
    row.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<span class="git-item-name" style="font-weight:600"></span>' +
        '<span style="font-size:10.5px;color:var(--muted)">' + escapeHtml(s.ref) + '</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:4px;margin-top:4px">' +
        '<span style="font-size:11px;color:var(--muted)">' + escapeHtml(s.relativeDate) + '</span>' +
        '<div style="display:flex;gap:4px">' +
          '<button class="git-btn git-btn-sm apply-btn">Apply</button>' +
          '<button class="git-btn git-btn-sm pop-btn">Pop</button>' +
          '<button class="git-btn git-btn-danger git-btn-sm drop-btn">Drop</button>' +
        '</div>' +
      '</div>';
    row.querySelector('.git-item-name').textContent = s.message;
    row.querySelector('.apply-btn').onclick = (e) => { e.stopPropagation(); runStashAction('apply', s.ref); };
    row.querySelector('.pop-btn').onclick = (e) => { e.stopPropagation(); runStashAction('pop', s.ref); };
    row.querySelector('.drop-btn').onclick = (e) => { e.stopPropagation(); runStashAction('drop', s.ref); };
    row.onclick = () => selectStash(s.ref);
    el.stashesList.appendChild(row);
  });
}

async function selectStash(ref) {
  gitState.selectedStashRef = ref;
  el.stashDiffHead.textContent = ref;
  el.stashDiffBody.innerHTML = '<div class="git-empty">Loading stash diff...</div>';
  try {
    const diff = await invoke('git_stash_diff', { repoPath: gitState.repoRoot, stashRef: ref });
    renderUnifiedDiff(el.stashDiffBody, diff);
  } catch (err) {
    el.stashDiffBody.innerHTML = '<div class="git-empty error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

async function runStashAction(action, stashRef, overrides = {}) {
  try {
    const message = overrides.message !== undefined ? overrides.message : el.stashMessage.value;
    const includeUntracked = overrides.includeUntracked !== undefined ? overrides.includeUntracked : el.stashUntracked.checked;
    const includeAll = overrides.includeAll !== undefined ? overrides.includeAll : el.stashAll.checked;
    await invoke('git_stash_action', {
      repoPath: gitState.repoRoot,
      action,
      stashRef,
      message,
      includeUntracked,
      includeAll,
    });
    if (action === 'push' && overrides.message === undefined) el.stashMessage.value = '';
    await refreshAllGit();
    showToast(overrides.toast || ('Stash ' + action + ' completed'));
  } catch (err) {
    showToast('Stash error: ' + parseRustError(err).message);
  }
}

async function runCherryPickAction({ shas = [], targetBranch = '', action = 'pick' }) {
  try {
    const res = await invoke('git_cherry_pick', {
      repoPath: gitState.repoRoot,
      shas,
      targetBranch,
      action,
    });
    if (gitState.conflictModal.open) closeConflictModal();
    gitState.selectedCommitShas = [];
    gitState.commitSelectionAnchor = -1;
    await refreshAllGit();
    if (action === 'abort') showToast('Cherry-pick aborted');
    else if (res && res.targetBranch) showToast('Copied ' + (res.count || 1) + ' commit(s) to ' + res.targetBranch);
    else showToast('Cherry-pick completed');
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Cherry-pick hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('cherry-pick');
      else await openConflictModal('cherry-pick');
    } else {
      showToast('Cherry-pick issue: ' + parsed.message);
    }
  }
}

async function runRebaseAction(action, targetBranch = '') {
  try {
    await invoke('git_rebase', { repoPath: gitState.repoRoot, targetBranch, action });
    el.rebasePanel.classList.remove('visible');
    if (gitState.conflictModal.open) closeConflictModal();
    await refreshAllGit();
    showToast('Rebase ' + action + ' completed');
  } catch (err) {
    const parsed = parseRustError(err);
    await refreshGitStatus();
    if (parsed.hasConflicts) {
      showToast('Rebase hit conflicts — resolve them in the popup');
      if (gitState.conflictModal.open) await refreshConflictModal('rebase');
      else await openConflictModal('rebase');
    } else {
      showToast('Rebase issue: ' + parsed.message);
    }
  }
}

async function refreshGitStatus() {
  const active = getActiveRepo();
  if (!active) return;
  const data = await invoke('git_status_and_creds', {
    repoPath: active.path,
    accountId: active.accountId || null,
  });
  gitState.repoRoot = data.repoRoot;
  gitState.status = data.status;
  gitState.credentials = data.credentials;

  el.repoName.textContent = active.name;
  el.repoPath.textContent = data.repoRoot;
  el.repoPath.title = data.repoRoot;

  renderCredentialsBanner(data.credentials);
  renderInProgressBanner(data.status);
  updatePushButtons(data.status);
  renderChangesList(data.status);
}

async function refreshAllGit() {
  await refreshGitStatus();
  await refreshGitBranches();
  await Promise.all([refreshGitCommits(), refreshGitStashes()]);
  if (typeof pollBranchCi === 'function') pollBranchCi();
}

function switchGitTab(tabName) {
  gitState.activeTab = tabName;
  el.gitView.querySelectorAll('[data-git-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-git-tab') === tabName);
  });
  el.tabChanges.style.display = tabName === 'changes' ? 'grid' : 'none';
  el.tabHistory.style.display = tabName === 'history' ? 'grid' : 'none';
  el.tabStashes.style.display = tabName === 'stashes' ? 'grid' : 'none';
}

// ---- Wire Events ----
el.addLocalRepoBtn.onclick = handleAddLocalRepo;
el.welcomeAddRepoBtn.onclick = handleAddLocalRepo;
el.openCloneModalBtn.onclick = openCloneModal;
el.welcomeCloneBtn.onclick = openCloneModal;
el.openAccountsBtn.onclick = openAccountsModal;
el.welcomeAccountsBtn.onclick = openAccountsModal;
document.getElementById('openCreateRepoBtn').onclick = () => openRepositoryModal('create');
document.getElementById('welcomeCreateRepoBtn').onclick = () => openRepositoryModal('create');
document.getElementById('publishRepositoryBtn').onclick = () => openRepositoryModal('publish');

el.repoFilterInput.oninput = () => {
  appState.repoFilter = el.repoFilterInput.value;
  renderRail();
};

// Accounts modal events
el.accountsModalCloseBtn.onclick = closeAccountsModal;
el.accountsDoneBtn.onclick = closeAccountsModal;
el.accountsModal.onclick = (e) => { if (e.target === el.accountsModal) closeAccountsModal(); };

document.querySelectorAll('[data-acct-mode]').forEach((btn) => {
  btn.onclick = () => {
    const mode = btn.getAttribute('data-acct-mode');
    document.querySelectorAll('[data-acct-mode]').forEach((b) => b.classList.toggle('active', b === btn));
    el.acctPatForm.style.display = mode === 'pat' ? 'flex' : 'none';
    el.acctOauthForm.style.display = mode === 'oauth' ? 'flex' : 'none';
  };
});

el.importGhCliBtn.onclick = async () => {
  el.importGhCliBtn.disabled = true;
  el.importGhCliBtn.textContent = 'Importing...';
  try {
    const imported = await invoke('github_import_gh_cli');
    const state = await invoke('get_app_state');
    applyAppState(state);
    renderAccountsList();
    if (getActiveRepo()) refreshGitStatus().catch(() => {});
    showToast('Imported ' + imported.length + ' account(s) from gh CLI');
  } catch (err) {
    showToast(parseRustError(err).message);
  } finally {
    el.importGhCliBtn.disabled = false;
    el.importGhCliBtn.textContent = '⚡ Import from gh CLI';
  }
};

el.patLoginBtn.onclick = async () => {
  const host = el.patHostInput.value.trim() || 'github.com';
  const token = el.patTokenInput.value.trim();
  if (!token) { showToast('Please enter a Personal Access Token'); return; }
  el.patLoginBtn.disabled = true;
  el.patLoginBtn.textContent = 'Signing in...';
  try {
    const acct = await invoke('github_login_pat', { host, token });
    el.patTokenInput.value = '';
    const state = await invoke('get_app_state');
    applyAppState(state);
    renderAccountsList();
    if (getActiveRepo()) refreshGitStatus().catch(() => {});
    showToast('Signed in as @' + acct.login);
  } catch (err) {
    showToast(parseRustError(err).message);
  } finally {
    el.patLoginBtn.disabled = false;
    el.patLoginBtn.textContent = 'Sign In with Token';
  }
};

el.oauthStartBtn.onclick = async () => {
  const host = el.oauthHostInput.value.trim() || 'github.com';
  const clientId = el.oauthClientIdInput.value.trim();
  if (!clientId) { showToast('Please enter your GitHub OAuth App Client ID'); return; }
  stopOauthPolling();
  el.oauthStartBtn.disabled = true;
  try {
    const started = await invoke('github_start_device_flow', { host, clientId });
    gitState.oauthDeviceData = { ...started, host, clientId };
    el.oauthUserCode.textContent = started.userCode;
    el.oauthPollStatus.textContent = 'Waiting for browser authorization...';
    el.oauthDeviceBox.style.display = 'block';
    openUrlInBrowser(started.verificationUri);

    const intervalMs = Math.max(5, started.interval || 5) * 1000;
    gitState.oauthPollTimer = setInterval(async () => {
      try {
        const poll = await invoke('github_poll_device_flow', {
          host,
          clientId,
          deviceCode: started.deviceCode,
        });
        el.oauthPollStatus.textContent = poll.message || poll.status;
        if (poll.status === 'authorized') {
          stopOauthPolling();
          el.oauthDeviceBox.style.display = 'none';
          const state = await invoke('get_app_state');
          applyAppState(state);
          renderAccountsList();
          if (getActiveRepo()) refreshGitStatus().catch(() => {});
          showToast('Signed in as @' + (poll.account ? poll.account.login : 'GitHub'));
        } else if (poll.status === 'expired' || poll.status === 'denied') {
          stopOauthPolling();
        }
      } catch (err) {
        stopOauthPolling();
        el.oauthPollStatus.textContent = parseRustError(err).message;
      }
    }, intervalMs);
  } catch (err) {
    showToast(parseRustError(err).message);
  } finally {
    el.oauthStartBtn.disabled = false;
  }
};

el.oauthCopyCodeBtn.onclick = () => {
  if (gitState.oauthDeviceData) {
    navigator.clipboard.writeText(gitState.oauthDeviceData.userCode);
    showToast('Copied code: ' + gitState.oauthDeviceData.userCode);
  }
};
el.oauthOpenBrowserBtn.onclick = () => {
  if (gitState.oauthDeviceData) openUrlInBrowser(gitState.oauthDeviceData.verificationUri);
};

// Clone modal events
el.cloneModalCloseBtn.onclick = closeCloneModal;
el.cloneCancelBtn.onclick = closeCloneModal;
el.cloneModal.onclick = (e) => { if (e.target === el.cloneModal) closeCloneModal(); };
el.cloneManageAccountsBtn.onclick = () => { closeCloneModal(); openAccountsModal(); };

document.querySelectorAll('[data-clone-tab]').forEach((btn) => {
  btn.onclick = () => setCloneMode(btn.getAttribute('data-clone-tab'));
});

el.cloneAccountSelect.onchange = () => {
  if (gitState.cloneModal.mode === 'github') loadCloneGithubRepos();
};
el.cloneRefreshReposBtn.onclick = loadCloneGithubRepos;
el.cloneRepoSearch.oninput = renderCloneGithubRepoList;

el.cloneUrlInput.oninput = () => {
  const val = el.cloneUrlInput.value.trim().replace(/\/+$/, '');
  const seg = val.split('/').pop() || '';
  const derived = seg.replace(/\.git$/i, '');
  if (derived) el.cloneFolderNameInput.value = derived;
};

el.cloneBrowseDirBtn.onclick = async () => {
  const dir = await openFolderDialog('Choose destination folder for clone');
  if (dir) el.cloneParentDirInput.value = dir;
};

el.cloneConfirmBtn.onclick = async () => {
  const url = el.cloneUrlInput.value.trim();
  const parentDir = el.cloneParentDirInput.value.trim();
  const folderName = el.cloneFolderNameInput.value.trim();
  const accountId = el.cloneAccountSelect.value || null;
  const configureIdentity = el.cloneConfigureIdentity.checked;

  if (!url) { showToast('Please select a repository or enter a Git URL'); return; }
  if (!parentDir) { showToast('Please choose a destination folder'); return; }

  el.cloneConfirmBtn.disabled = true;
  el.cloneStatusText.textContent = 'Cloning repository...';
  try {
    const saved = await invoke('clone_repository', {
      url,
      parentDir,
      folderName,
      accountId,
      configureIdentity,
    });
    const state = await invoke('get_app_state');
    applyAppState(state);
    closeCloneModal();
    await syncActiveRepoView();
    showToast('Cloned ' + saved.name);
  } catch (err) {
    el.cloneStatusText.textContent = '';
    showToast('Clone failed: ' + parseRustError(err).message);
  } finally {
    el.cloneConfirmBtn.disabled = false;
  }
};

// Git Studio events
el.refreshBtn.onclick = () => refreshAllGit().catch((e) => showToast(parseRustError(e).message));
el.openVsCodeBtn.onclick = () => invoke('open_external', { app: 'vscode', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openVsRustiumBtn.onclick = () => invoke('open_external', { app: 'vsrustium', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGhosttyBtn.onclick = () => invoke('open_external', { app: 'ghostty', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openTerminalBtn.onclick = () => invoke('open_external', { app: 'terminal', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openFinderBtn.onclick = () => invoke('open_external', { app: 'finder', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGithubBtn.onclick = () => invoke('open_external', { app: 'github', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));

el.gitView.querySelectorAll('[data-git-tab]').forEach((btn) => {
  btn.onclick = () => switchGitTab(btn.getAttribute('data-git-tab'));
});

el.changesDiffHead.oncontextmenu = (e) => {
  if (!gitState.selectedFile) return;
  e.preventDefault();
  e.stopPropagation();
  openFilePathContextMenu(e.clientX, e.clientY, gitState.selectedFile.path);
};

el.branchSelect.oncontextmenu = (e) => {
  e.preventDefault();
  e.stopPropagation();
  const name = el.branchSelect.value;
  const data = gitState.branches || {};
  const isLocal = (data.local || []).some((b) => b.name === name);
  openSimpleContextMenu(e.clientX, e.clientY, name, [
    { label: 'Copy Branch Name', onClick: () => copyWithToast(name, 'Copied branch name') },
    { sep: true },
    {
      label: 'Delete Local Branch…',
      danger: true,
      disabled: !isLocal || (data.local || []).length <= 1,
      title: isLocal ? 'Delete this branch locally (remote is untouched)' : 'Only local branches can be deleted',
      onClick: () => openDeleteBranchModal(name),
    },
  ]);
};

const repoContextHandler = (e) => {
  e.preventDefault();
  e.stopPropagation();
  openSimpleContextMenu(e.clientX, e.clientY, gitState.repoRoot, [
    { label: 'Copy Repository Path', onClick: () => copyWithToast(gitState.repoRoot, 'Copied repository path') },
  ]);
};
el.repoPath.oncontextmenu = repoContextHandler;
el.repoName.oncontextmenu = repoContextHandler;
el.repoPath.onclick = () => copyWithToast(gitState.repoRoot, 'Copied repository path');
el.repoPath.style.cursor = 'pointer';

el.branchSelect.onchange = async () => {
  try {
    await invoke('git_switch_branch', { repoPath: gitState.repoRoot, name: el.branchSelect.value });
    await refreshAllGit();
    showToast('Switched to ' + el.branchSelect.value);
  } catch (err) {
    showToast('Switch failed: ' + parseRustError(err).message);
    await refreshGitBranches();
  }
};

el.newBranchBtn.onclick = () => {
  el.rebasePanel.classList.remove('visible');
  el.branchPanel.classList.toggle('visible');
  el.newBranchInput.focus();
};
el.branchPanelCancelBtn.onclick = () => el.branchPanel.classList.remove('visible');

function getFallbackBranchName(excludeBranch) {
  const branches = gitState.branches;
  if (!branches) return '';
  const localNames = (branches.local || []).map((b) => b.name).filter((n) => n && n !== excludeBranch);
  if (branches.defaultBranch && branches.defaultBranch !== excludeBranch && localNames.includes(branches.defaultBranch)) {
    return branches.defaultBranch;
  }
  for (const candidate of ['main', 'master', 'develop', 'trunk']) {
    if (candidate !== excludeBranch && localNames.includes(candidate)) return candidate;
  }
  return localNames[0] || '';
}

function closeDeleteBranchModal() {
  el.deleteBranchModal.classList.remove('open');
  el.deleteBranchConfirmBtn.disabled = false;
  el.deleteBranchConfirmBtn.textContent = 'Delete Branch';
}

let deleteBranchTarget = '';

function openDeleteBranchModal(targetName) {
  const activeBranch = (gitState.branches && gitState.branches.current) || '';
  const currentBranch = typeof targetName === 'string' && targetName ? targetName : activeBranch;
  deleteBranchTarget = currentBranch;
  if (!currentBranch) {
    showToast('No active branch selected to delete');
    return;
  }
  const fallbackBranch = getFallbackBranchName(currentBranch);
  const isActive = currentBranch === activeBranch;
  if (isActive && !fallbackBranch) {
    showToast('Cannot delete the only local branch in this repository');
    return;
  }

  el.branchPanel.classList.remove('visible');
  el.rebasePanel.classList.remove('visible');
  el.deleteBranchMessage.innerHTML =
    '<span>⚠️</span><span>Are you sure you want to delete branch <strong>' +
    escapeHtml(currentBranch) +
    '</strong> from your local repository? The remote branch is not affected. This action cannot be undone.</span>';
  el.deleteBranchTargetNote.innerHTML = isActive
    ? 'After deleting, the repository will switch to <strong>' + escapeHtml(fallbackBranch) + '</strong>.'
    : '';
  el.deleteBranchForceCheck.checked = false;
  el.deleteBranchError.style.display = 'none';
  el.deleteBranchError.textContent = '';
  el.deleteBranchConfirmBtn.disabled = false;
  el.deleteBranchConfirmBtn.textContent = 'Delete Branch';
  el.deleteBranchModal.classList.add('open');
}

el.deleteBranchBtn.onclick = () => openDeleteBranchModal();
el.deleteBranchCloseBtn.onclick = closeDeleteBranchModal;
el.deleteBranchCancelBtn.onclick = closeDeleteBranchModal;
el.deleteBranchModal.onclick = (e) => {
  if (e.target === el.deleteBranchModal) closeDeleteBranchModal();
};
el.deleteBranchConfirmBtn.onclick = async () => {
  const currentBranch = deleteBranchTarget;
  if (!currentBranch) return;
  const force = el.deleteBranchForceCheck.checked;
  const wasActive = currentBranch === ((gitState.branches && gitState.branches.current) || '');
  el.deleteBranchConfirmBtn.disabled = true;
  el.deleteBranchConfirmBtn.textContent = 'Deleting…';
  el.deleteBranchError.style.display = 'none';
  try {
    const res = await invoke('git_delete_branch', {
      repoPath: gitState.repoRoot,
      name: currentBranch,
      force,
    });
    closeDeleteBranchModal();
    await refreshAllGit();
    showToast('Deleted local branch "' + res.deletedBranch + '"' + (deleteBranchTarget === res.currentBranch || !wasActive ? '' : ' and switched to "' + res.currentBranch + '"'));
  } catch (err) {
    el.deleteBranchConfirmBtn.disabled = false;
    el.deleteBranchConfirmBtn.textContent = 'Delete Branch';
    el.deleteBranchError.textContent = parseRustError(err).message;
    el.deleteBranchError.style.display = 'block';
  }
};
el.createBranchConfirmBtn.onclick = async () => {
  try {
    const name = el.newBranchInput.value.trim();
    await invoke('git_create_branch', {
      repoPath: gitState.repoRoot,
      name,
      startPoint: el.newBranchBase.value,
      checkout: true,
    });
    el.newBranchInput.value = '';
    el.branchPanel.classList.remove('visible');
    await refreshAllGit();
    showToast('Created & checked out ' + name);
  } catch (err) {
    showToast('Branch error: ' + parseRustError(err).message);
  }
};

el.rebaseOpenBtn.onclick = () => {
  el.branchPanel.classList.remove('visible');
  el.rebasePanel.classList.toggle('visible');
};
el.rebaseCancelBtn.onclick = () => el.rebasePanel.classList.remove('visible');
el.rebaseConfirmBtn.onclick = () => runRebaseAction('start', el.rebaseTargetSelect.value);

el.commitBtn.onclick = async () => {
  const message = el.commitSummary.value.trim();
  if (!message) { showToast('Please enter a commit summary'); return; }
  try {
    await invoke('git_commit', {
      repoPath: gitState.repoRoot,
      message,
      description: el.commitDesc.value.trim(),
      skipHusky: el.skipHuskyCheck.checked,
      stageAll: false,
    });
    el.commitSummary.value = '';
    el.commitDesc.value = '';
    await refreshAllGit();
    showToast('Committed changes' + (el.skipHuskyCheck.checked ? ' (skipped Husky)' : ''));
  } catch (err) {
    showToast('Commit failed: ' + parseRustError(err).message);
  }
};

async function doPushOrPublish({ force = false } = {}) {
  const isForce = force === true;
  const active = getActiveRepo();
  const branchName = (gitState.status && gitState.status.branch) || 'current branch';
  const destination = (gitState.status && gitState.status.upstream) || ('origin/' + branchName);
  if (
    isForce &&
    !confirm(
      'Force push "' +
        branchName +
        '" to "' +
        destination +
        '"?\n\nThis uses a lease-protected push and will be rejected if the remote branch changed since it was last fetched.'
    )
  ) {
    return;
  }
  try {
    const publish = !(gitState.status && gitState.status.upstream);
    const skipHusky = el.skipHuskyCheck.checked;
    const res = await invoke('git_push', {
      repoPath: gitState.repoRoot,
      publish,
      skipHusky,
      forceWithLease: isForce,
      accountId: active ? active.accountId : null,
    });
    await refreshAllGit();
    const actionLabel = isForce
      ? res.published
        ? 'Force published '
        : 'Force pushed '
      : res.published
        ? 'Published '
        : 'Pushed ';
    showToast(actionLabel + res.branch + (skipHusky ? ' (skipped Husky)' : ''));
  } catch (err) {
    showToast((isForce ? 'Force push failed: ' : 'Push failed: ') + parseRustError(err).message);
  }
}
el.pushHeaderBtn.onclick = () => doPushOrPublish();
el.publishBtn.onclick = () => doPushOrPublish();
el.forcePushHeaderBtn.onclick = () => doPushOrPublish({ force: true });
el.forcePushBtn.onclick = () => doPushOrPublish({ force: true });

el.fetchBtn.onclick = async () => {
  const active = getActiveRepo();
  try {
    await invoke('git_fetch_or_pull', {
      repoPath: gitState.repoRoot,
      action: 'fetch',
      accountId: active ? active.accountId : null,
    });
    await refreshAllGit();
    showToast('Fetched remotes');
  } catch (err) {
    showToast('Fetch failed: ' + parseRustError(err).message);
  }
};

el.pullBtn.onclick = async () => {
  const active = getActiveRepo();
  try {
    await invoke('git_fetch_or_pull', {
      repoPath: gitState.repoRoot,
      action: 'pull',
      accountId: active ? active.accountId : null,
    });
    await refreshAllGit();
    showToast('Pulled latest changes');
  } catch (err) {
    showToast('Pull failed: ' + parseRustError(err).message);
  }
};

el.historyBranchSelect.onchange = () => refreshGitCommits().catch((e) => showToast(parseRustError(e).message));
el.toggleSquashBtn.onclick = () => {
  el.squashBox.style.display = el.squashBox.style.display === 'flex' ? 'none' : 'flex';
};
el.squashConfirmBtn.onclick = async () => {
  try {
    const count = Number(el.squashCount.value);
    const message = el.squashMessage.value.trim();
    const result = await invoke('git_squash', {
      repoPath: gitState.repoRoot,
      count,
      message,
      skipHusky: el.skipHuskyCheck.checked,
    });
    el.squashMessage.value = '';
    el.squashBox.style.display = 'none';
    await refreshAllGit();
    const retainedAt = typeof result === 'string' && result.includes('Inspect or remove it at: ')
      ? result.split('Inspect or remove it at: ').pop()
      : null;
    showToast(retainedAt
      ? 'Squash succeeded; recovery workspace retained at: ' + retainedAt
      : 'Squashed last ' + count + ' commits');
  } catch (err) {
    try {
      await refreshAllGit();
    } catch (refreshErr) {
      showToast('Could not refresh repository state after squash failure: ' + parseRustError(refreshErr).message);
    }
    showToast('Squash failed: ' + parseRustError(err).message);
  }
};

el.stashAll.onchange = () => {
  if (el.stashAll.checked) {
    el.stashUntracked.checked = true;
    el.stashUntracked.disabled = true;
  } else {
    el.stashUntracked.disabled = false;
  }
};
el.stashPushBtn.onclick = () => runStashAction('push', 'stash@{0}');
el.changesStashAllBtn.onclick = () =>
  runStashAction('push', 'stash@{0}', {
    message: '',
    includeUntracked: true,
    includeAll: false,
    toast: 'All changes stashed',
  });

el.selectionCherryPickBtn.onclick = () => {
  const selected = getSelectedCommitsChronological();
  if (selected.length) openCherryPickModal(selected);
};
el.selectionClearBtn.onclick = () => {
  gitState.selectedCommitShas = [];
  gitState.commitSelectionAnchor = -1;
  renderCommitRows();
};

// Cherry-pick modal events
el.cpModalCloseBtn.onclick = closeCherryPickModal;
el.cpCancelBtn.onclick = closeCherryPickModal;
el.cpModal.onclick = (e) => { if (e.target === el.cpModal) closeCherryPickModal(); };
el.cpBranchFilter.oninput = () => {
  gitState.cpModal.filter = el.cpBranchFilter.value;
  renderCherryPickBranchList();
};
el.cpBranchFilter.onkeydown = (e) => {
  if (e.key === 'Enter' && gitState.cpModal.targetBranch) {
    e.preventDefault();
    confirmCherryPickModal();
  }
};
el.cpConfirmBtn.onclick = confirmCherryPickModal;

// Conflict modal events
el.conflictModalCloseBtn.onclick = closeConflictModal;
el.conflictCloseFooterBtn.onclick = closeConflictModal;
el.conflictModal.onclick = (e) => { if (e.target === el.conflictModal) closeConflictModal(); };
el.conflictRecheckBtn.onclick = async () => {
  await refreshGitStatus();
  await refreshConflictModal();
};
el.resolverCloseBtn.onclick = () => {
  gitState.conflictModal.editingFile = null;
  el.inlineResolver.classList.remove('open');
  renderConflictFilesList();
};
el.resolverTextarea.oninput = () => {
  gitState.conflictModal.editingContent = el.resolverTextarea.value;
  renderConflictHunks(el.resolverTextarea.value);
};
el.resolverUseOursBtn.onclick = () => {
  if (gitState.conflictModal.editingFile) resolveConflictStrategy(gitState.conflictModal.editingFile, 'ours');
};
el.resolverUseTheirsBtn.onclick = () => {
  if (gitState.conflictModal.editingFile) resolveConflictStrategy(gitState.conflictModal.editingFile, 'theirs');
};
el.resolverSaveBtn.onclick = () => {
  if (gitState.conflictModal.editingFile) {
    const content = el.resolverTextarea.value;
    const markerCount = countConflictMarkerLines(content);
    let strategy = 'content';
    if (markerCount > 0) {
      const confirmed = window.confirm(
        markerCount + ' conflict marker line(s) remain. Save and mark this file resolved anyway?'
      );
      if (!confirmed) return;
      strategy = 'content-allow-markers';
    }
    resolveConflictStrategy(gitState.conflictModal.editingFile, strategy, content);
  }
};
el.conflictAbortBtn.onclick = async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('abort');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'abort' });
  else if (op === 'revert') await runRevertAction({ action: 'abort' });
  else closeConflictModal();
};
el.conflictContinueBtn.onclick = async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('continue');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'continue' });
  else if (op === 'revert') await runRevertAction({ action: 'continue' });
  else closeConflictModal();
};

// History Action modal & context menu dismissal events
el.histActionCloseBtn.onclick = closeHistoryActionModal;
el.histActionCancelBtn.onclick = closeHistoryActionModal;
el.histActionModal.onclick = (e) => { if (e.target === el.histActionModal) closeHistoryActionModal(); };
el.histActionConfirmBtn.onclick = async () => {
  if (!gitState.historyActionModal.onConfirm) return;
  el.histActionConfirmBtn.disabled = true;
  try {
    await gitState.historyActionModal.onConfirm();
  } catch (err) {
    showToast('Action failed: ' + parseRustError(err).message);
  } finally {
    if (gitState.historyActionModal.open) {
      el.histActionConfirmBtn.disabled = false;
    }
  }
};
el.histActionFields.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') {
    e.preventDefault();
    el.histActionConfirmBtn.click();
  }
});

document.addEventListener('click', (e) => {
  if (el.commitContextMenu.classList.contains('open') && !el.commitContextMenu.contains(e.target)) {
    closeCommitContextMenu();
  }
});
window.addEventListener('blur', closeCommitContextMenu);
window.addEventListener('resize', closeCommitContextMenu);
el.commitsList.addEventListener('scroll', closeCommitContextMenu);

// Theme modal events
el.openThemeModalBtn.onclick = openThemeModal;
el.themeModalCloseBtn.onclick = closeThemeModal;
el.themeDoneBtn.onclick = closeThemeModal;
el.themeModal.onclick = (e) => { if (e.target === el.themeModal) closeThemeModal(); };

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    if (e.key === '+' || e.key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd') {
      e.preventDefault();
      zoomIn();
      return;
    }
    if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
      e.preventDefault();
      zoomOut();
      return;
    }
    if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
      e.preventDefault();
      resetZoom();
      return;
    }
  }

  if (e.key === 'Escape') {
    if (prUI.modal.classList.contains('open')) closePrModal();
    else if (el.commitContextMenu.classList.contains('open')) closeCommitContextMenu();
    else if (el.deleteBranchModal.classList.contains('open')) closeDeleteBranchModal();
    else if (gitState.historyActionModal.open) closeHistoryActionModal();
    else if (gitState.cpModal.open) closeCherryPickModal();
    else if (gitState.conflictModal.open) closeConflictModal();
    else if (gitState.cloneModal.open) closeCloneModal();
    else if (repositoryUI.Modal.classList.contains('open')) closeRepositoryModal();
    else if (el.accountsModal.classList.contains('open')) closeAccountsModal();
    else if (el.themeModal.classList.contains('open')) closeThemeModal();
  }
});


// ---- Pull Requests ----
const prUI = {
  modal: document.getElementById('prModal'),
  title: document.getElementById('prModalTitle'),
  backBtn: document.getElementById('prBackBtn'),
  refreshBtn: document.getElementById('prRefreshBtn'),
  webBtn: document.getElementById('prOpenWebBtn'),
  closeBtn: document.getElementById('prCloseBtn'),
  listView: document.getElementById('prListView'),
  detailView: document.getElementById('prDetailView'),
  list: document.getElementById('prList'),
  filter: document.getElementById('prFilterInput'),
  stateSeg: document.getElementById('prStateSeg'),
};
const prState = { listState: 'open', pulls: [], webUrl: '', number: null, tab: 'conversation', detail: null, comments: null, checks: null, checksTimer: null, expandedChecks: new Set() };

function prArgs(extra) {
  const active = getActiveRepo();
  return Object.assign({ repoPath: gitState.repoRoot || (active && active.path), accountId: (active && active.accountId) || null }, extra || {});
}

function prRelTime(iso) {
  if (!iso) return '';
  const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [name, size] of units) {
    if (secs >= size) { const n = Math.floor(secs / size); return n + ' ' + name + (n > 1 ? 's' : '') + ' ago'; }
  }
  return 'just now';
}

function prStatus(pr) {
  if (pr.merged) return 'merged';
  if (pr.state === 'closed') return 'closed';
  return pr.draft ? 'draft' : 'open';
}

function prCheckIcon(state) {
  return { success: '✔', failure: '✖', pending: '●', skipped: '⊘' }[state] || '○';
}

function prStopPolling() {
  if (prState.checksTimer) { clearInterval(prState.checksTimer); prState.checksTimer = null; }
}

function closePrModal() {
  prStopPolling();
  prUI.modal.classList.remove('open');
}

function openPrModal() {
  if (!getActiveRepo()) return;
  prUI.modal.classList.add('open');
  showPrList();
}

function showPrList() {
  prStopPolling();
  prState.number = null;
  prUI.title.textContent = '🔃 Pull Requests';
  prUI.backBtn.style.display = 'none';
  prUI.listView.style.display = '';
  prUI.detailView.style.display = 'none';
  loadPrList();
}

async function loadPrList() {
  prUI.list.innerHTML = '<div class="pr-empty">Loading pull requests…</div>';
  try {
    const data = await invoke('pr_list', prArgs({ state: prState.listState }));
    prState.pulls = data.pulls || [];
    prState.webUrl = data.webUrl || '';
    renderPrList();
  } catch (err) {
    prUI.list.innerHTML = '<div class="pr-empty pr-error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

function renderPrList() {
  const q = prUI.filter.value.trim().toLowerCase();
  const rows = prState.pulls.filter((pr) => !q ||
    ('#' + pr.number + ' ' + pr.title + ' ' + pr.author + ' ' + pr.headRef + ' ' + pr.baseRef).toLowerCase().includes(q));
  if (!rows.length) {
    prUI.list.innerHTML = '<div class="pr-empty">No pull requests found.</div>';
    return;
  }
  prUI.list.innerHTML = '';
  rows.forEach((pr) => {
    const st = prStatus(pr);
    const row = document.createElement('div');
    row.className = 'pr-row';
    const labels = (pr.labels || []).map((l) => '<span class="pr-label">' + escapeHtml(l.name) + '</span>').join('');
    row.innerHTML =
      '<span class="pr-icon ' + st + '">' + (st === 'merged' ? '⑂' : '⇅') + '</span>' +
      '<div style="min-width:0;flex:1"><div class="pr-row-title">' + escapeHtml(pr.title) + (pr.draft ? ' <span class="pr-label">Draft</span>' : '') + labels + '</div>' +
      '<div class="pr-row-meta">#' + pr.number + ' opened ' + escapeHtml(prRelTime(pr.createdAt)) + ' by ' + escapeHtml(pr.author) +
      ' · ' + escapeHtml(pr.headRef) + ' → ' + escapeHtml(pr.baseRef) + '</div></div>';
    row.onclick = () => openPrDetail(pr.number);
    prUI.list.appendChild(row);
  });
}

async function openPrDetail(number, tab) {
  prStopPolling();
  prState.number = number;
  prState.tab = tab || 'conversation';
  prState.expandedChecks = new Set();
  prState.detail = prState.comments = prState.checks = null;
  prUI.backBtn.style.display = '';
  prUI.listView.style.display = 'none';
  prUI.detailView.style.display = '';
  prUI.title.textContent = '🔃 Pull Request #' + number;
  prUI.detailView.innerHTML = '<div class="pr-empty">Loading…</div>';
  await reloadPrDetail();
}

async function reloadPrDetail() {
  const number = prState.number;
  if (number == null) return;
  try {
    const detail = await invoke('pr_detail', prArgs({ number }));
    if (prState.number !== number) return;
    prState.detail = detail;
    renderPrDetail();
    const [comments, checks] = await Promise.all([
      invoke('pr_comments', prArgs({ number })).catch((e) => ({ error: parseRustError(e).message })),
      invoke('pr_checks', prArgs({ sha: detail.headSha })).catch((e) => ({ error: parseRustError(e).message })),
    ]);
    if (prState.number !== number) return;
    prState.comments = comments;
    prState.checks = checks;
    renderPrDetail();
    prStopPolling();
    if (checks && checks.overall === 'pending' && detail.state === 'open') {
      prState.checksTimer = setInterval(refreshPrChecks, 15000);
    }
  } catch (err) {
    if (prState.number !== number) return;
    prUI.detailView.innerHTML = '<div class="pr-empty pr-error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

async function refreshPrChecks() {
  const d = prState.detail;
  if (!d || !prUI.modal.classList.contains('open') || prState.number !== d.number) return prStopPolling();
  try {
    const checks = await invoke('pr_checks', prArgs({ sha: d.headSha }));
    if (prState.number !== d.number) return;
    prState.checks = checks;
    if (checks.overall !== 'pending') prStopPolling();
    if (!prUI.detailView.contains(document.activeElement) || document.activeElement.tagName === 'BODY') renderPrDetail();
  } catch {}
}

function renderPrBody(text) {
  return text && text.trim() ? escapeHtml(text) : '';
}

function renderPrHunk(hunk) {
  if (!hunk) return '';
  const lines = hunk.split('\n').slice(-6).map((l) => {
    const cls = l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '';
    return '<span class="' + cls + '">' + escapeHtml(l) + '</span>';
  });
  return '<pre class="pr-hunk">' + lines.join('\n') + '</pre>';
}

function renderPrComment(c) {
  const avatar = c.avatar ? '<img class="pr-avatar" src="' + escapeHtml(c.avatar) + '" alt="" />' : '';
  let head = avatar + '<strong>' + escapeHtml(c.author) + '</strong>';
  if (c.kind === 'review') {
    const labelMap = { APPROVED: 'approved', CHANGES_REQUESTED: 'requested changes', COMMENTED: 'reviewed', DISMISSED: 'review dismissed' };
    head += ' <span class="pr-review-state ' + escapeHtml(c.state) + '">' + escapeHtml(labelMap[c.state] || c.state.toLowerCase()) + '</span>';
  } else if (c.kind === 'inline') {
    head += ' commented on <code>' + escapeHtml(c.path) + (c.line ? ':' + c.line : '') + '</code>';
  } else {
    head += ' commented';
  }
  head += ' · ' + escapeHtml(prRelTime(c.createdAt));
  const link = c.htmlUrl ? '<a style="margin-left:auto;cursor:pointer;color:var(--accent-fg)" data-open-url="' + escapeHtml(c.htmlUrl) + '">↗</a>' : '';
  const body = renderPrBody(c.body);
  return '<div class="pr-card"><div class="pr-card-head">' + head + link + '</div>' +
    (c.kind === 'inline' ? renderPrHunk(c.diffHunk) : '') +
    (body ? '<div class="pr-card-body">' + body + '</div>' : '') + '</div>';
}

function prFormatDuration(secs) {
  if (secs == null) return '';
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return m ? m + 'm ' + s + 's' : s + 's';
}

function prCheckLabel(c) {
  const dur = prFormatDuration(c.durationSecs);
  const inDur = dur ? ' in ' + dur : '';
  if (c.state === 'pending') return 'In progress';
  if (c.state === 'success') return 'Successful' + inDur;
  if (c.state === 'skipped') return c.conclusion === 'neutral' ? 'Neutral' : 'Skipped';
  if (c.conclusion === 'cancelled') return 'Cancelled' + inDur;
  if (c.conclusion === 'timed_out') return 'Timed out' + inDur;
  return 'Failed' + inDur;
}

function prChecksCounts(checks) {
  const n = (s) => checks.items.filter((i) => i.state === s).length;
  const parts = [];
  if (n('success')) parts.push(n('success') + ' successful');
  if (n('failure')) parts.push(n('failure') + ' failing');
  if (n('pending')) parts.push(n('pending') + ' in progress');
  if (n('skipped')) parts.push(n('skipped') + ' skipped');
  const last = parts.pop();
  return (parts.length ? parts.join(', ') + ' and ' : '') + last + ' checks';
}

function prDonutStyle(checks) {
  const total = checks.items.length || 1;
  const colors = [['success', '#3fb950'], ['skipped', '#6e7681'], ['pending', '#d29922'], ['failure', '#f85149']];
  let acc = 0;
  const stops = [];
  colors.forEach(([state, color]) => {
    const share = (checks.items.filter((i) => i.state === state).length / total) * 100;
    if (share > 0) { stops.push(color + ' ' + acc + '% ' + (acc + share) + '%'); acc += share; }
  });
  return 'background:conic-gradient(' + stops.join(',') + ')';
}

function renderPrChecks() {
  const checks = prState.checks;
  if (!checks) return '<div class="pr-empty">Loading checks…</div>';
  if (checks.error) return '<div class="pr-empty pr-error">' + escapeHtml(checks.error) + '</div>';
  if (!checks.items.length) return '<div class="pr-empty">No CI checks reported for this commit.</div>';
  const titles = {
    success: 'All checks have passed',
    failure: 'Some checks were not successful',
    pending: "Some checks haven't completed yet",
  };
  const rank = { failure: 0, pending: 1, success: 2, skipped: 3 };
  const groups = new Map();
  checks.items.forEach((c, idx) => {
    c._idx = idx;
    const g = c.group || 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(c);
  });
  const names = [...groups.keys()].sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
  const rows = names.map((g) => '<div class="pr-group">' + escapeHtml(g) + '</div>' +
    groups.get(g).sort((a, b) => (rank[a.state] - rank[b.state]) || a.name.localeCompare(b.name)).map((c) => {
      const open = prState.expandedChecks.has(c._idx);
      const body = [c.detail, c.summary].filter(Boolean).join('\n\n');
      return '<div class="pr-check" data-pr-check="' + c._idx + '"><span class="pr-check-icon pr-st-' + c.state + '">' + prCheckIcon(c.state) + '</span>' +
        '<div><div class="pr-check-name">' + escapeHtml(c.name) + '</div><div class="pr-row-meta" style="margin:0">' + escapeHtml(prCheckLabel(c)) + '</div></div>' +
        '<span class="pr-check-chevron">' + (open ? '⌃' : '⌄') + '</span></div>' +
        (open ? '<div class="pr-check-detail">' + (body ? escapeHtml(body) + '\n\n' : '') +
          (c.url ? '<a data-open-url="' + escapeHtml(c.url) + '">View details on GitHub ↗</a>' : '') + '</div>' : '');
    }).join('')).join('');
  return '<div><div class="pr-checks-head"><div class="pr-donut" style="' + prDonutStyle(checks) + '"></div>' +
    '<div style="flex:1"><div class="pr-checks-title ' + checks.overall + '">' + escapeHtml(titles[checks.overall] || 'Checks') + '</div>' +
    '<div class="pr-checks-sub">' + escapeHtml(prChecksCounts(checks)) + '</div></div>' +
    '<button class="ghd-btn" data-pr-act="rerun">↻ Re-run Checks</button></div>' +
    '<div class="pr-checks-box">' + rows + '</div></div>';
}

function prChecksSummary() {
  const c = prState.checks;
  if (!c || c.error) return { text: c && c.error ? 'Checks unavailable' : 'Checking CI…', state: 'pending' };
  const n = (s) => c.items.filter((i) => i.state === s).length;
  if (c.overall === 'none') return { text: 'No checks', state: 'skipped' };
  if (c.overall === 'failure') return { text: n('failure') + ' failing, ' + n('success') + ' passing', state: 'failure' };
  if (c.overall === 'pending') return { text: n('pending') + ' pending, ' + n('success') + ' passing', state: 'pending' };
  return { text: 'All ' + n('success') + ' checks passed', state: 'success' };
}

function renderPrMergeBox(d) {
  if (d.merged) {
    return '<div class="pr-merge-box done"><strong>⑂ Merged' + (d.mergedBy ? ' by ' + escapeHtml(d.mergedBy) : '') + '</strong>' +
      '<span class="pr-row-meta">' + escapeHtml(prRelTime(d.mergedAt)) + ' into ' + escapeHtml(d.baseRef) + '</span></div>';
  }
  if (d.state === 'closed') {
    return '<div class="pr-merge-box blocked"><strong>This pull request is closed.</strong>' +
      '<div class="pr-merge-row"><button class="ghd-btn" data-pr-act="reopen">Reopen pull request</button></div></div>';
  }
  const checks = prChecksSummary();
  const methods = [['merge', 'Create a merge commit'], ['squash', 'Squash and merge'], ['rebase', 'Rebase and merge']]
    .filter(([m]) => d.allowedMethods[m]);
  let status;
  let ready = true;
  if (d.draft) { status = '⚠ This pull request is a draft.'; ready = false; }
  else if (d.mergeable === false || d.mergeableState === 'dirty') { status = '✖ This branch has conflicts that must be resolved.'; ready = false; }
  else if (d.mergeableState === 'blocked') { status = '⚠ Merging is blocked (required reviews or checks are not satisfied).'; ready = false; }
  else if (d.mergeable === null) { status = '… Mergeability is still being computed. Refresh in a moment.'; }
  else if (d.mergeableState === 'behind') { status = '⚠ This branch is behind the base branch.'; }
  else status = '✔ This branch has no conflicts with the base branch.';
  const canMerge = d.canMerge && methods.length > 0;
  const preferred = prState.mergeMethod && methods.some(([m]) => m === prState.mergeMethod) ? prState.mergeMethod : (methods[0] || ['merge'])[0];
  return '<div class="pr-merge-box ' + (ready && checks.state !== 'failure' ? 'ready' : 'blocked') + '">' +
    '<div><span class="pr-st-' + checks.state + '">' + prCheckIcon(checks.state) + '</span> <strong>CI:</strong> ' + escapeHtml(checks.text) + '</div>' +
    '<div>' + escapeHtml(status) + '</div>' +
    (canMerge
      ? '<div class="pr-merge-row"><select id="prMergeMethod" class="git-select">' +
        methods.map(([m, label]) => '<option value="' + m + '"' + (m === preferred ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>' +
        '<button class="ghd-btn ghd-btn-success" data-pr-act="merge"' + (ready ? '' : ' title="GitHub may reject this merge"') + '>' + (ready && checks.state !== 'failure' ? 'Merge pull request' : 'Merge anyway') + '</button>' +
        '<button class="ghd-btn" data-pr-act="close">Close pull request</button></div>' +
        '<div id="prMergeExtra" style="display:none;gap:8px;flex-direction:column"><input type="text" id="prMergeTitle" placeholder="Commit title (optional)" />' +
        '<textarea id="prMergeMessage" rows="3" placeholder="Commit message (optional)"></textarea></div>'
      : '<div class="pr-row-meta">You do not have permission to merge this pull request.</div>') +
    '<div id="prMergeError" class="pr-error" style="display:none"></div></div>';
}

function renderPrDetail() {
  const d = prState.detail;
  if (!d) return;
  const st = prStatus(d);
  const stLabel = { open: 'Open', closed: 'Closed', merged: 'Merged', draft: 'Draft' }[st];
  const comments = prState.comments;
  const commentCount = Array.isArray(comments) ? comments.length : 0;
  const checks = prChecksSummary();
  const prevText = document.getElementById('prNewComment') ? document.getElementById('prNewComment').value : '';
  let tabBody;
  if (prState.tab === 'checks') {
    tabBody = renderPrChecks();
  } else {
    const body = renderPrBody(d.body);
    tabBody = '<div class="pr-card"><div class="pr-card-head"><strong>' + escapeHtml(d.author) + '</strong> opened ' + escapeHtml(prRelTime(d.createdAt)) + '</div>' +
      '<div class="pr-card-body' + (body ? '' : ' empty') + '">' + (body || 'No description provided.') + '</div></div>' +
      (!comments ? '<div class="pr-empty">Loading comments…</div>'
        : comments.error ? '<div class="pr-empty pr-error">' + escapeHtml(comments.error) + '</div>'
        : comments.map(renderPrComment).join('')) +
      '<div class="pr-comment-box"><textarea id="prNewComment" rows="3" placeholder="Leave a comment"></textarea>' +
      '<button class="ghd-btn ghd-btn-primary" data-pr-act="comment">Comment</button></div>';
  }
  const labels = (d.labels || []).map((l) => '<span class="pr-label">' + escapeHtml(l.name) + '</span>').join('');
  prUI.detailView.innerHTML =
    '<div><div class="pr-title-line">' + escapeHtml(d.title) + ' <span style="color:var(--muted);font-weight:400">#' + d.number + '</span></div>' +
    '<div class="pr-sub"><span class="pr-badge ' + st + '">' + stLabel + '</span>' +
    '<span><strong>' + escapeHtml(d.author) + '</strong> wants to merge ' + d.commits + ' commit' + (d.commits === 1 ? '' : 's') +
    ' from <code>' + escapeHtml(d.headRef) + '</code> into <code>' + escapeHtml(d.baseRef) + '</code></span>' +
    '<span>+' + d.additions + ' −' + d.deletions + ' · ' + d.changedFiles + ' files</span>' + labels + '</div></div>' +
    renderPrMergeBox(d) +
    '<div class="pr-tabs"><button data-pr-tab="conversation" class="' + (prState.tab === 'conversation' ? 'active' : '') + '">Conversation' + (commentCount ? ' (' + commentCount + ')' : '') + '</button>' +
    '<button data-pr-tab="checks" class="' + (prState.tab === 'checks' ? 'active' : '') + '"><span class="pr-st-' + checks.state + '">' + prCheckIcon(checks.state) + '</span> Checks</button></div>' +
    tabBody;
  const newComment = document.getElementById('prNewComment');
  if (newComment && prevText) newComment.value = prevText;
  prUI.webBtn.dataset.url = d.htmlUrl || '';
}

async function prRunAction(btn) {
  const d = prState.detail;
  const act = btn.getAttribute('data-pr-act');
  const errEl = document.getElementById('prMergeError');
  const showErr = (msg) => { if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; } else showToast(msg); };
  btn.disabled = true;
  try {
    if (act === 'merge') {
      const methodEl = document.getElementById('prMergeMethod');
      const method = methodEl.value;
      prState.mergeMethod = method;
      const extra = document.getElementById('prMergeExtra');
      if (extra.style.display === 'none' && method !== 'rebase') {
        // First click reveals optional commit message fields, second confirms.
        extra.style.display = 'flex';
        btn.textContent = 'Confirm ' + (method === 'squash' ? 'squash and merge' : 'merge');
        btn.disabled = false;
        return;
      }
      btn.textContent = 'Merging…';
      const res = await invoke('pr_merge', prArgs({
        number: d.number, method,
        title: (document.getElementById('prMergeTitle') || {}).value || null,
        message: (document.getElementById('prMergeMessage') || {}).value || null,
        sha: d.headSha,
      }));
      showToast(res.merged ? 'Merged pull request #' + d.number : (res.message || 'Merge did not complete'));
      await refreshAllGit().catch(() => {});
      await reloadPrDetail();
    } else if (act === 'close' || act === 'reopen') {
      await invoke('pr_set_state', prArgs({ number: d.number, state: act === 'close' ? 'closed' : 'open' }));
      showToast((act === 'close' ? 'Closed' : 'Reopened') + ' pull request #' + d.number);
      await reloadPrDetail();
    } else if (act === 'rerun') {
      const n = await invoke('pr_rerun_checks', prArgs({ sha: d.headSha }));
      showToast('Re-running ' + n + ' workflow' + (n === 1 ? '' : 's'));
      await new Promise((r) => setTimeout(r, 2000));
      await reloadPrDetail();
      pollBranchCi();
    } else if (act === 'comment') {
      const box = document.getElementById('prNewComment');
      const body = box.value.trim();
      if (!body) { btn.disabled = false; return; }
      await invoke('pr_add_comment', prArgs({ number: d.number, body }));
      box.value = '';
      prState.comments = await invoke('pr_comments', prArgs({ number: d.number }));
      renderPrDetail();
    }
  } catch (err) {
    btn.disabled = false;
    if (act === 'merge') btn.textContent = 'Merge pull request';
    if (act === 'rerun') { showToast(parseRustError(err).message); return; }
    showErr(parseRustError(err).message);
  }
}

prUI.detailView.addEventListener('click', (e) => {
  const link = e.target.closest('[data-open-url]');
  if (link) { openUrlInBrowser(link.getAttribute('data-open-url')); return; }
  const chk = e.target.closest('[data-pr-check]');
  if (chk) {
    const i = Number(chk.getAttribute('data-pr-check'));
    if (prState.expandedChecks.has(i)) prState.expandedChecks.delete(i); else prState.expandedChecks.add(i);
    renderPrDetail();
    return;
  }
  const tab = e.target.closest('[data-pr-tab]');
  if (tab) { prState.tab = tab.getAttribute('data-pr-tab'); renderPrDetail(); return; }
  const act = e.target.closest('[data-pr-act]');
  if (act) prRunAction(act);
});
prUI.stateSeg.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pr-state]');
  if (!b) return;
  prState.listState = b.getAttribute('data-pr-state');
  prUI.stateSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
  loadPrList();
});
prUI.filter.oninput = renderPrList;
prUI.backBtn.onclick = showPrList;
prUI.closeBtn.onclick = closePrModal;
prUI.modal.onclick = (e) => { if (e.target === prUI.modal) closePrModal(); };
prUI.refreshBtn.onclick = () => (prState.number != null ? reloadPrDetail() : loadPrList());
prUI.webBtn.onclick = () => {
  const url = prState.number != null ? prUI.webBtn.dataset.url : prState.webUrl && prState.webUrl + '/pulls';
  if (url) openUrlInBrowser(url);
};
document.getElementById('gitPrOpenBtn').onclick = openPrModal;


// ---- Branch CI badge + notifications ----
const prBadge = document.getElementById('gitPrBadge');
const ciSeen = new Map(); // "<repo>#<pr>:<sha>" -> last overall state
let ciPolling = false;

function updatePrBadge(status) {
  if (!status || !status.pr) { prBadge.style.display = 'none'; prBadge.dataset.number = ''; return; }
  const overall = (status.checks && status.checks.overall) || 'none';
  prBadge.style.display = '';
  prBadge.dataset.number = status.pr.number;
  prBadge.innerHTML = '#' + status.pr.number + '<span class="pr-dot ' + overall + '"></span>';
  const txt = { success: 'All checks passed', failure: 'Some checks failed', pending: 'Checks in progress', none: 'No checks' }[overall];
  prBadge.title = 'PR #' + status.pr.number + ' · ' + txt + ' (click for details)';
}

function notifyCi(title, body) {
  showToast(title + ' — ' + body);
  invoke('notify_user', { title, body }).catch(() => {});
}

function handleCiTransition(status) {
  const checks = status.checks;
  if (!checks || checks.error || !checks.items) return;
  const pr = status.pr;
  const key = gitState.repoRoot + '#' + pr.number + ':' + pr.headSha;
  const prev = ciSeen.get(key);
  const now = checks.overall;
  ciSeen.set(key, now);
  if (prev === undefined || prev === now) return; // first observation or no change
  const label = '#' + pr.number + ' ' + pr.title;
  if (now === 'failure') {
    const failed = checks.items.filter((i) => i.state === 'failure').map((i) => i.name);
    notifyCi('❌ CI failed on ' + label, failed.slice(0, 3).join(', ') + (failed.length > 3 ? ' +' + (failed.length - 3) + ' more' : ''));
  } else if (now === 'success' && prev === 'pending') {
    notifyCi('✅ All checks passed on ' + label, checks.items.length + ' checks completed');
  }
}

async function pollBranchCi() {
  if (ciPolling || !gitState.repoRoot || !gitState.branches || !gitState.branches.current) return;
  ciPolling = true;
  try {
    const active = getActiveRepo();
    const status = await invoke('pr_branch_status', {
      repoPath: gitState.repoRoot,
      accountId: (active && active.accountId) || null,
      branch: gitState.branches.current,
    });
    updatePrBadge(status);
    if (status && status.pr) handleCiTransition(status);
  } catch {
    updatePrBadge(null);
  } finally {
    ciPolling = false;
  }
}

prBadge.onclick = () => {
  const n = Number(prBadge.dataset.number);
  if (!n) return;
  prUI.modal.classList.add('open');
  openPrDetail(n, 'checks');
};
setInterval(pollBranchCi, 30000);
setTimeout(pollBranchCi, 3000);

// ---- Boot ----
applyTheme(appState.theme, { persist: false });
(async function init() {
  try {
    const state = await invoke('get_app_state');
    applyAppState(state);
    await syncActiveRepoView();
  } catch (err) {
    showToast('Init error: ' + parseRustError(err).message);
  }
})();
