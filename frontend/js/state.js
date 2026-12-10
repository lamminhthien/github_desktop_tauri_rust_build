import { clampZoom } from './utils.js';

// ---- Application State ----
const appState = {
  repositories: [],
  accounts: [],
  activeRepoId: null,
  defaultAccountId: null,
  oauthClientId: '',
  repoFilter: '',
  theme: localStorage.getItem('git-studio-theme') || 'dark',
  zoom: clampZoom(parseFloat(localStorage.getItem('git-studio-zoom')) || 1.0),
};

const GITHUB_THEMES = [
  {
    id: 'system',
    name: 'System (Auto)',
    subtitle: 'Syncs with macOS Light / Dark',
    icon: '🌗',
    split: true,
    lightPreview: { rail: '#eff2f5', canvas: '#ffffff', accent: '#0969da', add: '#dafbe1', del: '#ffebe9' },
    darkPreview: { rail: '#010409', canvas: '#0d1117', accent: '#1f6feb', add: '#238636', del: '#f85149' },
  },
  {
    id: 'dark',
    name: 'GitHub Dark',
    subtitle: 'Default dark theme',
    icon: '🌙',
    preview: { rail: '#010409', canvas: '#0d1117', bar: '#30363d', accent: '#1f6feb', add: '#2ea043', del: '#f85149' },
  },
  {
    id: 'light',
    name: 'GitHub Light',
    subtitle: 'Default light theme',
    icon: '☀️',
    preview: { rail: '#eff2f5', canvas: '#ffffff', bar: '#d0d7de', accent: '#0969da', add: '#1f883d', del: '#cf222e' },
  },
  {
    id: 'dark-dimmed',
    name: 'GitHub Dark Dimmed',
    subtitle: 'Softer slate dark theme',
    icon: '🌆',
    preview: { rail: '#1c2128', canvas: '#22272e', bar: '#444c56', accent: '#316dca', add: '#46954a', del: '#e5534b' },
  },
  {
    id: 'dark-high-contrast',
    name: 'Dark High Contrast',
    subtitle: 'Crisp high-contrast dark',
    icon: '🌑',
    preview: { rail: '#010409', canvas: '#0a0c10', bar: '#7a828e', accent: '#409eff', add: '#26cd4d', del: '#ff6b69' },
  },
  {
    id: 'light-high-contrast',
    name: 'Light High Contrast',
    subtitle: 'Crisp high-contrast light',
    icon: '🔆',
    preview: { rail: '#e7ecf0', canvas: '#ffffff', bar: '#20252c', accent: '#0349b4', add: '#055d20', del: '#a0111f' },
  },
  {
    id: 'dark-colorblind',
    name: 'Dark Colorblind',
    subtitle: 'Protanopia & Deuteranopia',
    icon: '👁️',
    preview: { rail: '#010409', canvas: '#0d1117', bar: '#30363d', accent: '#1f6feb', add: '#58a6ff', del: '#ec775c' },
  },
  {
    id: 'light-colorblind',
    name: 'Light Colorblind',
    subtitle: 'Protanopia & Deuteranopia',
    icon: '👁️',
    preview: { rail: '#eff2f5', canvas: '#ffffff', bar: '#d0d7de', accent: '#0969da', add: '#0969da', del: '#bc4c00' },
  },
];

const gitState = {
  repoRoot: '',
  activeTab: 'changes',
  status: null,
  credentials: null,
  branches: null,
  commits: [],
  selectedFile: null,
  selectedCommitSha: null,
  selectedCommitShas: [],
  commitSelectionAnchor: -1,
  selectedStashRef: null,
  cpModal: {
    open: false,
    commits: [],
    sourceBranch: '',
    targetBranch: '',
    filter: '',
  },
  conflictModal: {
    open: false,
    operation: 'cherry-pick',
    trackedFiles: [],
    activeConflicts: {},
    editingFile: null,
    editingContent: '',
  },
  cloneModal: {
    open: false,
    mode: 'github',
    remoteRepos: [],
    selectedRepo: null,
  },
  historyActionModal: {
    open: false,
    type: null,
    commits: [],
    onConfirm: null,
  },
  oauthPollTimer: null,
  oauthDeviceData: null,
};

function getActiveRepo() {
  return appState.repositories.find((r) => r.id === appState.activeRepoId) || null;
}

function getAccountById(id) {
  if (!id) return null;
  return appState.accounts.find((a) => a.id === id) || null;
}

export { GITHUB_THEMES, appState, getAccountById, getActiveRepo, gitState };
