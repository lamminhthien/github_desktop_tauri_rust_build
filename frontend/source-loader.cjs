// Loads the ES module sources as one plain script for vm-based tests:
// import/export statements are stripped, files are joined in dependency-friendly order.
const fs = require('node:fs');

const ORDER = [
  'utils', 'state', 'dom', 'theme', 'rail', 'repository', 'accounts', 'clone', 'diff', 'changes',
  'branches-commits', 'history-actions', 'cherry-pick', 'conflicts', 'stashes-sync', 'events',
  'pull-requests', 'ci', 'main',
];

const strip = (text) => text
  .replace(/^import[^;]*;\n/gm, '')
  .replace(/^export \{[^}]*\};\n/gm, '');

module.exports = ORDER.map((n) => strip(fs.readFileSync(`${__dirname}/js/${n}.js`, 'utf8'))).join('\n');
