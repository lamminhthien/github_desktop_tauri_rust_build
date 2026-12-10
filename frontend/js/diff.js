import { el } from './dom.js';
import { openFilePathContextMenu } from './branches-commits.js';

// ---- Git Studio Rendering & Logic ----
function buildDiffLinesFragment(lines) {
  const frag = document.createDocumentFragment();
  lines.forEach((line) => {
    const div = document.createElement('div');
    div.className = 'git-diff-line';
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) {
      div.classList.add('git-diff-meta');
    } else if (line.startsWith('@@')) {
      div.classList.add('git-diff-hunk');
    } else if (line.startsWith('+')) {
      div.classList.add('git-diff-add');
    } else if (line.startsWith('-')) {
      div.classList.add('git-diff-del');
    }
    div.textContent = line || ' ';
    frag.appendChild(div);
  });
  return frag;
}

function renderUnifiedDiff(container, diffText) {
  if (!diffText || !diffText.trim()) {
    container.innerHTML = '<div class="git-empty">No diff output to display.</div>';
    return;
  }
  container.innerHTML = '';
  container.appendChild(buildDiffLinesFragment(diffText.split('\n')));
}

function stripDiffPathPrefix(rawPath) {
  let p = (rawPath || '').trim();
  if (p.startsWith('"') && p.endsWith('"') && p.length >= 2) {
    p = p.slice(1, -1);
  }
  if (p.startsWith('a/') || p.startsWith('b/')) {
    p = p.slice(2);
  }
  return p;
}

function parseDiffFileSection(lines) {
  const headerLine = lines[0] || '';
  let status = 'M';
  let renameFrom = '';
  let renameTo = '';
  let plusPath = '';
  let minusPath = '';
  let additions = 0;
  let deletions = 0;
  let isBinary = false;
  let inHunk = false;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!inHunk) {
      if (line.startsWith('@@')) {
        inHunk = true;
        continue;
      }
      if (line.startsWith('new file mode ')) {
        status = 'A';
      } else if (line.startsWith('deleted file mode ')) {
        status = 'D';
      } else if (line.startsWith('rename from ')) {
        status = 'R';
        renameFrom = line.slice('rename from '.length).trim();
      } else if (line.startsWith('rename to ')) {
        status = 'R';
        renameTo = line.slice('rename to '.length).trim();
      } else if (line.startsWith('copy from ')) {
        status = 'C';
        renameFrom = line.slice('copy from '.length).trim();
      } else if (line.startsWith('copy to ')) {
        status = 'C';
        renameTo = line.slice('copy to '.length).trim();
      } else if (line.startsWith('+++ ')) {
        const candidate = line.slice(4).trim();
        if (candidate !== '/dev/null') plusPath = stripDiffPathPrefix(candidate);
      } else if (line.startsWith('--- ')) {
        const candidate = line.slice(4).trim();
        if (candidate !== '/dev/null') minusPath = stripDiffPathPrefix(candidate);
      } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
        isBinary = true;
      }
    } else {
      if (line.startsWith('@@')) continue;
      if (line.startsWith('+')) additions++;
      else if (line.startsWith('-')) deletions++;
    }
  }

  let path = '';
  if (renameFrom && renameTo) {
    path = renameFrom + ' → ' + renameTo;
  } else if (plusPath) {
    path = plusPath;
  } else if (minusPath) {
    path = minusPath;
  } else if (headerLine.startsWith('diff --cc ')) {
    path = headerLine.slice('diff --cc '.length).trim();
  } else if (headerLine.startsWith('diff --combined ')) {
    path = headerLine.slice('diff --combined '.length).trim();
  } else {
    const quotedMatch = headerLine.match(/^diff --git "a\/(.+?)" "b\/(.+?)"$/);
    if (quotedMatch) {
      path = status === 'D' ? quotedMatch[1] : quotedMatch[2];
    } else {
      const simpleMatch = headerLine.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (simpleMatch) {
        path = status === 'D' ? simpleMatch[1] : simpleMatch[2];
      } else {
        path = headerLine.replace(/^diff --git\s+/, '').trim() || 'Unknown file';
      }
    }
  }

  return { path, status, additions, deletions, isBinary, lines };
}

function parseCommitDiff(diffText) {
  const allLines = diffText.split('\n');
  const preambleLines = [];
  const rawSections = [];
  let currentSection = null;

  for (const line of allLines) {
    if (/^diff --(?:git|cc|combined)\s+/.test(line)) {
      currentSection = [line];
      rawSections.push(currentSection);
    } else if (currentSection) {
      currentSection.push(line);
    } else {
      preambleLines.push(line);
    }
  }

  while (preambleLines.length && !preambleLines[preambleLines.length - 1].trim()) {
    preambleLines.pop();
  }

  const files = rawSections.map((sectionLines) => {
    while (sectionLines.length > 1 && !sectionLines[sectionLines.length - 1].trim()) {
      sectionLines.pop();
    }
    return parseDiffFileSection(sectionLines);
  });

  return { preambleLines, files };
}

function renderHistoryCommitDiff(headEl, bodyEl, titleText, diffText) {
  headEl.innerHTML = '';
  const titleSpan = document.createElement('span');
  titleSpan.className = 'git-diff-head-title';
  titleSpan.textContent = titleText;
  titleSpan.title = titleText;
  headEl.appendChild(titleSpan);

  if (!diffText || !diffText.trim()) {
    bodyEl.innerHTML = '<div class="git-empty">No diff output to display.</div>';
    return;
  }

  const { preambleLines, files } = parseCommitDiff(diffText);
  bodyEl.innerHTML = '';

  if (preambleLines.length) {
    const metaBlock = document.createElement('div');
    metaBlock.className = 'git-commit-meta-block';
    metaBlock.appendChild(buildDiffLinesFragment(preambleLines));
    bodyEl.appendChild(metaBlock);
  }

  if (!files.length) {
    if (!preambleLines.length) {
      bodyEl.innerHTML = '<div class="git-empty">No file changes to display.</div>';
    }
    return;
  }

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'git-diff-head-actions';

  const countSpan = document.createElement('span');
  countSpan.className = 'git-diff-file-count';
  countSpan.textContent = files.length + (files.length === 1 ? ' file' : ' files');
  actionsWrap.appendChild(countSpan);

  const expandAllBtn = document.createElement('button');
  expandAllBtn.type = 'button';
  expandAllBtn.id = 'gitHistoryExpandAllBtn';
  expandAllBtn.className = 'git-btn git-btn-sm';
  expandAllBtn.textContent = '＋ Expand All';
  expandAllBtn.title = 'Expand all file diffs';
  actionsWrap.appendChild(expandAllBtn);

  headEl.appendChild(actionsWrap);

  const filesWrap = document.createElement('div');
  filesWrap.className = 'git-diff-files';

  const cards = [];

  function setCardExpanded(card, expanded) {
    if (card.expanded === expanded) return;
    card.expanded = expanded;
    card.el.classList.toggle('expanded', expanded);
    card.toggleBtn.textContent = expanded ? '−' : '+';
    card.toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    card.toggleBtn.title = expanded ? 'Collapse file diff' : 'Expand file diff';
    if (expanded && !card.rendered) {
      card.bodyEl.appendChild(buildDiffLinesFragment(card.lines));
      card.rendered = true;
    }
  }

  function updateExpandAllButton() {
    const allExpanded = cards.length > 0 && cards.every((c) => c.expanded);
    expandAllBtn.textContent = allExpanded ? '− Collapse All' : '＋ Expand All';
    expandAllBtn.title = allExpanded ? 'Collapse all file diffs' : 'Expand all file diffs';
  }

  files.forEach((file) => {
    const cardEl = document.createElement('div');
    cardEl.className = 'git-diff-file';

    const fileHead = document.createElement('div');
    fileHead.className = 'git-diff-file-head';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'git-diff-file-toggle';
    toggleBtn.textContent = '+';
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.title = 'Expand file diff';

    const statusBadge = document.createElement('span');
    statusBadge.className = 'git-diff-status status-' + file.status.toLowerCase();
    statusBadge.textContent = file.status;

    const pathSpan = document.createElement('span');
    pathSpan.className = 'git-diff-file-path';
    pathSpan.textContent = file.path;
    pathSpan.title = file.path;

    fileHead.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFilePathContextMenu(e.clientX, e.clientY, file.path);
    };

    const statsSpan = document.createElement('span');
    statsSpan.className = 'git-diff-file-stats';
    if (file.isBinary) {
      const binSpan = document.createElement('span');
      binSpan.className = 'git-diff-stat-bin';
      binSpan.textContent = 'Binary';
      statsSpan.appendChild(binSpan);
    } else {
      if (file.additions > 0) {
        const addSpan = document.createElement('span');
        addSpan.className = 'git-diff-stat-add';
        addSpan.textContent = '+' + file.additions;
        statsSpan.appendChild(addSpan);
      }
      if (file.deletions > 0) {
        const delSpan = document.createElement('span');
        delSpan.className = 'git-diff-stat-del';
        delSpan.textContent = '-' + file.deletions;
        statsSpan.appendChild(delSpan);
      }
    }

    fileHead.appendChild(toggleBtn);
    fileHead.appendChild(statusBadge);
    fileHead.appendChild(pathSpan);
    fileHead.appendChild(statsSpan);

    const fileBody = document.createElement('div');
    fileBody.className = 'git-diff-file-body';

    cardEl.appendChild(fileHead);
    cardEl.appendChild(fileBody);
    filesWrap.appendChild(cardEl);

    const card = {
      el: cardEl,
      toggleBtn,
      bodyEl: fileBody,
      lines: file.lines,
      expanded: false,
      rendered: false,
    };
    cards.push(card);

    const onToggle = (ev) => {
      ev.stopPropagation();
      setCardExpanded(card, !card.expanded);
      updateExpandAllButton();
    };
    toggleBtn.onclick = onToggle;
    fileHead.onclick = onToggle;
  });

  expandAllBtn.onclick = () => {
    const allExpanded = cards.every((c) => c.expanded);
    cards.forEach((card) => setCardExpanded(card, !allExpanded));
    updateExpandAllButton();
  };

  bodyEl.appendChild(filesWrap);
}

export { renderHistoryCommitDiff, renderUnifiedDiff };
