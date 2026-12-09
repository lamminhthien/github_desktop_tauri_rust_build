# GitHub Desktop comparison and improvement plan

Audit date: 2026-12-09. Application source baseline: `7024ccb`.

## Scope and confidence

Four agents split the assessment into branch/sync workflows, local Git operations,
GitHub/app integration, and first-party GitHub Desktop feature research. This is a
source-based comparison, not a GUI acceptance test or a claim of full parity.
Implemented means a source-backed workflow exists; it does not mean every edge
case has been exercised.

The existing frontend suite passed: `node --test frontend/app.test.cjs` (7 tests).
These tests focus on publishing states, not the entire application.
`cargo test --manifest-path src-tauri/Cargo.toml --offline` could not run because
the local Cargo cache lacks `adler2 v2.0.1`. No dependencies were installed.
No application behavior was changed during this audit.

## Important correction: publishing is already present

**Publish Repository** and **Publish Branch** are different operations, and neither
should be scheduled as a wholly new feature:

- Publish Repository creates a GitHub repository, adds `origin`, and pushes when
  there is a commit. An empty local repository can be published before its first
  commit. Creation and retry handling are present in
  `src-tauri/src/lib.rs:175-211`.
- Publish Branch uploads a local branch to an existing remote and establishes
  tracking. Existing frontend tests distinguish this from Publish Repository.
- Publishing-state tests cover repositories without `origin`, privacy defaults,
  account selection, retained `origin` after push failure, and a configured
  upstream without `origin`.

The improvement target is discoverability, correct state transitions, and
recovery around these operations, rather than a second publishing implementation.

There is a concrete branch-publishing gap: a repository with only a non-`origin`
remote and no upstream has no Publish Branch action. The button requires either
`origin` or an existing upstream, and the publish command targets `origin`:
`frontend/app.js:1384-1396`; `src-tauri/src/git.rs:857-874`.

## Branch and sync comparison

| Workflow | Current status | Evidence and remaining gap |
| --- | --- | --- |
| Publish Repository | Implemented | Distinct GitHub creation workflow, including empty repository and retry states; see above. |
| Publish Branch | Partial | Standard `origin` flow exists; choosing another remote and establishing tracking there is not exposed. |
| Fetch, pull, push | Implemented, recovery gap | A failed pull shows a toast without refreshing conflicts it may have created: `frontend/app.js:3306-3319`. |
| Force push | Implemented, unsafe default for the force action | Frontend requests plain force despite backend lease support: `frontend/app.js:3250-3272`; `src-tauri/src/git.rs:875-879`. Ordinary push is not being described as a force push. |
| Branch creation/switch/delete | Implemented | Local lifecycle exists: `frontend/app.js:1534-1564`; `src-tauri/src/git.rs:603-681`. |
| Branch rename and remote checkout | Missing in audited UI | Switcher lists local branches; no rename workflow found in those paths. |
| Rebase | Implemented | Start/continue/skip/abort are present. Do not duplicate this as a new feature. |
| Merge initiation | Missing | Existing merge conflicts can be resolved, but no start-merge command was found: `frontend/app.js:1376-1381`; `src-tauri/src/git.rs:1271-1301`. Desktop supports explicit merge workflows [D4]. |

## Local Git comparison

| Workflow | Current status | Evidence and remaining gap |
| --- | --- | --- |
| File staging and commits | Implemented | File/all staging, summary, description, optional hook bypass: `frontend/app.js:1401-1516,3228-3247`; `src-tauri/src/git.rs:443-462,815-840`. |
| Partial-file commits | Missing | Current staging is file-level; no hunk/line selection in the above workflow. Desktop documents partial-line commits [D5]. |
| Amend, undo, revert | Implemented | Do not duplicate these features: `frontend/app.js:1809-1843,2074-2137,2272-2342`; `src-tauri/src/git.rs:1345-1386,1408-1455`. |
| Cherry-pick and squash | Implemented, safety work needed | Multi-selection and contiguous squash exist: `frontend/app.js:2140-2208,2535-2541,2823-2851`; `src-tauri/src/git.rs:1029-1098,1514-1605`. |
| History navigation | Partial | Loads 50 commits without pagination/search: `frontend/app.js:2370-2384`; `frontend/index.html:156-184`. |
| Diff presentation | Partial | Unified text and per-file history exist; binary content has no visual comparison: `frontend/app.js:955-981,1105-1238`. |
| Stashes | Partial | Create, preview, apply, pop, drop exist; drop confirmation and untracked preview need work: `frontend/app.js:2753-2820`; `src-tauri/src/git.rs:936-1004`. |
| Conflicts | Partial | Inline hunk resolution and editor handoffs exist, but binary/deletion choices are constrained by text-editor visibility: `frontend/app.js:2544-2751`; `frontend/index.html:436-450`. An integrated merge editor is not required for Desktop parity [D4]. |

## GitHub and application integration comparison

| Workflow | Current status | Evidence and remaining gap |
| --- | --- | --- |
| Multiple accounts and Enterprise | Implemented, reliability gaps | PAT, device flow, and `gh` import: `src-tauri/src/github.rs:97-116,238-256,375-477`. Device polling and multi-account CLI fallback need correction. |
| Clone from GitHub | Partial | Browser fetches only the first 100 repositories and filters locally: `src-tauri/src/github.rs:571-588`; `frontend/app.js:921-925`. Account switching can retain a prior selection. |
| Local repository creation | Partial | Requires a signed-in account even for local-only creation: `frontend/app.js:673-676,735-737`; `src-tauri/src/git.rs:1741-1753`. Desktop supports local repository creation without GitHub publication. |
| Publish to an organization | Missing | Current create API targets personal `/user/repos`: `src-tauri/src/github.rs:519-540`. Desktop has an organization choice [D1]. |
| Pull requests and checks | Missing | Workspace tabs cover Changes, History, Stashes, not PR workflows: `frontend/index.html:126-130`; `src-tauri/src/github.rs:519-606`. Desktop has PR preview, checkout and check status; final PR creation/review can use the browser [D7-D8]. |
| Fork contribution workflow | Missing | No fork API/workflow in the audited GitHub integration. Desktop offers forking when the user lacks write access [D9]. |
| Repository settings | Partial | Account binding and identity sync exist: `frontend/app.js:1262-1326`. Remotes are inspected but not managed through settings: `src-tauri/src/git.rs:207-236`. |
| Themes, zoom, external apps | Implemented, polish needed | Themes and persisted zoom: `frontend/app.js:69-128,503-511`; editor/terminal buttons: `frontend/index.html:98-103`. Do not schedule these as absent. |
| Keyboard and accessibility | Partial | Clickable repository rows and unnamed dialogs need semantic controls/focus behavior: `frontend/app.js:573-598,931-950`; `frontend/index.html:263-267,332-336`. Custom native menus are not configured in `src-tauri/src/lib.rs:677-767`. |
| LFS and submodules | Partial / unverified | Plain system `git clone` is used: `src-tauri/src/git.rs:1794-1802`; no onboarding controls in `frontend/index.html:331-390`. Existing system Git configuration may already support LFS; this is not proof every LFS clone fails. Desktop bundles LFS but initial tracking still uses CLI [D10]. |
| Distribution and updates | Partial | Bundling/build targets exist; no updater in audited configuration: `src-tauri/tauri.conf.json:26-31`; `package.json:7-19`; `src-tauri/src/lib.rs:677-767`. Signing/notarization and installed-app behavior were not tested. |

## Implementation rules

- Preserve existing multi-account behavior, staged content, local changes, and
  publishing retries. Do not silently fall back to another account or remote.
- Treat destructive/rewrite operations as explicit workflows with recoverable
  failure states. Never use a hard reset as generic error cleanup.
- Keep Git behavior in Rust and frontend state/UI in JavaScript. Extend the
  existing invoke bridge in `src-tauri/src/lib.rs` where necessary.
- Tests that operate on Git repositories must use isolated temporary repositories
  and local bare remotes, never the developer's repository or real accounts.
- Use mocked GitHub responses for API tests. Live smoke tests require disposable
  repositories and explicit approval before remote mutations.
- Implementation sizes below are relative: S = narrow change, M = cross-layer
  workflow, L = substantial Git/UI capability. They are not calendar promises.

## Local Git implementation tickets

| ID | Priority / size | Change | Acceptance checks |
| --- | --- | --- | --- |
| SAFE-1 | P0 / M | Make both squash paths recoverable if hooks or commit creation fail. Both require a clean tree first, but move HEAD before attempting the new commit: `src-tauri/src/git.rs:1249-1269,1537-1544,1577-1604`. Capture recovery state before rewriting. | A rejecting commit hook preserves or safely restores the original branch/HEAD, index, and worktree for both paths without overwriting concurrent or hook-created changes; successful squash still works; UI refreshes after failure. |
| SAFE-2 | P0 / M | Complete existing marker protection. The UI shows a block count (`frontend/app.js:2673-2690`), but Save & Mark Resolved does not enforce it. Large files can report zero without inspection: `src-tauri/src/git.rs:1144-1163,1225-1230`; `frontend/app.js:3410-3414`. | Remaining markers trigger an explicit warning; files over 512 KiB have an honest unknown/large-file state; intentional marker text requires an explicit override; resolved content can continue. |
| GIT-1 | P1 / M | Parse status using NUL-delimited output and preserve exact paths. Current porcelain parsing is line-based: `src-tauri/src/git.rs:275-277,306-375`. | Stage, diff, and discard work for spaces, quotes, Unicode, newline filenames, and renames without acting on another file. |
| GIT-2 | P1 / S | Confirm stash drop, show untracked stash contents, and expose recovery after failed apply/pop. | Cancel leaves the stash untouched; untracked content appears in preview; a conflicting pop retains the stash and opens the conflict workflow. Evidence: `frontend/app.js:2782-2820`; `src-tauri/src/git.rs:970-972`. |
| GIT-3 | P1 / M | Put binary and modify/delete conflict choices outside the inline text editor; label choices according to the active operation. Depends on SAFE-2. | Binary and modify/delete conflicts resolve correctly during merge and rebase, including keeping a deletion, without requiring UTF-8 content. |
| DIFF-1 | P2 / L | Add hunk/line staging and unstaging using index-safe patch application. Depends on GIT-1. | Commit one of two selected hunks while the other remains unchanged and unstaged; cover added/deleted lines, stale diffs, and partially staged files. |
| HIST-1 | P2 / M | Add incremental history loading and commit search beyond the initial 50. | Find and inspect a commit older than the first page; changing repositories/branches does not append stale results. |
| DIFF-2 | P2 / M | Add image before/after previews and honest unsupported binary/large-file states. Untracked non-UTF-8 currently becomes empty text: `src-tauri/src/git.rs:413-431`. | Added, modified, and deleted images render; unsupported binaries never masquerade as empty text. Start with side-by-side; advanced modes can follow. |

## Branch and sync implementation tickets

| ID | Priority / size | Change | Acceptance checks |
| --- | --- | --- | --- |
| SYNC-1 | P1 / M | Make Publish Branch discoverable for any configured remote, with explicit destination and upstream setup. Reuse an existing upstream when appropriate; do not assume `origin`. | Cover `origin`, non-`origin`-only, multiple remotes, remote name differing from local branch, no remote, rejected push, and successful persisted upstream. Publish Repository remains a separate GitHub-creation action. |
| SYNC-2 | P1 / M | Refresh repository/conflict state after a failed pull and guide recovery rather than only showing a toast. Reuse SAFE-2/GIT-3 conflict UI as those improvements land. | Real temporary-repository fixtures produce merge/rebase conflicts and divergence; UI exposes the active operation and appropriate continue/abort/retry actions; no local changes are lost. |
| SAFE-3 | P1 / S | Replace the normal force-push action with an explicitly targeted lease-protected push and clear confirmation. Keep ordinary push unchanged. | A remote advanced by another clone rejects the lease; unchanged remote succeeds; tests verify the intended remote/ref is targeted and a lease rejection never retries with plain force. |
| BRANCH-1 | P1 / M | Add branch merge selection and operation-aware abort/continue recovery. Depends on SAFE-2 and GIT-3 for complete conflict handling. | Fast-forward, explicit merge commit, already-merged, conflict, and abort preserve the expected branch/index/worktree; unresolved conflicts cannot silently finish. |
| BRANCH-2 | P2 / M | Add branch rename and remote-tracking checkout. | Rename preserves intended tracking; duplicate/invalid names fail clearly; remote checkout creates the correct local tracking branch; dirty-worktree conflicts are blocked or handled explicitly without overwriting work. |

## Integration implementation tickets

| ID | Priority / size | Change | Acceptance checks |
| --- | --- | --- | --- |
| CLONE-1 | P1 / M | Make anonymous/default/explicit account choices unambiguous. Clear selected repository URL when switching accounts; ignore stale requests. Current fallback/selection paths: `src-tauri/src/git.rs:1816,1842-1849`; `frontend/app.js:944-948,3044-3046,3062-3081`. | Explicit anonymous clone remains unbound; an explicit account stays selected; switching accounts cannot clone the previously selected account's URL; late responses cannot overwrite current choices. |
| CLONE-2 | P1 / M | Paginate the repository browser and make search coverage explicit. Depends on CLONE-1. | A user can discover and clone repository 101; account changes cancel or invalidate old pages; pagination/rate-limit failures preserve useful results. |
| AUTH-1 | P1 / M | Serialize device polling, respect `slow_down`, and avoid importing the active `gh` account repeatedly as different users. Evidence: `frontend/app.js:2992-3016`; `src-tauri/src/github.rs:423-467`. | Pending, slow-down, expiry, cancellation and transient failures behave correctly; importing two accounts produces two verified identities or reports partial failure without mislabeling either. |
| CREATE-1 | P1 / M | Permit signed-out local-only creation with explicit local Git identity. Preserve signed-in shortcuts and provide initialization-failure recovery. | Signed-out local creation does not contact GitHub; missing identity has an actionable prompt; failed initialization does not silently strand an unusable folder or delete existing content. Evidence: `src-tauri/src/git.rs:1728-1753`. |
| CREATE-2 | P2 / M | Add personal/organization owner selection and permission-aware publishing. Depends on AUTH-1. | Eligible organizations can be selected; chosen owner/name/visibility are honored; denied creation and push failure have distinct retry paths without duplicate remote creation. |
| GH-1 | P1 / M | Add repository-on-GitHub and new-PR browser handoffs with an explicit compare/base choice. Model host/owner/repository for HTTPS and SSH remotes. Depends on SYNC-1 for explicit publish destinations. | An existing or newly published branch opens the correct host/repository/compare URL; branch names are encoded; unpublished branches prompt to publish; non-GitHub remotes show a useful unsupported state. |
| GH-2 | P2 / L | Add PR listing, checkout, and check summaries, then check reruns where authorized. Depends on AUTH-1 and GH-1. | Open PRs are paginated; checkout handles fork branches without losing local changes; pending/success/failure/permission states render; review/comments remain browser handoffs. |
| GH-3 | P2 / L | Add a guided fork-and-contribute flow, not an automatic remote rewrite. Depends on AUTH-1 and GH-1. | Lack of write access offers a fork; user confirms remote setup and target; repeated attempts reuse the existing fork; original remotes and local changes remain recoverable. |
| APP-1 | P2 / M | Add repository settings for remote inspection/editing and Git identity. Depends on SYNC-1's shared destination model; editing remotes is not a prerequisite for publishing to an already configured remote. | Add/edit/remove a remote with confirmation where tracking is affected; unrelated Git configuration stays untouched; fetch/push use the selected remote. |
| APP-2 | P2 / M | Complete keyboard navigation, named dialogs, focus return, useful macOS menus/shortcuts, and external-launch errors. | Add/clone/switch/commit workflows work without a mouse; VoiceOver identifies controls and dialogs; missing editor/terminal apps report failure rather than success. Evidence: `src-tauri/src/external.rs:3-45`. |
| REPO-1 | P2 / M | Add submodule clone options and LFS/tool detection with actionable onboarding. Depends on CLONE-1. | Optional recursive clone works on a fixture; missing LFS is explained; submodule changes open the correct nested repository; failures never appear as completed initialization. |
| APP-3 | P3 / L | Establish signed/notarized macOS release validation before adding a staged update channel. | Install and launch the distributed artifact on a clean machine; verify signatures/notarization; update failure leaves the installed version usable. Do not assume build scripts prove this already works. |

## Execution and parallel-agent boundaries

Start with correctness rather than adding a second Publish button.

1. **Safety gate:** SAFE-1 and SAFE-2, with regression fixtures and explicit failure
   recovery. These source-observed risks have higher priority than visual parity.
2. **Reliable daily workflows:** SAFE-3, SYNC-1/SYNC-2, BRANCH-1, account
   selection/sign-in, complete clone browsing, unusual filenames, and safer
   stashes/conflicts. Preserve the existing publishing paths while expanding
   remote support.
3. **Collaboration baseline:** GitHub/browser handoffs first; then PR checkout and
   checks, organization ownership, and forks. Keep browser-based review rather
   than building a full GitHub review client.
4. **Power-user and release polish:** partial commits, searchable history, image
   diffs, accessibility/native controls, LFS/submodules, and distribution.

Use up to four implementation agents, each owning **one bounded ticket** at a
time: Git safety/changes, branch/sync, account/repository integration, and
collaboration/UI. These are proposed implementation assignments; the four agents
used for this assessment performed audits, not feature implementation.

Most workflows share `frontend/app.js`, `src-tauri/src/git.rs`, and the invoke
registry. Do not let independent agents concurrently edit these in the same
working tree. Use isolated branches/worktrees when available and integrate one
ticket at a time; otherwise serialize shared-file edits. Assign one integrator
for the command registry and UI state changes. Never overwrite another agent's
changes to resolve an integration conflict.

For each ticket, require the smallest focused frontend/Rust fixture tests and a
manual Tauri smoke check for its actual UI flow. After integration, run the
existing frontend suite and Rust suite once dependencies are available. An
isolated test should exercise the failure that motivated the ticket, not merely
assert that a new button or command exists.

### Deliberately not required for initial parity

- Full in-app PR reviews/comments/merging or an issue dashboard: Desktop itself
  uses browser handoffs for important parts of these workflows.
- Every Git CLI capability, general-purpose worktree management, or an arbitrary
  number of advanced image modes.
- Replacing existing PAT/device/CLI login, multi-account support, theme/zoom,
  integrated conflict editing, amend/undo/revert, or publish flows that already
  exist. Improve their edge cases instead.

## Official GitHub Desktop baseline

These are documentation-based comparisons, not a requirement to implement every
Git CLI command. Browser/editor handoffs count when Desktop itself uses them.
Image and submodule source references are pinned examples, not proof of complete
release-wide parity.

- [D1] [Publishing an existing repository](https://docs.github.com/en/desktop/adding-and-cloning-repositories/adding-an-existing-project-to-github-using-github-desktop)
- [D2] [Managing branches](https://docs.github.com/en/desktop/making-changes-in-a-branch/managing-branches-in-github-desktop)
- [D3] [Keyboard shortcuts](https://docs.github.com/en/desktop/overview/github-desktop-keyboard-shortcuts)
- [D4] [Sync, merge, and rebase](https://docs.github.com/en/desktop/working-with-your-remote-repository-on-github-or-github-enterprise/syncing-your-branch-in-github-desktop)
- [D5] [Committing and reviewing changes](https://docs.github.com/en/desktop/making-changes-in-a-branch/committing-and-reviewing-changes-to-your-project-in-github-desktop)
- [D6] [Commit-management options](https://docs.github.com/en/desktop/managing-commits/options-for-managing-commits-in-github-desktop)
- [D7] [Creating an issue or pull request](https://docs.github.com/en/desktop/working-with-your-remote-repository-on-github-or-github-enterprise/creating-an-issue-or-pull-request-from-github-desktop)
- [D8] [Viewing and checking out pull requests](https://docs.github.com/en/desktop/working-with-your-remote-repository-on-github-or-github-enterprise/viewing-a-pull-request-in-github-desktop)
- [D9] [Cloning and forks](https://docs.github.com/en/desktop/adding-and-cloning-repositories/cloning-and-forking-repositories-from-github-desktop)
- [D10] [Git LFS support](https://docs.github.com/en/desktop/configuring-and-customizing-github-desktop/about-git-large-file-storage-and-github-desktop)
- [D11] [Image modes, pinned Desktop source](https://github.com/desktop/desktop/blob/c8f8c5f2feec88db4ed21510d221a4b9fc8cb9f1/app/src/models/diff/image-diff.ts#L1-L14)
- [D12] [Submodule presentation, pinned Desktop source](https://github.com/desktop/desktop/blob/c8f8c5f2feec88db4ed21510d221a4b9fc8cb9f1/app/src/ui/diff/submodule-diff.tsx#L98-L132)
