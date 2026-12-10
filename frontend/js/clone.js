import { escapeHtml, invoke, parseRustError } from './utils.js';
import { appState, gitState } from './state.js';
import { el } from './dom.js';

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

export { closeCloneModal, loadCloneGithubRepos, openCloneModal, renderCloneGithubRepoList, setCloneMode };
