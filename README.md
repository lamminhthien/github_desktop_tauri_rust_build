# Git Studio for macOS (Rust + Tauri v2)

Dedicated macOS desktop Git client cloned from Git Studio, with standalone repository management, authenticated cloning, and multi-account GitHub login.

## Features

- **Standalone Repository Manager**: Add existing local Git repositories via native macOS folder picker, filter saved repositories, and switch between them without File Explorer.
- **Multi-Account GitHub Support**:
  - Sign in to multiple GitHub (or GitHub Enterprise) accounts via **Personal Access Token (PAT)**, **Browser OAuth Device Flow**, or one-click **Import from `gh` CLI**.
  - Tokens are stored securely in **macOS Keychain** (`com.gitstudio.mac.github`).
  - Bind a specific GitHub account per repository — `clone`, `fetch`, `pull`, and `push` inject an ephemeral `GIT_ASKPASS` helper for that account without modifying global Git config.
  - One-click **Sync Git Identity** to set local `user.name` and `user.email` to match the bound account.
- **Authenticated Clone**: Browse & search repositories from any signed-in GitHub account (including private repos) or paste a Git URL, pick a local folder, and clone directly.
- **Publish Repository**: Repositories without an `origin` show **Publish Repository**. Choose a signed-in account, name, description, and visibility (private by default). Publishing creates the GitHub repository, adds `origin`, and pushes the current branch; uncommitted changes stay local. An empty repository can be published before its first commit. If pushing fails, use **Push** to retry.
- **Create New Repository**: Choose a parent folder and account to create a new repository on `main` with an empty initial commit and the account's Git identity. Publish immediately with **Create & Publish Repository**, or uncheck publishing to keep it local. Your GitHub token must have permission to create repositories.
- **Full Git Studio Feature Parity**:
  - Changes tab: Stage/unstage files or all, discard changes, unified diff viewer, commit with optional description & Skip Husky (`--no-verify`, `HUSKY=0`), Push / Publish Branch, Fetch, Pull.
  - Branches: Switch branches, create branch from any base, Rebase (start / continue / skip / abort).
  - History tab: Branch commit log, commit diff viewer, Squash last N commits, multi-commit selection (Shift+Click / Cmd+Click) with GitHub Desktop-style Cherry-pick target branch picker.
  - Stashes tab: Push (with `-u` untracked option), preview diff, apply, pop, drop.
  - Conflict Resolution Popup: Inline hunk resolver (Accept Current / Incoming / Both), raw editor, Use Ours/Theirs, Mark Resolved, and open in VS Code.
  - Native macOS integrations: Open in VS Code, Ghostty, Terminal, or Finder.

## Run & Build

```bash
# Run directly with Cargo (no Node build needed!)
cd dedicated-mac-app/git-studio-mac/src-tauri
cargo run

# Or package bundles with Tauri CLI
cd dedicated-mac-app/git-studio-mac
npm install
npm run build
```

### Platform & Architecture Build Commands

Make sure the required Rust target is installed first via `rustup target add <target>` (Tauri bundles are best built on their native host OS or a CI matrix):

```bash
# macOS
npm run build:macos:x86        # x86_64-apple-darwin
npm run build:macos:arm64      # aarch64-apple-darwin
npm run build:macos:universal  # universal-apple-darwin
npm run build:macos            # x86 + arm64

# Linux
npm run build:linux:x86        # x86_64-unknown-linux-gnu
npm run build:linux:arm64      # aarch64-unknown-linux-gnu
npm run build:linux            # x86 + arm64

# Windows
npm run build:windows:x86      # x86_64-pc-windows-msvc
npm run build:windows:arm64    # aarch64-pc-windows-msvc
npm run build:windows          # x86 + arm64
```
