const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = require('./source-loader.cjs');

// Load top-level function/const declarations by name, without running page wiring.
function load(names, extra = {}) {
  const context = vm.createContext({ ...extra });
  for (const name of names) {
    const m = new RegExp(`^(?:async )?function ${name}\\(|^const ${name}\\b`, 'm').exec(source);
    assert.ok(m, `${name} not found`);
    const end = source.indexOf('\n}\n', m.index);
    const stop = source.startsWith('const', m.index) ? source.indexOf(';\n', m.index) + 1 : end + 2;
    vm.runInContext(source.slice(m.index, stop), context);
  }
  return context;
}
const run = (ctx, code) => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));

test('escapeHtml escapes special characters and null', () => {
  const c = load(['escapeHtml']);
  assert.equal(c.escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(c.escapeHtml(null), '');
});

test('parseRustError parses JSON payloads and falls back to raw text', () => {
  const c = load(['parseRustError']);
  assert.equal(c.parseRustError('{"message":"boom","hasConflicts":true}').hasConflicts, true);
  assert.deepEqual(run(c, `parseRustError('plain')`), { message: 'plain', hasConflicts: false, operation: null });
  assert.equal(c.parseRustError(new Error('x')).message, 'x');
});

test('clampZoom bounds and rounds values', () => {
  const c = load(['ZOOM_MIN', 'ZOOM_MAX', 'clampZoom']);
  assert.equal(c.clampZoom(10), 2.5);
  assert.equal(c.clampZoom(0), 0.5);
  assert.equal(c.clampZoom('abc'), 1);
  assert.equal(c.clampZoom(1.2345), 1.23);
});

test('stripDiffPathPrefix removes quotes and a/ b/ prefixes', () => {
  const c = load(['stripDiffPathPrefix']);
  assert.equal(c.stripDiffPathPrefix('a/src/x.js'), 'src/x.js');
  assert.equal(c.stripDiffPathPrefix('"b/with space.txt"'), 'with space.txt');
  assert.equal(c.stripDiffPathPrefix(undefined), '');
});

const diffFns = ['stripDiffPathPrefix', 'parseDiffFileSection', 'parseCommitDiff'];

test('parseCommitDiff splits preamble and files with counts', () => {
  const c = load(diffFns);
  const diff = [
    'commit abc', 'Author: me', '',
    'diff --git a/a.txt b/a.txt', '--- a/a.txt', '+++ b/a.txt', '@@ -1,2 +1,2 @@', ' keep', '-old', '+new', '+more',
    'diff --git a/new.txt b/new.txt', 'new file mode 100644', '--- /dev/null', '+++ b/new.txt', '@@ -0,0 +1 @@', '+hi', '',
  ].join('\n');
  const r = run(c, `parseCommitDiff(${JSON.stringify(diff)})`);
  assert.deepEqual(r.preambleLines, ['commit abc', 'Author: me']);
  assert.equal(r.files.length, 2);
  assert.deepEqual(
    r.files.map(({ path, status, additions, deletions }) => ({ path, status, additions, deletions })),
    [
      { path: 'a.txt', status: 'M', additions: 2, deletions: 1 },
      { path: 'new.txt', status: 'A', additions: 1, deletions: 0 },
    ],
  );
});

test('parseDiffFileSection handles renames, deletes and binaries', () => {
  const c = load(diffFns);
  const rn = run(c, `parseDiffFileSection(['diff --git a/o b/n','rename from o','rename to n'])`);
  assert.equal(rn.status, 'R');
  assert.equal(rn.path, 'o → n');
  const del = run(c, `parseDiffFileSection(['diff --git a/gone b/gone','deleted file mode 100644','--- a/gone','+++ /dev/null'])`);
  assert.equal(del.status, 'D');
  assert.equal(del.path, 'gone');
  const bin = run(c, `parseDiffFileSection(['diff --git a/i.png b/i.png','Binary files a/i.png and b/i.png differ'])`);
  assert.equal(bin.isBinary, true);
  assert.equal(bin.path, 'i.png');
});

test('extractTagsFromRefs returns only tag names', () => {
  const c = load(['extractTagsFromRefs']);
  assert.deepEqual(run(c, `extractTagsFromRefs('HEAD -> main, tag: v1.0, origin/main, tag: v0.9')`), ['v1.0', 'v0.9']);
  assert.deepEqual(run(c, `extractTagsFromRefs('')`), []);
});

test('parseConflictHunks finds ours/theirs and counts markers', () => {
  const c = load(['parseConflictHunks', 'countConflictMarkerLines']);
  const text = 'a\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\nb\n';
  const hunks = run(c, `parseConflictHunks(${JSON.stringify(text)})`);
  assert.equal(hunks.length, 1);
  assert.equal(hunks[0].ours, 'ours\n');
  assert.equal(hunks[0].theirs, 'theirs\n');
  assert.equal(text.slice(hunks[0].start, hunks[0].end).startsWith('<<<<<<<'), true);
  assert.equal(c.countConflictMarkerLines(text), 1);
  assert.equal(c.countConflictMarkerLines('clean'), 0);
});

test('prFormatDuration and prChecksCounts format output', () => {
  const c = load(['prFormatDuration', 'prChecksCounts']);
  assert.equal(c.prFormatDuration(null), '');
  assert.equal(c.prFormatDuration(45), '45s');
  assert.equal(c.prFormatDuration(125), '2m 5s');
  const checks = { items: [{ state: 'success' }, { state: 'success' }, { state: 'failure' }] };
  assert.equal(c.prChecksCounts(checks), '2 successful and 1 failing checks');
});

test('GitHub URL builders handle commits, branches, and files', () => {
  const gitState = {
    credentials: {
      remotes: [{ name: 'origin', url: 'git@github.com:octocat/hello-world.git' }],
    },
    branches: { current: 'feature/my-branch' },
  };
  const c = load(
    ['getGitHubRemoteInfo', 'encodeGitHubPath', 'buildGitHubCommitUrl', 'buildGitHubBranchUrl', 'buildGitHubFileUrl'],
    { gitState }
  );
  assert.equal(c.buildGitHubCommitUrl('abc1234'), 'https://github.com/octocat/hello-world/commit/abc1234');
  assert.equal(c.buildGitHubBranchUrl('main'), 'https://github.com/octocat/hello-world/tree/main');
  assert.equal(c.buildGitHubBranchUrl('origin/feature/my-branch'), 'https://github.com/octocat/hello-world/tree/feature/my-branch');
  assert.equal(c.buildGitHubFileUrl('src/my file.js'), 'https://github.com/octocat/hello-world/blob/feature/my-branch/src/my%20file.js');
  assert.equal(c.buildGitHubFileUrl('README.md', 'main'), 'https://github.com/octocat/hello-world/blob/main/README.md');
  assert.equal(c.buildGitHubCommitUrl('abc1234', []), null);
});
