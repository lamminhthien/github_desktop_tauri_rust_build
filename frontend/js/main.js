import { invoke, parseRustError, showToast } from './utils.js';
import { appState } from './state.js';
import { applyTheme } from './theme.js';
import { applyAppState, syncActiveRepoView } from './rail.js';
import './dom.js';
import './repository.js';
import './accounts.js';
import './clone.js';
import './diff.js';
import './changes.js';
import './branches-commits.js';
import './history-actions.js';
import './cherry-pick.js';
import './conflicts.js';
import './stashes-sync.js';
import './searchable-select.js';
import './events.js';
import './pull-requests.js';
import './ci.js';

// ---- Boot ----
applyTheme(appState.theme, { persist: false });
(async function init() {
  try {
    const state = await invoke('get_app_state');
    applyAppState(state);
    await syncActiveRepoView();
  } catch (err) {
    showToast('Init error: ' + parseRustError(err).message);
  }
})();
