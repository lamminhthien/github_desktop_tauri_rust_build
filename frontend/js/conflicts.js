import { invoke, parseRustError, showToast } from './utils.js';
import { gitState } from './state.js';
import { el } from './dom.js';
import { refreshGitStatus } from './stashes-sync.js';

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

export { closeConflictModal, countConflictMarkerLines, openConflictModal, refreshConflictModal, renderConflictFilesList, renderConflictHunks, resolveConflictStrategy };
