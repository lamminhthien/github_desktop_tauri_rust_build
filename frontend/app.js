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

// ---- Application State ----
const appState = {
  repositories: [],
  accounts: [],
  activeRepoId: null,
  defaultAccountId: null,
  oauthClientId: '',
  repoFilter: '',
};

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
  rebaseOpenBtn: document.getElementById('gitRebaseOpenBtn'),
  fetchBtn: document.getElementById('gitFetchBtn'),
  pullBtn: document.getElementById('gitPullBtn'),
  pushHeaderBtn: document.getElementById('gitPushHeaderBtn'),
  refreshBtn: document.getElementById('gitRefreshBtn'),
  openVsCodeBtn: document.getElementById('gitOpenVsCodeBtn'),
  openGhosttyBtn: document.getElementById('gitOpenGhosttyBtn'),
  openTerminalBtn: document.getElementById('gitOpenTerminalBtn'),
  openFinderBtn: document.getElementById('gitOpenFinderBtn'),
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
};

// ---- App State Sync & Rail Rendering ----
function applyAppState(data) {
  appState.repositories = data.repositories || [];
  appState.accounts = data.accounts || [];
  appState.activeRepoId = data.activeRepoId || null;
  appState.defaultAccountId = data.defaultAccountId || null;
  appState.oauthClientId = data.oauthClientId || '';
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
            (isDefault ? '<span class="ghd-branch-pill" style="color:#3fb950;border-color:#2ea043">default</span>' : '') +
          '</div>' +
          '<div style="font-size:11.5px;color:#8b949e">' + escapeHtml(acct.name) + ' &lt;' + escapeHtml(acct.email) + '&gt;</div>' +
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
    el.cloneGithubRepoList.innerHTML = '<div class="git-empty" style="color:#fca5a5">' + escapeHtml(parseRustError(err).message) + '</div>';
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
  if (!ip.rebase && !ip.cherryPick && !ip.merge) {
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
  } else if (ip.merge) {
    el.inProgressBar.innerHTML =
      '<div>⚠️ <strong>Merge in progress</strong> — resolve conflicts before committing.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' + resolveBtnHtml + '</div>';
    document.getElementById('gitOpenConflictPopupBtn').onclick = () => openConflictModal('merge');
  }
}

function updatePushButtons(status) {
  if (!status) return;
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
    el.changesDiffBody.innerHTML = '<div class="git-empty" style="color:#fca5a5">' + escapeHtml(parseRustError(err).message) + '</div>';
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

  populate(el.branchSelect, false, data.current);
  populate(el.newBranchBase, true, data.current);
  populate(el.rebaseTargetSelect, true, data.current);
  populate(el.historyBranchSelect, true, data.current);
}

function getSelectedCommitsChronological() {
  const selectedSet = new Set(gitState.selectedCommitShas);
  return gitState.commits.filter((c) => selectedSet.has(c.sha)).reverse();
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
      '</div>';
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
    el.commitsList.appendChild(row);
  });
  updateCommitSelectionBar();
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
    el.historyDiffBody.innerHTML = '<div class="git-empty" style="color:#fca5a5">' + escapeHtml(parseRustError(err).message) + '</div>';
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
          (conflict.binary ? 'Binary conflict' : conflict.markerCount > 0 ? conflict.markerCount + (conflict.markerCount === 1 ? ' conflict' : ' conflicts') : 'Unstaged') +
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

      if (!conflict.binary && !conflict.missing) {
        const resolveBtn = document.createElement('button');
        resolveBtn.className = 'ghd-btn ghd-btn-primary ghd-btn-sm';
        resolveBtn.textContent = isEditing ? 'Editing…' : 'Resolve';
        resolveBtn.onclick = () => openInlineConflictResolver(filePath);
        actions.appendChild(resolveBtn);
      }

      if (conflict.markerCount === 0) {
        const markBtn = document.createElement('button');
        markBtn.className = 'ghd-btn ghd-btn-success ghd-btn-sm';
        markBtn.textContent = '✓ Mark Resolved';
        markBtn.onclick = () => resolveConflictStrategy(filePath, 'mark-resolved');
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
    el.stashDiffBody.innerHTML = '<div class="git-empty" style="color:#fca5a5">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

async function runStashAction(action, stashRef) {
  try {
    await invoke('git_stash_action', {
      repoPath: gitState.repoRoot,
      action,
      stashRef,
      message: el.stashMessage.value,
      includeUntracked: el.stashUntracked.checked,
    });
    if (action === 'push') el.stashMessage.value = '';
    await refreshAllGit();
    showToast('Stash ' + action + ' completed');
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
el.openGhosttyBtn.onclick = () => invoke('open_external', { app: 'ghostty', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openTerminalBtn.onclick = () => invoke('open_external', { app: 'terminal', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openFinderBtn.onclick = () => invoke('open_external', { app: 'finder', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));

el.gitView.querySelectorAll('[data-git-tab]').forEach((btn) => {
  btn.onclick = () => switchGitTab(btn.getAttribute('data-git-tab'));
});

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

async function doPushOrPublish() {
  const active = getActiveRepo();
  try {
    const publish = !(gitState.status && gitState.status.upstream);
    const skipHusky = el.skipHuskyCheck.checked;
    const res = await invoke('git_push', {
      repoPath: gitState.repoRoot,
      publish,
      skipHusky,
      forceWithLease: false,
      accountId: active ? active.accountId : null,
    });
    await refreshAllGit();
    showToast((res.published ? 'Published ' : 'Pushed ') + res.branch + (skipHusky ? ' (skipped Husky)' : ''));
  } catch (err) {
    showToast('Push failed: ' + parseRustError(err).message);
  }
}
el.pushHeaderBtn.onclick = doPushOrPublish;
el.publishBtn.onclick = doPushOrPublish;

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
    await invoke('git_squash', {
      repoPath: gitState.repoRoot,
      count,
      message,
      skipHusky: el.skipHuskyCheck.checked,
    });
    el.squashMessage.value = '';
    el.squashBox.style.display = 'none';
    await refreshAllGit();
    showToast('Squashed last ' + count + ' commits');
  } catch (err) {
    showToast('Squash failed: ' + parseRustError(err).message);
  }
};

el.stashPushBtn.onclick = () => runStashAction('push', 'stash@{0}');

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
    resolveConflictStrategy(gitState.conflictModal.editingFile, 'content', el.resolverTextarea.value);
  }
};
el.conflictAbortBtn.onclick = async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('abort');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'abort' });
  else closeConflictModal();
};
el.conflictContinueBtn.onclick = async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('continue');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'continue' });
  else closeConflictModal();
};

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (gitState.cpModal.open) closeCherryPickModal();
    else if (gitState.conflictModal.open) closeConflictModal();
    else if (gitState.cloneModal.open) closeCloneModal();
    else if (el.accountsModal.classList.contains('open')) closeAccountsModal();
  }
});

// ---- Boot ----
(async function init() {
  try {
    const state = await invoke('get_app_state');
    applyAppState(state);
    await syncActiveRepoView();
  } catch (err) {
    showToast('Init error: ' + parseRustError(err).message);
  }
})();
