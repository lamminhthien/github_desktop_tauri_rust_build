import { escapeHtml, invoke, openUrlInBrowser, parseRustError, showToast } from './utils.js';
import { gitState } from './state.js';
import { el } from './dom.js';
import { handleCheckoutCommit, handleCommitRowClick, handleRevertSelectedCommits, handleUndoCommit, openAmendCommitModal, openCreateBranchFromCommitModal, openCreateTagModal, openResetToCommitModal, openSquashSelectedModal, selectCommit } from './history-actions.js';
import { openCherryPickModal } from './cherry-pick.js';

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

  populate(el.branchSelect, true, data.current);
  populate(el.newBranchBase, true, data.current);
  populate(el.rebaseTargetSelect, true, data.current);
  populate(el.historyBranchSelect, true, data.current);

  const localCount = (data.local || []).length;
  el.renameBranchBtn.disabled = !data.current;
  el.renameBranchBtn.title = data.current
    ? 'Rename current branch "' + data.current + '"'
    : 'Cannot rename branch while in detached HEAD state';

  const canDelete = Boolean(data.current) && localCount > 1;
  el.deleteBranchBtn.disabled = !canDelete;
  if (!data.current) {
    el.deleteBranchBtn.title = 'Cannot delete branch while in detached HEAD state';
  } else if (localCount <= 1) {
    el.deleteBranchBtn.title = 'Cannot delete the only local branch in this repository';
  } else {
    el.deleteBranchBtn.title = 'Delete current branch "' + data.current + '"';
  }
}

function extractTagsFromRefs(refs) {
  if (!refs) return [];
  return refs
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('tag: '))
    .map((part) => part.slice(5).trim())
    .filter(Boolean);
}

function isViewingCurrentBranch() {
  const selected = (el.historyBranchSelect.value || '').trim();
  if (!selected) return true;
  const currentBranch = (gitState.branches && gitState.branches.current) || (gitState.status && gitState.status.branch) || '';
  return selected === currentBranch;
}

function areSelectedCommitsContiguous() {
  if (gitState.selectedCommitShas.length < 2) return false;
  const selectedSet = new Set(gitState.selectedCommitShas);
  const indices = [];
  gitState.commits.forEach((c, idx) => {
    if (selectedSet.has(c.sha)) indices.push(idx);
  });
  if (indices.length < 2) return false;
  const minIdx = indices[0];
  const maxIdx = indices[indices.length - 1];
  return maxIdx - minIdx + 1 === indices.length;
}

function getGitHubRemoteInfo(remotes) {
  const list = Array.isArray(remotes)
    ? remotes
    : (gitState.credentials && gitState.credentials.remotes) || [];
  if (!list.length) return null;
  const remote = list.find((r) => r.name === 'origin') || list[0];
  const url = (remote && remote.url ? remote.url : '').trim();
  if (!url) return null;

  let host = '';
  let repoPath = '';

  const sshMatch = url.match(/^git@([^:]+):(.+)$/);
  const sshProtoMatch = url.match(/^ssh:\/\/(?:[^@]+@)?([^/]+)\/(.+)$/);
  const httpMatch = url.match(/^https?:\/\/(?:[^@]+@)?([^/]+)\/(.+)$/);

  if (sshMatch) {
    host = sshMatch[1];
    repoPath = sshMatch[2];
  } else if (sshProtoMatch) {
    host = sshProtoMatch[1];
    repoPath = sshProtoMatch[2];
  } else if (httpMatch) {
    host = httpMatch[1];
    repoPath = httpMatch[2];
  } else {
    return null;
  }

  repoPath = repoPath.replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!host || !repoPath.includes('/')) return null;
  return {
    baseUrl: 'https://' + host + '/' + repoPath,
    remoteName: remote.name || 'origin',
  };
}

function encodeGitHubPath(path) {
  return String(path || '')
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
}

function buildGitHubCommitUrl(sha, remotes) {
  if (!sha) return null;
  const info = getGitHubRemoteInfo(remotes);
  if (!info) return null;
  return info.baseUrl + '/commit/' + encodeURIComponent(sha);
}

function buildGitHubBranchUrl(branchName, remotes) {
  if (!branchName) return null;
  const info = getGitHubRemoteInfo(remotes);
  if (!info) return null;
  let name = String(branchName).trim();
  const prefix = info.remoteName + '/';
  if (name.startsWith(prefix)) {
    name = name.slice(prefix.length);
  }
  const encoded = encodeGitHubPath(name);
  if (!encoded) return null;
  return info.baseUrl + '/tree/' + encoded;
}

function buildGitHubFileUrl(filePath, ref, remotes) {
  const encodedPath = encodeGitHubPath(filePath);
  if (!encodedPath) return null;
  const info = getGitHubRemoteInfo(remotes);
  if (!info) return null;
  const targetRef = ref || (gitState.branches && gitState.branches.current) || 'HEAD';
  const encodedRef = encodeGitHubPath(targetRef);
  if (!encodedRef) return null;
  return info.baseUrl + '/blob/' + encodedRef + '/' + encodedPath;
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

function getSelectedCommitsChronological() {
  const selectedSet = new Set(gitState.selectedCommitShas);
  return gitState.commits.filter((c) => selectedSet.has(c.sha)).reverse();
}

function getSelectedCommitsDisplayOrder() {
  const selectedSet = new Set(gitState.selectedCommitShas);
  return gitState.commits.filter((c) => selectedSet.has(c.sha));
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
    const tags = extractTagsFromRefs(c.refs);
    const tagsHtml = tags.length
      ? '<div class="git-commit-tags">' +
          tags.map((t) => '<span class="git-commit-tag-pill" title="Tag: ' + escapeHtml(t) + '">🏷️ ' + escapeHtml(t) + '</span>').join('') +
        '</div>'
      : '';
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
      '</div>' +
      tagsHtml;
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
    row.oncontextmenu = (e) => handleCommitRowContextMenu(c, idx, e);
    el.commitsList.appendChild(row);
  });
  updateCommitSelectionBar();
}

function handleCommitRowContextMenu(commit, idx, e) {
  e.preventDefault();
  e.stopPropagation();
  if (!gitState.selectedCommitShas.includes(commit.sha)) {
    gitState.selectedCommitShas = [commit.sha];
    gitState.commitSelectionAnchor = idx;
    gitState.selectedCommitSha = commit.sha;
    renderCommitRows();
    selectCommit(commit);
  }
  openCommitContextMenu(e.clientX, e.clientY);
}

function openFileInEditor(app, filePath) {
  invoke('open_external', { app, repoPath: filePath }).catch((e) => showToast(parseRustError(e).message));
}

function openFilePathContextMenu(x, y, rawPath) {
  const rel = String(rawPath || '').split(' → ').pop();
  const abs = joinRepoPath(rel);
  const githubUrl = buildGitHubFileUrl(rel);
  openSimpleContextMenu(x, y, rel, [
    { label: 'Open in VSRustium', onClick: () => openFileInEditor('vsrustium', abs) },
    { label: 'Open in VS Code', onClick: () => openFileInEditor('vscode', abs) },
    {
      label: 'Open in GitHub',
      disabled: !githubUrl,
      title: githubUrl ? 'Open ' + githubUrl + ' in browser' : 'No GitHub remote configured for this repository',
      onClick: () => {
        if (githubUrl) openUrlInBrowser(githubUrl);
      },
    },
    { sep: true },
    { label: 'Copy Absolute Path', onClick: () => copyWithToast(abs, 'Copied absolute path') },
    { label: 'Copy Relative Path', onClick: () => copyWithToast(rel, 'Copied relative path') },
  ]);
}

function joinRepoPath(rel) {
  const root = (gitState.repoRoot || '').replace(/\/+$/, '');
  return root + '/' + rel;
}

async function copyWithToast(text, msg) {
  await copyTextToClipboard(text);
  showToast(msg);
}

function openSimpleContextMenu(clientX, clientY, headerText, items) {
  const menu = el.commitContextMenu;
  menu.innerHTML = '';
  if (headerText) {
    const header = document.createElement('div');
    header.className = 'git-context-menu-header';
    header.textContent = headerText;
    menu.appendChild(header);
  }
  items.forEach((it) => {
    if (it.sep) {
      const sep = document.createElement('div');
      sep.className = 'git-context-menu-sep';
      menu.appendChild(sep);
      return;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'git-context-menu-item' + (it.danger ? ' danger' : '');
    btn.disabled = Boolean(it.disabled);
    if (it.title) btn.title = it.title;
    btn.innerHTML = '<span class="git-context-menu-item-left"><span>' + escapeHtml(it.label) + '</span></span>';
    btn.onclick = (ev) => {
      ev.stopPropagation();
      closeCommitContextMenu();
      if (!it.disabled && it.onClick) it.onClick();
    };
    menu.appendChild(btn);
  });
  menu.classList.add('open');
  menu.setAttribute('aria-hidden', 'false');
  const rect = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(clientX, window.innerWidth - rect.width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(clientY, window.innerHeight - rect.height - 4)) + 'px';
}

function closeCommitContextMenu() {
  el.commitContextMenu.classList.remove('open');
  el.commitContextMenu.setAttribute('aria-hidden', 'true');
  el.commitContextMenu.innerHTML = '';
}

function openCommitContextMenu(clientX, clientY) {
  const selectedChrono = getSelectedCommitsChronological();
  const selectedDisplay = getSelectedCommitsDisplayOrder();
  const count = selectedChrono.length;
  if (!count) return;

  const single = count === 1 ? selectedChrono[0] : null;
  const onCurrentBranch = isViewingCurrentBranch();
  const headOid = gitState.status && gitState.status.oid;
  const isHeadCommit = Boolean(single && headOid && single.sha === headOid && onCurrentBranch);
  const singleTags = single ? extractTagsFromRefs(single.refs) : [];
  const canSquash = count >= 2 && onCurrentBranch && areSelectedCommitsContiguous();
  const githubUrl = single ? buildGitHubCommitUrl(single.sha) : null;

  const menu = el.commitContextMenu;
  menu.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'git-context-menu-header';
  header.textContent = single
    ? single.shortSha + ' — ' + single.subject
    : count + ' commits selected';
  menu.appendChild(header);

  const addItem = ({ icon, label, disabled = false, title = '', danger = false, onClick }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'git-context-menu-item' + (danger ? ' danger' : '');
    btn.disabled = disabled;
    if (title) btn.title = title;
    btn.innerHTML =
      '<span class="git-context-menu-item-left">' +
        '<span class="git-context-menu-item-icon">' + icon + '</span>' +
        '<span>' + escapeHtml(label) + '</span>' +
      '</span>';
    btn.onclick = (ev) => {
      ev.stopPropagation();
      closeCommitContextMenu();
      if (!disabled && onClick) onClick();
    };
    menu.appendChild(btn);
  };

  const addSep = () => {
    const sep = document.createElement('div');
    sep.className = 'git-context-menu-sep';
    menu.appendChild(sep);
  };

  // Group 1: Commit history mutations
  addItem({
    icon: '🗜️',
    label: count >= 2 ? 'Squash ' + count + ' Commits…' : 'Squash Commits…',
    disabled: !canSquash,
    title: !onCurrentBranch
      ? 'Switch to this branch to squash commits'
      : count < 2
      ? 'Select 2 or more contiguous commits to squash'
      : !areSelectedCommitsContiguous()
      ? 'Selected commits must be contiguous to squash'
      : 'Squash selected commits into one commit',
    onClick: () => openSquashSelectedModal(selectedChrono),
  });

  addItem({
    icon: '✏️',
    label: 'Amend Commit…',
    disabled: !isHeadCommit,
    title: isHeadCommit
      ? 'Edit the latest commit message and include staged changes'
      : 'Only the latest commit (HEAD) on the current branch can be amended',
    onClick: () => openAmendCommitModal(single),
  });

  addItem({
    icon: '↶',
    label: 'Undo Commit',
    disabled: !isHeadCommit,
    title: isHeadCommit
      ? 'Undo the latest commit and keep its changes staged'
      : 'Only the latest commit (HEAD) on the current branch can be undone',
    onClick: () => handleUndoCommit(single),
  });

  addItem({
    icon: '↩️',
    label: count > 1 ? 'Revert Changes in ' + count + ' Commits' : 'Revert Changes in Commit',
    disabled: !onCurrentBranch,
    title: onCurrentBranch
      ? 'Create revert commit(s) undoing the selected changes'
      : 'Switch to this branch to revert commits',
    onClick: () => handleRevertSelectedCommits(selectedDisplay),
  });

  addItem({
    icon: '🍒',
    label: count > 1 ? 'Cherry-pick ' + count + ' Commits…' : 'Cherry-pick Commit…',
    onClick: () => openCherryPickModal(selectedChrono),
  });

  addSep();

  // Group 2: Branch / Tag / Checkout / Reset
  addItem({
    icon: '🌿',
    label: 'Create Branch from Commit…',
    disabled: !single,
    title: single ? 'Create a new branch starting at ' + single.shortSha : 'Select a single commit',
    onClick: () => openCreateBranchFromCommitModal(single),
  });

  addItem({
    icon: '🏷️',
    label: 'Create Tag…',
    disabled: !single,
    title: single ? 'Create a Git tag at ' + single.shortSha : 'Select a single commit',
    onClick: () => openCreateTagModal(single),
  });

  addItem({
    icon: '📌',
    label: 'Checkout Commit',
    disabled: !single,
    title: single ? 'Checkout ' + single.shortSha + ' in detached HEAD state' : 'Select a single commit',
    onClick: () => handleCheckoutCommit(single),
  });

  addItem({
    icon: '⏪',
    label: 'Reset to Commit…',
    disabled: !single || !onCurrentBranch,
    title: !single
      ? 'Select a single commit'
      : !onCurrentBranch
      ? 'Switch to this branch to reset'
      : 'Reset current branch HEAD to ' + single.shortSha,
    danger: true,
    onClick: () => openResetToCommitModal(single),
  });

  addSep();

  // Group 3: Copy & View on GitHub
  addItem({
    icon: '📋',
    label: count > 1 ? 'Copy ' + count + ' SHAs' : 'Copy SHA',
    onClick: async () => {
      const text = selectedDisplay.map((c) => c.sha).join('\n');
      await copyTextToClipboard(text);
      showToast(count > 1 ? 'Copied ' + count + ' SHAs' : 'Copied SHA: ' + single.shortSha);
    },
  });

  addItem({
    icon: '🏷️',
    label:
      singleTags.length === 1
        ? 'Copy Tag (' + singleTags[0] + ')'
        : singleTags.length > 1
        ? 'Copy Tags (' + singleTags.length + ')'
        : 'Copy Tag',
    disabled: !single || singleTags.length === 0,
    title:
      !single
        ? 'Select a single commit'
        : singleTags.length === 0
        ? 'This commit has no tags'
        : 'Copy tag name(s): ' + singleTags.join(', '),
    onClick: async () => {
      const text = singleTags.join('\n');
      await copyTextToClipboard(text);
      showToast(
        singleTags.length === 1
          ? 'Copied tag: ' + singleTags[0]
          : 'Copied ' + singleTags.length + ' tags'
      );
    },
  });

  addItem({
    icon: '🌐',
    label: 'View on GitHub',
    disabled: !single || !githubUrl,
    title: !single
      ? 'Select a single commit'
      : githubUrl
      ? 'Open ' + githubUrl + ' in browser'
      : 'No GitHub remote configured for this repository',
    onClick: () => {
      if (githubUrl) openUrlInBrowser(githubUrl);
    },
  });

  menu.classList.add('open');
  menu.setAttribute('aria-hidden', 'false');

  // Position within viewport bounds
  const rect = menu.getBoundingClientRect();
  const pad = 8;
  const left = Math.min(clientX, window.innerWidth - rect.width - pad);
  const top = Math.min(clientY, window.innerHeight - rect.height - pad);
  menu.style.left = Math.max(pad, left) + 'px';
  menu.style.top = Math.max(pad, top) + 'px';
}

export { buildGitHubBranchUrl, buildGitHubCommitUrl, buildGitHubFileUrl, closeCommitContextMenu, copyWithToast, getSelectedCommitsChronological, joinRepoPath, openFilePathContextMenu, openSimpleContextMenu, refreshGitBranches, renderCommitRows };
