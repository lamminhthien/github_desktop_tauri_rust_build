import { escapeHtml, invoke, parseRustError, showToast } from './utils.js';
import { getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { renderUnifiedDiff } from './diff.js';
import { renderChangesList, renderCredentialsBanner, renderInProgressBanner, updatePushButtons } from './changes.js';
import { refreshGitBranches } from './branches-commits.js';
import { refreshGitCommits } from './history-actions.js';
import { closeConflictModal, openConflictModal, refreshConflictModal } from './conflicts.js';
import { pollBranchCi } from './ci.js';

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

export { refreshAllGit, refreshGitStatus, runCherryPickAction, runRebaseAction, runStashAction, switchGitTab };
