import { escapeHtml } from './utils.js';
import { gitState } from './state.js';
import { el } from './dom.js';
import { runCherryPickAction } from './stashes-sync.js';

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

export { closeCherryPickModal, confirmCherryPickModal, openCherryPickModal, renderCherryPickBranchList };
