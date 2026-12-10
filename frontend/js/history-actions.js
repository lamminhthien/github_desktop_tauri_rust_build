import { escapeHtml, invoke, parseRustError, showToast } from './utils.js';
import { gitState } from './state.js';
import { el } from './dom.js';
import { renderHistoryCommitDiff } from './diff.js';
import { getSelectedCommitsChronological, renderCommitRows } from './branches-commits.js';
import { openCherryPickModal } from './cherry-pick.js';
import { closeConflictModal, openConflictModal, refreshConflictModal } from './conflicts.js';
import { refreshAllGit, refreshGitStatus } from './stashes-sync.js';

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

export { closeHistoryActionModal, handleCheckoutCommit, handleCommitRowClick, handleRevertSelectedCommits, handleUndoCommit, openAmendCommitModal, openCreateBranchFromCommitModal, openCreateTagModal, openResetToCommitModal, openSquashSelectedModal, refreshGitCommits, runRevertAction, selectCommit };
