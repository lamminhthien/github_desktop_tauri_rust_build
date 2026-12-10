import { escapeHtml, invoke, showToast } from './utils.js';
import { appState, getActiveRepo, gitState } from './state.js';
import { el } from './dom.js';
import { applyAppState } from './rail.js';
import { refreshGitStatus } from './stashes-sync.js';

// ---- Multi-Account GitHub Modal ----
function openAccountsModal() {
  renderAccountsList();
  el.accountsModal.classList.add('open');
}

function closeAccountsModal() {
  stopOauthPolling();
  el.accountsModal.classList.remove('open');
}

function stopOauthPolling() {
  if (gitState.oauthPollTimer) {
    clearInterval(gitState.oauthPollTimer);
    gitState.oauthPollTimer = null;
  }
}

function renderAccountsList() {
  el.accountsList.innerHTML = '';
  if (!appState.accounts.length) {
    el.accountsList.innerHTML = '<div class="git-empty" style="padding:14px">No GitHub accounts added yet. Import from <code>gh</code> CLI or sign in below.</div>';
    return;
  }
  appState.accounts.forEach((acct) => {
    const isDefault = appState.defaultAccountId === acct.id;
    const card = document.createElement('div');
    card.className = 'acct-card';
    card.innerHTML =
      '<div class="acct-info">' +
        (acct.avatarUrl ? '<img class="acct-avatar" src="' + escapeHtml(acct.avatarUrl) + '" alt="" />' : '<div class="acct-avatar"></div>') +
        '<div style="min-width:0">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            '<strong>@' + escapeHtml(acct.login) + '</strong>' +
            '<span class="ghd-branch-pill">' + escapeHtml(acct.host) + '</span>' +
            '<span class="ghd-branch-pill">' + escapeHtml(acct.authMethod) + '</span>' +
            (isDefault ? '<span class="ghd-branch-pill default-pill">default</span>' : '') +
          '</div>' +
          '<div style="font-size:11.5px;color:var(--muted)">' + escapeHtml(acct.name) + ' &lt;' + escapeHtml(acct.email) + '&gt;</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-shrink:0">' +
        (!isDefault ? '<button class="ghd-btn ghd-btn-sm set-def-btn">Set Default</button>' : '') +
        '<button class="ghd-btn ghd-btn-danger ghd-btn-sm remove-acct-btn">Sign Out</button>' +
      '</div>';

    const defBtn = card.querySelector('.set-def-btn');
    if (defBtn) {
      defBtn.onclick = async () => {
        const updated = await invoke('github_set_default_account', { accountId: acct.id });
        applyAppState(updated);
        renderAccountsList();
        showToast('Default GitHub account set to @' + acct.login);
      };
    }
    card.querySelector('.remove-acct-btn').onclick = async () => {
      const updated = await invoke('github_remove_account', { accountId: acct.id });
      applyAppState(updated);
      renderAccountsList();
      if (getActiveRepo()) refreshGitStatus().catch(() => {});
      showToast('Signed out @' + acct.login);
    };
    el.accountsList.appendChild(card);
  });
}

export { closeAccountsModal, openAccountsModal, renderAccountsList, stopOauthPolling };
