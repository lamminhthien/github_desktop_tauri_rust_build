import { escapeHtml, invoke, openFolderDialog, parseRustError, showToast } from './utils.js';
import { appState, getAccountById, getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { applyTheme, applyZoom } from './theme.js';
import { refreshAllGit, switchGitTab } from './stashes-sync.js';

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

export { applyAppState, handleAddLocalRepo, renderRail, syncActiveRepoView };
