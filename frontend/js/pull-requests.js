import { escapeHtml, invoke, openUrlInBrowser, parseRustError, showToast } from './utils.js';
import { getActiveRepo, gitState } from './state.js';
import { withLoading } from './repository.js';
import { refreshAllGit } from './stashes-sync.js';
import { pollBranchCi } from './ci.js';

// ---- Pull Requests ----
const prUI = {
  modal: document.getElementById('prModal'),
  title: document.getElementById('prModalTitle'),
  backBtn: document.getElementById('prBackBtn'),
  refreshBtn: document.getElementById('prRefreshBtn'),
  webBtn: document.getElementById('prOpenWebBtn'),
  closeBtn: document.getElementById('prCloseBtn'),
  listView: document.getElementById('prListView'),
  detailView: document.getElementById('prDetailView'),
  list: document.getElementById('prList'),
  filter: document.getElementById('prFilterInput'),
  stateSeg: document.getElementById('prStateSeg'),
};
const prState = { listState: 'open', pulls: [], webUrl: '', number: null, tab: 'conversation', detail: null, comments: null, checks: null, checksTimer: null, expandedChecks: new Set() };

function prArgs(extra) {
  const active = getActiveRepo();
  return Object.assign({ repoPath: gitState.repoRoot || (active && active.path), accountId: (active && active.accountId) || null }, extra || {});
}

function prRelTime(iso) {
  if (!iso) return '';
  const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [name, size] of units) {
    if (secs >= size) { const n = Math.floor(secs / size); return n + ' ' + name + (n > 1 ? 's' : '') + ' ago'; }
  }
  return 'just now';
}

function prStatus(pr) {
  if (pr.merged) return 'merged';
  if (pr.state === 'closed') return 'closed';
  return pr.draft ? 'draft' : 'open';
}

function prCheckIcon(state) {
  return { success: '✔', failure: '✖', pending: '●', skipped: '⊘' }[state] || '○';
}

function prStopPolling() {
  if (prState.checksTimer) { clearInterval(prState.checksTimer); prState.checksTimer = null; }
}

function closePrModal() {
  prStopPolling();
  prUI.modal.classList.remove('open');
}

function openPrModal() {
  if (!getActiveRepo()) return;
  prUI.modal.classList.add('open');
  showPrList();
}

function showPrList() {
  prStopPolling();
  prState.number = null;
  prUI.title.textContent = '🔃 Pull Requests';
  prUI.backBtn.style.display = 'none';
  prUI.listView.style.display = '';
  prUI.detailView.style.display = 'none';
  loadPrList();
}

async function loadPrList() {
  prUI.list.innerHTML = '<div class="pr-empty">Loading pull requests…</div>';
  try {
    const data = await invoke('pr_list', prArgs({ state: prState.listState }));
    prState.pulls = data.pulls || [];
    prState.webUrl = data.webUrl || '';
    renderPrList();
  } catch (err) {
    prUI.list.innerHTML = '<div class="pr-empty pr-error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

function renderPrList() {
  const q = prUI.filter.value.trim().toLowerCase();
  const rows = prState.pulls.filter((pr) => !q ||
    ('#' + pr.number + ' ' + pr.title + ' ' + pr.author + ' ' + pr.headRef + ' ' + pr.baseRef).toLowerCase().includes(q));
  if (!rows.length) {
    prUI.list.innerHTML = '<div class="pr-empty">No pull requests found.</div>';
    return;
  }
  prUI.list.innerHTML = '';
  rows.forEach((pr) => {
    const st = prStatus(pr);
    const row = document.createElement('div');
    row.className = 'pr-row';
    const labels = (pr.labels || []).map((l) => '<span class="pr-label">' + escapeHtml(l.name) + '</span>').join('');
    row.innerHTML =
      '<span class="pr-icon ' + st + '">' + (st === 'merged' ? '⑂' : '⇅') + '</span>' +
      '<div style="min-width:0;flex:1"><div class="pr-row-title">' + escapeHtml(pr.title) + (pr.draft ? ' <span class="pr-label">Draft</span>' : '') + labels + '</div>' +
      '<div class="pr-row-meta">#' + pr.number + ' opened ' + escapeHtml(prRelTime(pr.createdAt)) + ' by ' + escapeHtml(pr.author) +
      ' · ' + escapeHtml(pr.headRef) + ' → ' + escapeHtml(pr.baseRef) + '</div></div>';
    row.onclick = () => openPrDetail(pr.number);
    prUI.list.appendChild(row);
  });
}

async function openPrDetail(number, tab) {
  prStopPolling();
  prState.number = number;
  prState.tab = tab || 'conversation';
  prState.expandedChecks = new Set();
  prState.detail = prState.comments = prState.checks = null;
  prUI.backBtn.style.display = '';
  prUI.listView.style.display = 'none';
  prUI.detailView.style.display = '';
  prUI.title.textContent = '🔃 Pull Request #' + number;
  prUI.detailView.innerHTML = '<div class="pr-empty">Loading…</div>';
  await reloadPrDetail();
}

async function reloadPrDetail() {
  const number = prState.number;
  if (number == null) return;
  try {
    const detail = await invoke('pr_detail', prArgs({ number }));
    if (prState.number !== number) return;
    prState.detail = detail;
    renderPrDetail();
    const [comments, checks] = await Promise.all([
      invoke('pr_comments', prArgs({ number })).catch((e) => ({ error: parseRustError(e).message })),
      invoke('pr_checks', prArgs({ sha: detail.headSha })).catch((e) => ({ error: parseRustError(e).message })),
    ]);
    if (prState.number !== number) return;
    prState.comments = comments;
    prState.checks = checks;
    renderPrDetail();
    prStopPolling();
    if (checks && checks.overall === 'pending' && detail.state === 'open') {
      prState.checksTimer = setInterval(refreshPrChecks, 15000);
    }
  } catch (err) {
    if (prState.number !== number) return;
    prUI.detailView.innerHTML = '<div class="pr-empty pr-error">' + escapeHtml(parseRustError(err).message) + '</div>';
  }
}

async function refreshPrChecks() {
  const d = prState.detail;
  if (!d || !prUI.modal.classList.contains('open') || prState.number !== d.number) return prStopPolling();
  try {
    const checks = await invoke('pr_checks', prArgs({ sha: d.headSha }));
    if (prState.number !== d.number) return;
    prState.checks = checks;
    if (checks.overall !== 'pending') prStopPolling();
    if (!prUI.detailView.contains(document.activeElement) || document.activeElement.tagName === 'BODY') renderPrDetail();
  } catch {}
}

function renderPrBody(text) {
  return text && text.trim() ? escapeHtml(text) : '';
}

function renderPrHunk(hunk) {
  if (!hunk) return '';
  const lines = hunk.split('\n').slice(-6).map((l) => {
    const cls = l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '';
    return '<span class="' + cls + '">' + escapeHtml(l) + '</span>';
  });
  return '<pre class="pr-hunk">' + lines.join('\n') + '</pre>';
}

function renderPrComment(c) {
  const avatar = c.avatar ? '<img class="pr-avatar" src="' + escapeHtml(c.avatar) + '" alt="" />' : '';
  let head = avatar + '<strong>' + escapeHtml(c.author) + '</strong>';
  if (c.kind === 'review') {
    const labelMap = { APPROVED: 'approved', CHANGES_REQUESTED: 'requested changes', COMMENTED: 'reviewed', DISMISSED: 'review dismissed' };
    head += ' <span class="pr-review-state ' + escapeHtml(c.state) + '">' + escapeHtml(labelMap[c.state] || c.state.toLowerCase()) + '</span>';
  } else if (c.kind === 'inline') {
    head += ' commented on <code>' + escapeHtml(c.path) + (c.line ? ':' + c.line : '') + '</code>';
  } else {
    head += ' commented';
  }
  head += ' · ' + escapeHtml(prRelTime(c.createdAt));
  const link = c.htmlUrl ? '<a style="margin-left:auto;cursor:pointer;color:var(--accent-fg)" data-open-url="' + escapeHtml(c.htmlUrl) + '">↗</a>' : '';
  const body = renderPrBody(c.body);
  return '<div class="pr-card"><div class="pr-card-head">' + head + link + '</div>' +
    (c.kind === 'inline' ? renderPrHunk(c.diffHunk) : '') +
    (body ? '<div class="pr-card-body">' + body + '</div>' : '') + '</div>';
}

function prFormatDuration(secs) {
  if (secs == null) return '';
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return m ? m + 'm ' + s + 's' : s + 's';
}

function prCheckLabel(c) {
  const dur = prFormatDuration(c.durationSecs);
  const inDur = dur ? ' in ' + dur : '';
  if (c.state === 'pending') return 'In progress';
  if (c.state === 'success') return 'Successful' + inDur;
  if (c.state === 'skipped') return c.conclusion === 'neutral' ? 'Neutral' : 'Skipped';
  if (c.conclusion === 'cancelled') return 'Cancelled' + inDur;
  if (c.conclusion === 'timed_out') return 'Timed out' + inDur;
  return 'Failed' + inDur;
}

function prChecksCounts(checks) {
  const n = (s) => checks.items.filter((i) => i.state === s).length;
  const parts = [];
  if (n('success')) parts.push(n('success') + ' successful');
  if (n('failure')) parts.push(n('failure') + ' failing');
  if (n('pending')) parts.push(n('pending') + ' in progress');
  if (n('skipped')) parts.push(n('skipped') + ' skipped');
  const last = parts.pop();
  return (parts.length ? parts.join(', ') + ' and ' : '') + last + ' checks';
}

function prDonutStyle(checks) {
  const total = checks.items.length || 1;
  const colors = [['success', '#3fb950'], ['skipped', '#6e7681'], ['pending', '#d29922'], ['failure', '#f85149']];
  let acc = 0;
  const stops = [];
  colors.forEach(([state, color]) => {
    const share = (checks.items.filter((i) => i.state === state).length / total) * 100;
    if (share > 0) { stops.push(color + ' ' + acc + '% ' + (acc + share) + '%'); acc += share; }
  });
  return 'background:conic-gradient(' + stops.join(',') + ')';
}

function renderPrChecks() {
  const checks = prState.checks;
  if (!checks) return '<div class="pr-empty">Loading checks…</div>';
  if (checks.error) return '<div class="pr-empty pr-error">' + escapeHtml(checks.error) + '</div>';
  if (!checks.items.length) return '<div class="pr-empty">No CI checks reported for this commit.</div>';
  const titles = {
    success: 'All checks have passed',
    failure: 'Some checks were not successful',
    pending: "Some checks haven't completed yet",
  };
  const rank = { failure: 0, pending: 1, success: 2, skipped: 3 };
  const groups = new Map();
  checks.items.forEach((c, idx) => {
    c._idx = idx;
    const g = c.group || 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(c);
  });
  const names = [...groups.keys()].sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
  const rows = names.map((g) => '<div class="pr-group">' + escapeHtml(g) + '</div>' +
    groups.get(g).sort((a, b) => (rank[a.state] - rank[b.state]) || a.name.localeCompare(b.name)).map((c) => {
      const open = prState.expandedChecks.has(c._idx);
      const body = [c.detail, c.summary].filter(Boolean).join('\n\n');
      return '<div class="pr-check" data-pr-check="' + c._idx + '"><span class="pr-check-icon pr-st-' + c.state + '">' + prCheckIcon(c.state) + '</span>' +
        '<div><div class="pr-check-name">' + escapeHtml(c.name) + '</div><div class="pr-row-meta" style="margin:0">' + escapeHtml(prCheckLabel(c)) + '</div></div>' +
        '<span class="pr-check-chevron">' + (open ? '⌃' : '⌄') + '</span></div>' +
        (open ? '<div class="pr-check-detail">' + (body ? escapeHtml(body) + '\n\n' : '') +
          (c.url ? '<a data-open-url="' + escapeHtml(c.url) + '">View details on GitHub ↗</a>' : '') + '</div>' : '');
    }).join('')).join('');
  return '<div><div class="pr-checks-head"><div class="pr-donut" style="' + prDonutStyle(checks) + '"></div>' +
    '<div style="flex:1"><div class="pr-checks-title ' + checks.overall + '">' + escapeHtml(titles[checks.overall] || 'Checks') + '</div>' +
    '<div class="pr-checks-sub">' + escapeHtml(prChecksCounts(checks)) + '</div></div>' +
    '<button class="ghd-btn" data-pr-act="rerun">↻ Re-run Checks</button></div>' +
    '<div class="pr-checks-box">' + rows + '</div></div>';
}

function prChecksSummary() {
  const c = prState.checks;
  if (!c || c.error) return { text: c && c.error ? 'Checks unavailable' : 'Checking CI…', state: 'pending' };
  const n = (s) => c.items.filter((i) => i.state === s).length;
  if (c.overall === 'none') return { text: 'No checks', state: 'skipped' };
  if (c.overall === 'failure') return { text: n('failure') + ' failing, ' + n('success') + ' passing', state: 'failure' };
  if (c.overall === 'pending') return { text: n('pending') + ' pending, ' + n('success') + ' passing', state: 'pending' };
  return { text: 'All ' + n('success') + ' checks passed', state: 'success' };
}

function renderPrMergeBox(d) {
  if (d.merged) {
    return '<div class="pr-merge-box done"><strong>⑂ Merged' + (d.mergedBy ? ' by ' + escapeHtml(d.mergedBy) : '') + '</strong>' +
      '<span class="pr-row-meta">' + escapeHtml(prRelTime(d.mergedAt)) + ' into ' + escapeHtml(d.baseRef) + '</span></div>';
  }
  if (d.state === 'closed') {
    return '<div class="pr-merge-box blocked"><strong>This pull request is closed.</strong>' +
      '<div class="pr-merge-row"><button class="ghd-btn" data-pr-act="reopen">Reopen pull request</button></div></div>';
  }
  const checks = prChecksSummary();
  const methods = [['merge', 'Create a merge commit'], ['squash', 'Squash and merge'], ['rebase', 'Rebase and merge']]
    .filter(([m]) => d.allowedMethods[m]);
  let status;
  let ready = true;
  if (d.draft) { status = '⚠ This pull request is a draft.'; ready = false; }
  else if (d.mergeable === false || d.mergeableState === 'dirty') { status = '✖ This branch has conflicts that must be resolved.'; ready = false; }
  else if (d.mergeableState === 'blocked') { status = '⚠ Merging is blocked (required reviews or checks are not satisfied).'; ready = false; }
  else if (d.mergeable === null) { status = '… Mergeability is still being computed. Refresh in a moment.'; }
  else if (d.mergeableState === 'behind') { status = '⚠ This branch is behind the base branch.'; }
  else status = '✔ This branch has no conflicts with the base branch.';
  const canMerge = d.canMerge && methods.length > 0;
  const preferred = prState.mergeMethod && methods.some(([m]) => m === prState.mergeMethod) ? prState.mergeMethod : (methods[0] || ['merge'])[0];
  return '<div class="pr-merge-box ' + (ready && checks.state !== 'failure' ? 'ready' : 'blocked') + '">' +
    '<div><span class="pr-st-' + checks.state + '">' + prCheckIcon(checks.state) + '</span> <strong>CI:</strong> ' + escapeHtml(checks.text) + '</div>' +
    '<div>' + escapeHtml(status) + '</div>' +
    (canMerge
      ? '<div class="pr-merge-row"><select id="prMergeMethod" class="git-select">' +
        methods.map(([m, label]) => '<option value="' + m + '"' + (m === preferred ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>' +
        '<button class="ghd-btn ghd-btn-success" data-pr-act="merge"' + (ready ? '' : ' title="GitHub may reject this merge"') + '>' + (ready && checks.state !== 'failure' ? 'Merge pull request' : 'Merge anyway') + '</button>' +
        '<button class="ghd-btn" data-pr-act="close">Close pull request</button></div>' +
        '<div id="prMergeExtra" style="display:none;gap:8px;flex-direction:column"><input type="text" id="prMergeTitle" placeholder="Commit title (optional)" />' +
        '<textarea id="prMergeMessage" rows="3" placeholder="Commit message (optional)"></textarea></div>'
      : '<div class="pr-row-meta">You do not have permission to merge this pull request.</div>') +
    '<div id="prMergeError" class="pr-error" style="display:none"></div></div>';
}

function renderPrDetail() {
  const d = prState.detail;
  if (!d) return;
  const st = prStatus(d);
  const stLabel = { open: 'Open', closed: 'Closed', merged: 'Merged', draft: 'Draft' }[st];
  const comments = prState.comments;
  const commentCount = Array.isArray(comments) ? comments.length : 0;
  const checks = prChecksSummary();
  const prevText = document.getElementById('prNewComment') ? document.getElementById('prNewComment').value : '';
  let tabBody;
  if (prState.tab === 'checks') {
    tabBody = renderPrChecks();
  } else {
    const body = renderPrBody(d.body);
    tabBody = '<div class="pr-card"><div class="pr-card-head"><strong>' + escapeHtml(d.author) + '</strong> opened ' + escapeHtml(prRelTime(d.createdAt)) + '</div>' +
      '<div class="pr-card-body' + (body ? '' : ' empty') + '">' + (body || 'No description provided.') + '</div></div>' +
      (!comments ? '<div class="pr-empty">Loading comments…</div>'
        : comments.error ? '<div class="pr-empty pr-error">' + escapeHtml(comments.error) + '</div>'
        : comments.map(renderPrComment).join('')) +
      '<div class="pr-comment-box"><textarea id="prNewComment" rows="3" placeholder="Leave a comment"></textarea>' +
      '<button class="ghd-btn ghd-btn-primary" data-pr-act="comment">Comment</button></div>';
  }
  const labels = (d.labels || []).map((l) => '<span class="pr-label">' + escapeHtml(l.name) + '</span>').join('');
  prUI.detailView.innerHTML =
    '<div><div class="pr-title-line">' + escapeHtml(d.title) + ' <span style="color:var(--muted);font-weight:400">#' + d.number + '</span></div>' +
    '<div class="pr-sub"><span class="pr-badge ' + st + '">' + stLabel + '</span>' +
    '<span><strong>' + escapeHtml(d.author) + '</strong> wants to merge ' + d.commits + ' commit' + (d.commits === 1 ? '' : 's') +
    ' from <code>' + escapeHtml(d.headRef) + '</code> into <code>' + escapeHtml(d.baseRef) + '</code></span>' +
    '<span>+' + d.additions + ' −' + d.deletions + ' · ' + d.changedFiles + ' files</span>' + labels + '</div></div>' +
    renderPrMergeBox(d) +
    '<div class="pr-tabs"><button data-pr-tab="conversation" class="' + (prState.tab === 'conversation' ? 'active' : '') + '">Conversation' + (commentCount ? ' (' + commentCount + ')' : '') + '</button>' +
    '<button data-pr-tab="checks" class="' + (prState.tab === 'checks' ? 'active' : '') + '"><span class="pr-st-' + checks.state + '">' + prCheckIcon(checks.state) + '</span> Checks</button></div>' +
    tabBody;
  const newComment = document.getElementById('prNewComment');
  if (newComment && prevText) newComment.value = prevText;
  prUI.webBtn.dataset.url = d.htmlUrl || '';
}

function prRunAction(btn) {
  return withLoading(btn, () => prRunActionInner(btn));
}

async function prRunActionInner(btn) {
  const d = prState.detail;
  const act = btn.getAttribute('data-pr-act');
  const errEl = document.getElementById('prMergeError');
  const showErr = (msg) => { if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; } else showToast(msg); };
  btn.disabled = true;
  try {
    if (act === 'merge') {
      const methodEl = document.getElementById('prMergeMethod');
      const method = methodEl.value;
      prState.mergeMethod = method;
      const extra = document.getElementById('prMergeExtra');
      if (extra.style.display === 'none' && method !== 'rebase') {
        // First click reveals optional commit message fields, second confirms.
        extra.style.display = 'flex';
        btn.textContent = 'Confirm ' + (method === 'squash' ? 'squash and merge' : 'merge');
        btn.disabled = false;
        return;
      }
      btn.textContent = 'Merging…';
      const res = await invoke('pr_merge', prArgs({
        number: d.number, method,
        title: (document.getElementById('prMergeTitle') || {}).value || null,
        message: (document.getElementById('prMergeMessage') || {}).value || null,
        sha: d.headSha,
      }));
      showToast(res.merged ? 'Merged pull request #' + d.number : (res.message || 'Merge did not complete'));
      await refreshAllGit().catch(() => {});
      await reloadPrDetail();
    } else if (act === 'close' || act === 'reopen') {
      await invoke('pr_set_state', prArgs({ number: d.number, state: act === 'close' ? 'closed' : 'open' }));
      showToast((act === 'close' ? 'Closed' : 'Reopened') + ' pull request #' + d.number);
      await reloadPrDetail();
    } else if (act === 'rerun') {
      const n = await invoke('pr_rerun_checks', prArgs({ sha: d.headSha }));
      showToast('Re-running ' + n + ' workflow' + (n === 1 ? '' : 's'));
      await new Promise((r) => setTimeout(r, 2000));
      await reloadPrDetail();
      pollBranchCi();
    } else if (act === 'comment') {
      const box = document.getElementById('prNewComment');
      const body = box.value.trim();
      if (!body) { btn.disabled = false; return; }
      await invoke('pr_add_comment', prArgs({ number: d.number, body }));
      box.value = '';
      prState.comments = await invoke('pr_comments', prArgs({ number: d.number }));
      renderPrDetail();
    }
  } catch (err) {
    btn.disabled = false;
    if (act === 'merge') btn.textContent = 'Merge pull request';
    if (act === 'rerun') { showToast(parseRustError(err).message); return; }
    showErr(parseRustError(err).message);
  }
}

prUI.detailView.addEventListener('click', (e) => {
  const link = e.target.closest('[data-open-url]');
  if (link) { openUrlInBrowser(link.getAttribute('data-open-url')); return; }
  const chk = e.target.closest('[data-pr-check]');
  if (chk) {
    const i = Number(chk.getAttribute('data-pr-check'));
    if (prState.expandedChecks.has(i)) prState.expandedChecks.delete(i); else prState.expandedChecks.add(i);
    renderPrDetail();
    return;
  }
  const tab = e.target.closest('[data-pr-tab]');
  if (tab) { prState.tab = tab.getAttribute('data-pr-tab'); renderPrDetail(); return; }
  const act = e.target.closest('[data-pr-act]');
  if (act) prRunAction(act);
});
prUI.stateSeg.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pr-state]');
  if (!b) return;
  prState.listState = b.getAttribute('data-pr-state');
  prUI.stateSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
  loadPrList();
});
prUI.filter.oninput = renderPrList;
prUI.backBtn.onclick = showPrList;
prUI.closeBtn.onclick = closePrModal;
prUI.modal.onclick = (e) => { if (e.target === prUI.modal) closePrModal(); };
prUI.refreshBtn.onclick = () => (prState.number != null ? reloadPrDetail() : loadPrList());
prUI.webBtn.onclick = () => {
  const url = prState.number != null ? prUI.webBtn.dataset.url : prState.webUrl && prState.webUrl + '/pulls';
  if (url) openUrlInBrowser(url);
};
document.getElementById('gitPrOpenBtn').onclick = openPrModal;

export { closePrModal, openPrDetail, prUI };
