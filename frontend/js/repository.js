import { escapeHtml, invoke, openFolderDialog, parseRustError, showToast } from './utils.js';
import { appState, getActiveRepo, gitState } from './state.js';
import { applyAppState, syncActiveRepoView } from './rail.js';
import { openAccountsModal } from './accounts.js';

// ---- Create / Publish Repository ----
// Shows a spinner on button(s) while an async action runs; ignores re-clicks.
async function withLoading(btns, fn) {
  const list = (Array.isArray(btns) ? btns : [btns]).filter(Boolean);
  if (list.some((b) => b.classList.contains('is-loading'))) return;
  list.forEach((b) => { b.classList.add('is-loading'); if (b.setAttribute) b.setAttribute('aria-busy', 'true'); });
  try {
    return await fn();
  } finally {
    list.forEach((b) => { b.classList.remove('is-loading'); if (b.removeAttribute) b.removeAttribute('aria-busy'); });
  }
}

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
repositoryUI.ConfirmBtn.onclick = () => withLoading(repositoryUI.ConfirmBtn, async () => {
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
});

function switchRepoSettingsTab(tabName) {
  if (!el.repoSettingsModal) return;
  el.repoSettingsModal.querySelectorAll('.repo-settings-tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  el.repoSettingsModal.querySelectorAll('.repo-settings-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.tabPanel === tabName);
  });
}

function closeRepoSettingsModal() {
  if (el.repoSettingsModal) el.repoSettingsModal.classList.remove('open');
}

async function openRepoSettingsModal() {
  const repo = getActiveRepo();
  if (!repo) {
    showToast('Select a repository first', true);
    return;
  }

  switchRepoSettingsTab('remote');

  // Populate accounts dropdown
  if (el.repoSettingsAccount) {
    el.repoSettingsAccount.innerHTML = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'None';
    el.repoSettingsAccount.appendChild(noneOpt);

    (appState.accounts || []).forEach((acct) => {
      const opt = document.createElement('option');
      opt.value = acct.id;
      opt.textContent = `@${acct.login}`;
      el.repoSettingsAccount.appendChild(opt);
    });
    el.repoSettingsAccount.value = repo.accountId || '';
  }

  el.repoSettingsRemoteUrl.value = '';
  el.repoSettingsGitignore.value = '';
  el.repoSettingsGitUserName.value = '';
  el.repoSettingsGitUserEmail.value = '';

  el.repoSettingsModal.classList.add('open');

  try {
    const settings = await invoke('git_get_repo_settings', { repoPath: repo.path });
    el.repoSettingsRemoteUrl.value = settings.remoteUrl || '';
    el.repoSettingsGitignore.value = settings.gitignore || '';
    el.repoSettingsGitUserName.value = settings.gitUserName || '';
    el.repoSettingsGitUserEmail.value = settings.gitUserEmail || '';
  } catch (error) {
    showToast('Failed to load repository settings: ' + parseRustError(error).message, true);
  }
}

async function saveRepoSettings() {
  const repo = getActiveRepo();
  if (!repo) return;

  const btn = el.repoSettingsSaveBtn;
  await withLoading(btn, async () => {
    await invoke('git_save_repo_settings', {
      repoPath: repo.path,
      remoteUrl: el.repoSettingsRemoteUrl.value,
      gitignore: el.repoSettingsGitignore.value,
      gitUserName: el.repoSettingsGitUserName.value,
      gitUserEmail: el.repoSettingsGitUserEmail.value,
    });

    const selectedAccountId = el.repoSettingsAccount ? (el.repoSettingsAccount.value || null) : repo.accountId;
    if (selectedAccountId !== (repo.accountId || null)) {
      const updated = await invoke('bind_repo_account', {
        repoId: repo.id,
        accountId: selectedAccountId,
      });
      applyAppState(updated);
    } else {
      applyAppState(await invoke('get_app_state'));
    }

    await syncActiveRepoView();
    closeRepoSettingsModal();
    showToast('Repository settings saved');
  });
}

export {
  closeRepoSettingsModal,
  closeRepositoryModal,
  hasOrigin,
  openRepoSettingsModal,
  openRepositoryModal,
  repositoryUI,
  saveRepoSettings,
  switchRepoSettingsTab,
  withLoading,
};
