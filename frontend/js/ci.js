import { invoke, showToast } from './utils.js';
import { getActiveRepo, gitState } from './state.js';
import { openPrDetail, prUI } from './pull-requests.js';

// ---- Branch CI badge + notifications ----
const prBadge = document.getElementById('gitPrBadge');
const ciSeen = new Map(); // "<repo>#<pr>:<sha>" -> last overall state
let ciPolling = false;

function updatePrBadge(status) {
  if (!status || !status.pr) { prBadge.style.display = 'none'; prBadge.dataset.number = ''; return; }
  const overall = (status.checks && status.checks.overall) || 'none';
  prBadge.style.display = '';
  prBadge.dataset.number = status.pr.number;
  prBadge.innerHTML = '#' + status.pr.number + '<span class="pr-dot ' + overall + '"></span>';
  const txt = { success: 'All checks passed', failure: 'Some checks failed', pending: 'Checks in progress', none: 'No checks' }[overall];
  prBadge.title = 'PR #' + status.pr.number + ' · ' + txt + ' (click for details)';
}

function notifyCi(title, body) {
  showToast(title + ' — ' + body);
  invoke('notify_user', { title, body }).catch(() => {});
}

function handleCiTransition(status) {
  const checks = status.checks;
  if (!checks || checks.error || !checks.items) return;
  const pr = status.pr;
  const key = gitState.repoRoot + '#' + pr.number + ':' + pr.headSha;
  const prev = ciSeen.get(key);
  const now = checks.overall;
  ciSeen.set(key, now);
  if (prev === undefined || prev === now) return; // first observation or no change
  const label = '#' + pr.number + ' ' + pr.title;
  if (now === 'failure') {
    const failed = checks.items.filter((i) => i.state === 'failure').map((i) => i.name);
    notifyCi('❌ CI failed on ' + label, failed.slice(0, 3).join(', ') + (failed.length > 3 ? ' +' + (failed.length - 3) + ' more' : ''));
  } else if (now === 'success' && prev === 'pending') {
    notifyCi('✅ All checks passed on ' + label, checks.items.length + ' checks completed');
  }
}

async function pollBranchCi() {
  if (ciPolling || !gitState.repoRoot || !gitState.branches || !gitState.branches.current) return;
  ciPolling = true;
  try {
    const active = getActiveRepo();
    const status = await invoke('pr_branch_status', {
      repoPath: gitState.repoRoot,
      accountId: (active && active.accountId) || null,
      branch: gitState.branches.current,
    });
    updatePrBadge(status);
    if (status && status.pr) handleCiTransition(status);
  } catch {
    updatePrBadge(null);
  } finally {
    ciPolling = false;
  }
}

prBadge.onclick = () => {
  const n = Number(prBadge.dataset.number);
  if (!n) return;
  prUI.modal.classList.add('open');
  openPrDetail(n, 'checks');
};
setInterval(pollBranchCi, 30000);
setTimeout(pollBranchCi, 3000);

export { pollBranchCi };
