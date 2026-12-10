import { escapeHtml, invoke, parseRustError, showToast } from './utils.js';
import { appState, getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { applyAppState } from './rail.js';
import { hasOrigin } from './repository.js';
import { openAccountsModal } from './accounts.js';
import { renderUnifiedDiff } from './diff.js';
import { copyWithToast, joinRepoPath, openSimpleContextMenu } from './branches-commits.js';
import { runRevertAction } from './history-actions.js';
import { openConflictModal } from './conflicts.js';
import { refreshGitStatus, runCherryPickAction, runRebaseAction } from './stashes-sync.js';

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

export { renderChangesList, renderCredentialsBanner, renderInProgressBanner, updatePushButtons };
