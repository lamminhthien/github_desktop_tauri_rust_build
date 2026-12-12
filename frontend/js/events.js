import { escapeHtml, invoke, openFolderDialog, openUrlInBrowser, parseRustError, showToast } from './utils.js';
import { appState, getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { closeThemeModal, openThemeModal, resetZoom, zoomIn, zoomOut } from './theme.js';
import { applyAppState, handleAddLocalRepo, renderRail, syncActiveRepoView } from './rail.js';
import {
  closeRepoSettingsModal,
  closeRepositoryModal,
  openRepoSettingsModal,
  openRepositoryModal,
  repositoryUI,
  saveRepoSettings,
  switchRepoSettingsTab,
  withLoading,
} from './repository.js';
import { closeAccountsModal, openAccountsModal, renderAccountsList, stopOauthPolling } from './accounts.js';
import { closeCloneModal, loadCloneGithubRepos, openCloneModal, renderCloneGithubRepoList, setCloneMode } from './clone.js';
import { buildGitHubBranchUrl, closeCommitContextMenu, copyWithToast, getSelectedCommitsChronological, openFilePathContextMenu, openSimpleContextMenu, refreshGitBranches, renderCommitRows } from './branches-commits.js';
import { closeHistoryActionModal, refreshGitCommits, runRevertAction } from './history-actions.js';
import { closeCherryPickModal, confirmCherryPickModal, openCherryPickModal, renderCherryPickBranchList } from './cherry-pick.js';
import { closeConflictModal, countConflictMarkerLines, refreshConflictModal, renderConflictFilesList, renderConflictHunks, resolveConflictStrategy } from './conflicts.js';
import { refreshAllGit, refreshGitStatus, runCherryPickAction, runRebaseAction, runStashAction, switchGitTab } from './stashes-sync.js';
import { closePrModal, prUI } from './pull-requests.js';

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

el.importGhCliBtn.onclick = () => withLoading(el.importGhCliBtn, async () => {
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
});

el.patLoginBtn.onclick = () => withLoading(el.patLoginBtn, async () => {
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
});

el.oauthStartBtn.onclick = () => withLoading(el.oauthStartBtn, async () => {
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
});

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

el.cloneConfirmBtn.onclick = () => withLoading(el.cloneConfirmBtn, async () => {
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
});

// Git Studio events
el.refreshBtn.onclick = () => withLoading(el.refreshBtn, () => refreshAllGit()).catch((e) => showToast(parseRustError(e).message));
el.openVsCodeBtn.onclick = () => invoke('open_external', { app: 'vscode', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openVsRustiumBtn.onclick = () => invoke('open_external', { app: 'vsrustium', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGhosttyBtn.onclick = () => invoke('open_external', { app: 'ghostty', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openTerminalBtn.onclick = () => invoke('open_external', { app: 'terminal', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openFinderBtn.onclick = () => invoke('open_external', { app: 'finder', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));
el.openGithubBtn.onclick = () => invoke('open_external', { app: 'github', repoPath: gitState.repoRoot }).catch((e) => showToast(parseRustError(e).message));

if (el.repoSettingsBtn) el.repoSettingsBtn.onclick = () => openRepoSettingsModal();
if (el.repoSettingsCloseBtn) el.repoSettingsCloseBtn.onclick = () => closeRepoSettingsModal();
if (el.repoSettingsCancelBtn) el.repoSettingsCancelBtn.onclick = () => closeRepoSettingsModal();
if (el.repoSettingsSaveBtn) el.repoSettingsSaveBtn.onclick = () => saveRepoSettings().catch((e) => showToast(parseRustError(e).message, true));
if (el.repoSettingsModal) {
  el.repoSettingsModal.querySelectorAll('.repo-settings-tab').forEach((btn) => {
    btn.onclick = () => switchRepoSettingsTab(btn.dataset.tab);
  });
  el.repoSettingsModal.onclick = (e) => {
    if (e.target === el.repoSettingsModal) closeRepoSettingsModal();
  };
}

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
  const githubUrl = buildGitHubBranchUrl(name);
  openSimpleContextMenu(e.clientX, e.clientY, name, [
    { label: 'Copy Branch Name', onClick: () => copyWithToast(name, 'Copied branch name') },
    {
      label: 'Open on GitHub',
      disabled: !githubUrl,
      title: githubUrl ? 'Open ' + githubUrl + ' in browser' : 'No GitHub remote configured for this repository',
      onClick: () => {
        if (githubUrl) openUrlInBrowser(githubUrl);
      },
    },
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

function closeRenameBranchModal() {
  el.renameBranchModal.classList.remove('open');
  el.renameBranchConfirmBtn.disabled = false;
  el.renameBranchConfirmBtn.textContent = 'Rename Branch';
}

let renameBranchTarget = '';

function openRenameBranchModal(targetName) {
  const activeBranch = (gitState.branches && gitState.branches.current) || '';
  const currentBranch = typeof targetName === 'string' && targetName ? targetName : activeBranch;
  renameBranchTarget = currentBranch;
  if (!currentBranch) {
    showToast('No active branch selected to rename');
    return;
  }

  el.branchPanel.classList.remove('visible');
  el.rebasePanel.classList.remove('visible');
  el.renameBranchMessage.innerHTML =
    'Rename local branch <strong>' + escapeHtml(currentBranch) + '</strong> to:';
  el.renameBranchInput.value = currentBranch;
  el.renameBranchError.style.display = 'none';
  el.renameBranchError.textContent = '';
  el.renameBranchConfirmBtn.disabled = false;
  el.renameBranchConfirmBtn.textContent = 'Rename Branch';
  el.renameBranchModal.classList.add('open');
  setTimeout(() => {
    el.renameBranchInput.focus();
    el.renameBranchInput.select();
  }, 0);
}

el.renameBranchBtn.onclick = () => openRenameBranchModal();
el.renameBranchCloseBtn.onclick = closeRenameBranchModal;
el.renameBranchCancelBtn.onclick = closeRenameBranchModal;
el.renameBranchModal.onclick = (e) => {
  if (e.target === el.renameBranchModal) closeRenameBranchModal();
};
el.renameBranchInput.onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    el.renameBranchConfirmBtn.click();
  }
};
el.renameBranchConfirmBtn.onclick = () => withLoading(el.renameBranchConfirmBtn, async () => {
  const oldName = renameBranchTarget;
  const newName = el.renameBranchInput.value.trim();
  if (!oldName) return;
  if (!newName) {
    el.renameBranchError.textContent = 'Please enter a new branch name.';
    el.renameBranchError.style.display = 'block';
    return;
  }
  if (newName === oldName) {
    closeRenameBranchModal();
    return;
  }
  el.renameBranchConfirmBtn.disabled = true;
  el.renameBranchConfirmBtn.textContent = 'Renaming…';
  el.renameBranchError.style.display = 'none';
  try {
    const renamed = await invoke('git_rename_branch', {
      repoPath: gitState.repoRoot,
      oldName,
      newName,
    });
    closeRenameBranchModal();
    await refreshAllGit();
    showToast('Renamed branch "' + oldName + '" to "' + renamed + '"');
  } catch (err) {
    el.renameBranchConfirmBtn.disabled = false;
    el.renameBranchConfirmBtn.textContent = 'Rename Branch';
    el.renameBranchError.textContent = parseRustError(err).message;
    el.renameBranchError.style.display = 'block';
  }
});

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
el.deleteBranchConfirmBtn.onclick = () => withLoading(el.deleteBranchConfirmBtn, async () => {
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
});
el.createBranchConfirmBtn.onclick = () => withLoading(el.createBranchConfirmBtn, async () => {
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
});

el.rebaseOpenBtn.onclick = () => {
  el.branchPanel.classList.remove('visible');
  el.rebasePanel.classList.toggle('visible');
};
el.rebaseCancelBtn.onclick = () => el.rebasePanel.classList.remove('visible');
el.rebaseConfirmBtn.onclick = () => withLoading(el.rebaseConfirmBtn, () => runRebaseAction('start', el.rebaseTargetSelect.value));

el.commitBtn.onclick = () => withLoading(el.commitBtn, async () => {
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
});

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
const pushBtns = () => [el.pushHeaderBtn, el.publishBtn, el.forcePushHeaderBtn, el.forcePushBtn];
el.pushHeaderBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish());
el.publishBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish());
el.forcePushHeaderBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish({ force: true }));
el.forcePushBtn.onclick = () => withLoading(pushBtns(), () => doPushOrPublish({ force: true }));

el.fetchBtn.onclick = () => withLoading(el.fetchBtn, async () => {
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
});

el.pullBtn.onclick = () => withLoading(el.pullBtn, async () => {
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
});

el.historyBranchSelect.onchange = () => refreshGitCommits().catch((e) => showToast(parseRustError(e).message));
el.toggleSquashBtn.onclick = () => {
  el.squashBox.style.display = el.squashBox.style.display === 'flex' ? 'none' : 'flex';
};
el.squashConfirmBtn.onclick = () => withLoading(el.squashConfirmBtn, async () => {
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
});

el.stashAll.onchange = () => {
  if (el.stashAll.checked) {
    el.stashUntracked.checked = true;
    el.stashUntracked.disabled = true;
  } else {
    el.stashUntracked.disabled = false;
  }
};
el.stashPushBtn.onclick = () => withLoading(el.stashPushBtn, () => runStashAction('push', 'stash@{0}'));
el.changesStashAllBtn.onclick = () =>
  withLoading(el.changesStashAllBtn, () => runStashAction('push', 'stash@{0}', {
    message: '',
    includeUntracked: true,
    includeAll: false,
    toast: 'All changes stashed',
  }));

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
el.cpConfirmBtn.onclick = () => withLoading(el.cpConfirmBtn, () => confirmCherryPickModal());

// Conflict modal events
el.conflictModalCloseBtn.onclick = closeConflictModal;
el.conflictCloseFooterBtn.onclick = closeConflictModal;
el.conflictModal.onclick = (e) => { if (e.target === el.conflictModal) closeConflictModal(); };
el.conflictRecheckBtn.onclick = () => withLoading(el.conflictRecheckBtn, async () => {
  await refreshGitStatus();
  await refreshConflictModal();
});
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
  if (gitState.conflictModal.editingFile) withLoading(el.resolverUseOursBtn, () => resolveConflictStrategy(gitState.conflictModal.editingFile, 'ours'));
};
el.resolverUseTheirsBtn.onclick = () => {
  if (gitState.conflictModal.editingFile) withLoading(el.resolverUseTheirsBtn, () => resolveConflictStrategy(gitState.conflictModal.editingFile, 'theirs'));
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
    withLoading(el.resolverSaveBtn, () => resolveConflictStrategy(gitState.conflictModal.editingFile, strategy, content));
  }
};
el.conflictAbortBtn.onclick = () => withLoading(el.conflictAbortBtn, async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('abort');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'abort' });
  else if (op === 'revert') await runRevertAction({ action: 'abort' });
  else closeConflictModal();
});
el.conflictContinueBtn.onclick = () => withLoading(el.conflictContinueBtn, async () => {
  const op = gitState.conflictModal.operation;
  if (op === 'rebase') await runRebaseAction('continue');
  else if (op === 'cherry-pick') await runCherryPickAction({ action: 'continue' });
  else if (op === 'revert') await runRevertAction({ action: 'continue' });
  else closeConflictModal();
});

// History Action modal & context menu dismissal events
el.histActionCloseBtn.onclick = closeHistoryActionModal;
el.histActionCancelBtn.onclick = closeHistoryActionModal;
el.histActionModal.onclick = (e) => { if (e.target === el.histActionModal) closeHistoryActionModal(); };
el.histActionConfirmBtn.onclick = () => withLoading(el.histActionConfirmBtn, async () => {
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
});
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
    else if (el.renameBranchModal.classList.contains('open')) closeRenameBranchModal();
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
