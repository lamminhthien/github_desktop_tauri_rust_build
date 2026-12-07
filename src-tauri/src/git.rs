use crate::store::{get_token, load_state, now_iso, save_state, GitHubAccount, SavedRepo};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitErrorPayload {
    pub message: String,
    pub has_conflicts: bool,
    pub operation: Option<String>,
}

impl GitErrorPayload {
    pub fn plain(msg: impl Into<String>) -> String {
        serde_json::to_string(&Self {
            message: msg.into(),
            has_conflicts: false,
            operation: None,
        })
        .unwrap_or_else(|_| "{\"message\":\"Git error\"}".to_string())
    }

    pub fn conflict(msg: impl Into<String>, op: &str) -> String {
        serde_json::to_string(&Self {
            message: msg.into(),
            has_conflicts: true,
            operation: Some(op.to_string()),
        })
        .unwrap_or_else(|_| "{\"message\":\"Conflict detected\",\"hasConflicts\":true}".to_string())
    }
}

struct AskPassGuard {
    script_path: PathBuf,
    username: String,
    token: String,
}

impl AskPassGuard {
    fn new(username: String, token: String) -> Result<Self, String> {
        let script_path = std::env::temp_dir().join(format!("git-studio-askpass-{}.sh", Uuid::new_v4()));
        let script = "#!/bin/sh\ncase \"$1\" in\n  *Username*|*username*) printf '%s\\n' \"$GIT_STUDIO_USERNAME\" ;;\n  *Password*|*password*) printf '%s\\n' \"$GIT_STUDIO_TOKEN\" ;;\n  *) printf '\\n' ;;\nesac\n";
        fs::write(&script_path, script)
            .map_err(|e| format!("Failed to create temporary credential helper: {e}"))?;
        let perms = fs::Permissions::from_mode(0o700);
        fs::set_permissions(&script_path, perms)
            .map_err(|e| format!("Failed to set permissions on credential helper: {e}"))?;
        Ok(Self {
            script_path,
            username,
            token,
        })
    }
}

impl Drop for AskPassGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.script_path);
    }
}

#[derive(Default)]
pub struct GitRunOptions {
    pub skip_husky: bool,
    pub git_editor_true: bool,
    pub account_id: Option<String>,
}

fn resolve_account_auth(account_id: Option<&str>) -> Result<Option<(GitHubAccount, String)>, String> {
    let Some(id) = account_id.filter(|s| !s.trim().is_empty()) else {
        return Ok(None);
    };
    let state = load_state()?;
    let Some(account) = state.accounts.into_iter().find(|a| a.id == id) else {
        return Ok(None);
    };
    let token = get_token(&account.id)?;
    Ok(Some((account, token)))
}

pub fn run_git(
    args: &[&str],
    cwd: &Path,
    opts: &GitRunOptions,
) -> Result<(String, String), String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd);

    // Ensure macOS Homebrew paths are available even when launched from Finder/Dock
    let current_path = std::env::var("PATH").unwrap_or_default();
    let enhanced_path = format!("/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:{current_path}");
    cmd.env("PATH", enhanced_path);

    if opts.skip_husky {
        cmd.env("HUSKY", "0");
    }
    if opts.git_editor_true {
        cmd.env("GIT_EDITOR", "true");
    }

    let _guard = if let Some((account, token)) = resolve_account_auth(opts.account_id.as_deref())? {
        let guard = AskPassGuard::new(account.login, token)?;
        cmd.arg("-c").arg("credential.helper=");
        cmd.env("GIT_ASKPASS", &guard.script_path);
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        cmd.env("GIT_STUDIO_USERNAME", &guard.username);
        cmd.env("GIT_STUDIO_TOKEN", &guard.token);
        Some(guard)
    } else {
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        None
    };

    cmd.args(args);

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to execute git: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();

    if !output.status.success() {
        let msg = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else if !stdout.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            format!("git {} failed", args.first().copied().unwrap_or(""))
        };
        return Err(msg);
    }

    Ok((stdout, stderr))
}

fn resolve_safe_path(repo_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel_path);
    if p.is_absolute() {
        return Err("File path must be relative to repository root.".to_string());
    }
    for comp in p.components() {
        if matches!(comp, Component::ParentDir) {
            return Err("Path traversal is not allowed.".to_string());
        }
    }
    Ok(repo_root.join(p))
}

pub fn resolve_repo_root(dir_path: &str) -> Result<String, String> {
    let target = Path::new(dir_path);
    if !target.exists() || !target.is_dir() {
        return Err(format!("Directory not found: {dir_path}"));
    }
    let (stdout, _) = run_git(&["rev-parse", "--show-toplevel"], target, &GitRunOptions::default())
        .map_err(|_| "Selected folder is not inside a Git repository.".to_string())?;
    Ok(stdout.trim().to_string())
}

fn get_git_dir(repo_root: &Path) -> Result<PathBuf, String> {
    let (stdout, _) = run_git(&["rev-parse", "--git-dir"], repo_root, &GitRunOptions::default())?;
    let raw = stdout.trim();
    let p = Path::new(raw);
    if p.is_absolute() {
        Ok(p.to_path_buf())
    } else {
        Ok(repo_root.join(p))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRemoteInfo {
    pub name: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCredentialsStatus {
    pub user_name: String,
    pub user_email: String,
    pub credential_helper: String,
    pub remotes: Vec<GitRemoteInfo>,
    pub bound_account: Option<GitHubAccount>,
}

pub fn get_credentials_status(
    repo_root: &Path,
    account_id: Option<&str>,
) -> Result<GitCredentialsStatus, String> {
    let get_cfg = |key: &str| -> String {
        run_git(&["config", "--get", key], repo_root, &GitRunOptions::default())
            .map(|(s, _)| s.trim().to_string())
            .unwrap_or_default()
    };

    let user_name = get_cfg("user.name");
    let user_email = get_cfg("user.email");
    let credential_helper = get_cfg("credential.helper");

    let mut remotes = Vec::new();
    let mut seen = HashSet::new();
    if let Ok((out, _)) = run_git(&["remote", "-v"], repo_root, &GitRunOptions::default()) {
        for line in out.lines() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 3 && parts[2] == "(push)" {
                let key = format!("{}:{}", parts[0], parts[1]);
                if seen.insert(key) {
                    remotes.push(GitRemoteInfo {
                        name: parts[0].to_string(),
                        url: parts[1].to_string(),
                    });
                }
            }
        }
    }

    let bound_account = if let Some(id) = account_id {
        load_state()
            .ok()
            .and_then(|s| s.accounts.into_iter().find(|a| a.id == id))
    } else {
        None
    };

    Ok(GitCredentialsStatus {
        user_name,
        user_email,
        credential_helper,
        remotes,
        bound_account,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusFile {
    pub path: String,
    pub orig_path: Option<String>,
    pub status: String,
    pub untracked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct InProgressOps {
    pub rebase: bool,
    pub cherry_pick: bool,
    pub merge: bool,
    pub revert: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub repo_root: String,
    pub oid: String,
    pub branch: String,
    pub upstream: String,
    pub ahead: u32,
    pub behind: u32,
    pub staged: Vec<StatusFile>,
    pub unstaged: Vec<StatusFile>,
    pub conflicts: Vec<StatusFile>,
    pub in_progress: InProgressOps,
}

pub fn get_status(repo_root: &Path) -> Result<GitStatus, String> {
    let (stdout, _) = run_git(
        &["status", "--porcelain=v2", "--branch", "-uall"],
        repo_root,
        &GitRunOptions::default(),
    )?;

    let mut oid = String::new();
    let mut branch = String::new();
    let mut upstream = String::new();
    let mut ahead: u32 = 0;
    let mut behind: u32 = 0;
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut conflicts = Vec::new();

    for line in stdout.lines() {
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("# branch.oid ") {
            oid = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.head ") {
            branch = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.upstream ") {
            upstream = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            let parts: Vec<&str> = rest.split_whitespace().collect();
            if parts.len() >= 2 {
                ahead = parts[0].trim_start_matches('+').parse().unwrap_or(0);
                behind = parts[1].trim_start_matches('-').parse().unwrap_or(0);
            }
        } else if line.starts_with("1 ") {
            let parts: Vec<&str> = line.splitn(9, ' ').collect();
            if parts.len() >= 9 {
                let xy = parts[1].as_bytes();
                let file_path = parts[8].to_string();
                if xy.len() >= 2 {
                    if xy[0] != b'.' {
                        staged.push(StatusFile {
                            path: file_path.clone(),
                            orig_path: None,
                            status: (xy[0] as char).to_string(),
                            untracked: false,
                        });
                    }
                    if xy[1] != b'.' {
                        unstaged.push(StatusFile {
                            path: file_path,
                            orig_path: None,
                            status: (xy[1] as char).to_string(),
                            untracked: false,
                        });
                    }
                }
            }
        } else if line.starts_with("2 ") {
            let mut tab_split = line.splitn(2, '\t');
            let left = tab_split.next().unwrap_or("");
            let orig_path = tab_split.next().map(|s| s.to_string());
            let parts: Vec<&str> = left.splitn(10, ' ').collect();
            if parts.len() >= 10 {
                let xy = parts[1].as_bytes();
                let file_path = parts[9].to_string();
                if xy.len() >= 2 {
                    if xy[0] != b'.' {
                        staged.push(StatusFile {
                            path: file_path.clone(),
                            orig_path: orig_path.clone(),
                            status: (xy[0] as char).to_string(),
                            untracked: false,
                        });
                    }
                    if xy[1] != b'.' {
                        unstaged.push(StatusFile {
                            path: file_path,
                            orig_path,
                            status: (xy[1] as char).to_string(),
                            untracked: false,
                        });
                    }
                }
            }
        } else if line.starts_with("u ") {
            let parts: Vec<&str> = line.splitn(11, ' ').collect();
            if parts.len() >= 11 {
                conflicts.push(StatusFile {
                    path: parts[10].to_string(),
                    orig_path: None,
                    status: parts[1].to_string(),
                    untracked: false,
                });
            }
        } else if let Some(file_path) = line.strip_prefix("? ") {
            unstaged.push(StatusFile {
                path: file_path.to_string(),
                orig_path: None,
                status: "??".to_string(),
                untracked: true,
            });
        }
    }

    let in_progress = if let Ok(git_dir) = get_git_dir(repo_root) {
        InProgressOps {
            rebase: git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists(),
            cherry_pick: git_dir.join("CHERRY_PICK_HEAD").exists(),
            merge: git_dir.join("MERGE_HEAD").exists(),
            revert: git_dir.join("REVERT_HEAD").exists(),
        }
    } else {
        InProgressOps::default()
    };

    Ok(GitStatus {
        repo_root: repo_root.to_string_lossy().to_string(),
        oid,
        branch,
        upstream,
        ahead,
        behind,
        staged,
        unstaged,
        conflicts,
        in_progress,
    })
}

pub fn get_diff(
    repo_root: &Path,
    file_path: &str,
    staged: bool,
    untracked: bool,
) -> Result<String, String> {
    if file_path.is_empty() {
        return Err("Missing file path.".to_string());
    }
    let resolved = resolve_safe_path(repo_root, file_path)?;
    if untracked {
        let meta = fs::metadata(&resolved).map_err(|e| format!("Cannot read file: {e}"))?;
        if meta.len() > 256 * 1024 {
            return Ok(format!(
                "--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1 @@\n+[File too large to preview ({} bytes)]",
                meta.len()
            ));
        }
        let raw = fs::read_to_string(&resolved).unwrap_or_default();
        let normalized = raw.replace("\r\n", "\n");
        let lines: Vec<&str> = normalized.split('\n').collect();
        let body: String = lines
            .iter()
            .map(|l| format!("+{l}"))
            .collect::<Vec<_>>()
            .join("\n");
        return Ok(format!(
            "--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,{} @@\n{body}",
            lines.len()
        ));
    }

    let args: Vec<&str> = if staged {
        vec!["diff", "--cached", "--", file_path]
    } else {
        vec!["diff", "--", file_path]
    };
    let (stdout, _) = run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(stdout)
}

pub fn stage_files(repo_root: &Path, files: &[String], stage: bool, all: bool) -> Result<(), String> {
    if all || files.is_empty() {
        if stage {
            run_git(&["add", "-A"], repo_root, &GitRunOptions::default())?;
        } else {
            run_git(&["reset", "HEAD"], repo_root, &GitRunOptions::default())?;
        }
        return Ok(());
    }

    let mut args: Vec<&str> = if stage {
        vec!["add", "--"]
    } else {
        vec!["reset", "HEAD", "--"]
    };
    for f in files {
        args.push(f.as_str());
    }
    run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(())
}

pub fn discard_changes(repo_root: &Path, file_path: &str, untracked: bool) -> Result<(), String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    if untracked {
        fs::remove_file(&resolved).map_err(|e| format!("Failed to delete untracked file: {e}"))?;
    } else {
        run_git(&["checkout", "--", file_path], repo_root, &GitRunOptions::default())?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub current: bool,
    pub upstream: String,
    pub sha: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchesResult {
    pub current: String,
    pub default_branch: String,
    pub local: Vec<BranchInfo>,
    pub remote: Vec<BranchInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteBranchResult {
    pub deleted_branch: String,
    pub current_branch: String,
}

fn local_branch_exists(repo_root: &Path, branch: &str) -> bool {
    let ref_name = format!("refs/heads/{branch}");
    run_git(
        &["show-ref", "--verify", "--quiet", &ref_name],
        repo_root,
        &GitRunOptions::default(),
    )
    .is_ok()
}

fn resolve_default_branch(repo_root: &Path, exclude_branch: &str) -> Result<String, String> {
    if let Ok((sym, _)) = run_git(
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
        repo_root,
        &GitRunOptions::default(),
    ) {
        let candidate = sym.trim().strip_prefix("refs/remotes/origin/").unwrap_or("").trim();
        if !candidate.is_empty()
            && candidate != exclude_branch
            && local_branch_exists(repo_root, candidate)
        {
            return Ok(candidate.to_string());
        }
    }

    if let Ok((cfg, _)) = run_git(
        &["config", "--get", "init.defaultBranch"],
        repo_root,
        &GitRunOptions::default(),
    ) {
        let candidate = cfg.trim();
        if !candidate.is_empty()
            && candidate != exclude_branch
            && local_branch_exists(repo_root, candidate)
        {
            return Ok(candidate.to_string());
        }
    }

    for candidate in ["main", "master", "develop", "trunk"] {
        if candidate != exclude_branch && local_branch_exists(repo_root, candidate) {
            return Ok(candidate.to_string());
        }
    }

    if let Ok((out, _)) = run_git(
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        repo_root,
        &GitRunOptions::default(),
    ) {
        for line in out.lines() {
            let candidate = line.trim();
            if !candidate.is_empty() && candidate != exclude_branch {
                return Ok(candidate.to_string());
            }
        }
    }

    Err("No other local branch available to switch to.".to_string())
}

pub fn get_branches(repo_root: &Path) -> Result<BranchesResult, String> {
    let format_arg = "--format=%(refname:short)\x1f%(HEAD)\x1f%(upstream:short)\x1f%(objectname:short)\x1f%(subject)";
    let (local_out, _) = run_git(&["branch", format_arg], repo_root, &GitRunOptions::default())?;
    let (remote_out, _) = run_git(&["branch", "-r", format_arg], repo_root, &GitRunOptions::default())?;

    let parse = |out: &str| -> Vec<BranchInfo> {
        out.lines()
            .filter(|l| !l.trim().is_empty())
            .map(|line| {
                let parts: Vec<&str> = line.split('\x1f').collect();
                BranchInfo {
                    name: parts.first().copied().unwrap_or("").to_string(),
                    current: parts.get(1).copied().unwrap_or("") == "*",
                    upstream: parts.get(2).copied().unwrap_or("").to_string(),
                    sha: parts.get(3).copied().unwrap_or("").to_string(),
                    subject: parts.get(4).copied().unwrap_or("").to_string(),
                }
            })
            .collect()
    };

    let local = parse(&local_out);
    let remote = parse(&remote_out)
        .into_iter()
        .filter(|b| !b.name.ends_with("/HEAD"))
        .collect();
    let current = local
        .iter()
        .find(|b| b.current)
        .map(|b| b.name.clone())
        .unwrap_or_default();
    let default_branch = resolve_default_branch(repo_root, "").unwrap_or_default();

    Ok(BranchesResult {
        current,
        default_branch,
        local,
        remote,
    })
}

pub fn create_branch(
    repo_root: &Path,
    name: &str,
    start_point: &str,
    checkout: bool,
) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty()
        || clean.contains("..")
        || clean.chars().any(|c| c.is_whitespace() || "~^:?*[\\".contains(c))
    {
        return Err("Invalid branch name.".to_string());
    }
    let mut args = if checkout {
        vec!["checkout", "-b", clean]
    } else {
        vec!["branch", clean]
    };
    let sp = start_point.trim();
    if !sp.is_empty() {
        args.push(sp);
    }
    run_git(&args, repo_root, &GitRunOptions::default())?;
    Ok(clean.to_string())
}

pub fn switch_branch(repo_root: &Path, name: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("Missing branch name.".to_string());
    }
    run_git(&["checkout", clean], repo_root, &GitRunOptions::default())?;
    Ok(clean.to_string())
}

pub fn delete_branch(
    repo_root: &Path,
    name: &str,
    force: bool,
) -> Result<DeleteBranchResult, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("Missing branch name.".to_string());
    }
    if !local_branch_exists(repo_root, clean) {
        return Err(format!("Branch \"{clean}\" does not exist locally."));
    }

    let current = run_git(
        &["symbolic-ref", "--quiet", "--short", "HEAD"],
        repo_root,
        &GitRunOptions::default(),
    )
    .map(|(out, _)| out.trim().to_string())
    .unwrap_or_default();

    let mut switched_to: Option<String> = None;
    if current == clean {
        let fallback = resolve_default_branch(repo_root, clean)?;
        run_git(&["checkout", &fallback], repo_root, &GitRunOptions::default())?;
        switched_to = Some(fallback);
    }

    let delete_flag = if force { "-D" } else { "-d" };
    if let Err(err) = run_git(
        &["branch", delete_flag, clean],
        repo_root,
        &GitRunOptions::default(),
    ) {
        if switched_to.is_some() {
            let _ = run_git(&["checkout", clean], repo_root, &GitRunOptions::default());
        }
        return Err(err);
    }

    let current_branch = switched_to.unwrap_or(current);
    Ok(DeleteBranchResult {
        deleted_branch: clean.to_string(),
        current_branch,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub email: String,
    pub relative_date: String,
    pub subject: String,
    pub refs: String,
    pub unpushed: bool,
}

fn get_unpushed_shas(repo_root: &Path, branch: &str, limit: u32) -> HashSet<String> {
    let clean_branch = branch.trim();
    let rev_limit = (limit.clamp(1, 200) * 2).to_string();

    let (target_ref, upstream_spec) = if clean_branch.is_empty() {
        ("HEAD".to_string(), "@{u}".to_string())
    } else {
        let local_ref = format!("refs/heads/{clean_branch}");
        let is_local = run_git(
            &["show-ref", "--verify", "--quiet", &local_ref],
            repo_root,
            &GitRunOptions::default(),
        )
        .is_ok();
        if !is_local {
            return HashSet::new();
        }
        (clean_branch.to_string(), format!("{clean_branch}@{{u}}"))
    };

    let upstream = run_git(
        &["rev-parse", "--symbolic-full-name", &upstream_spec],
        repo_root,
        &GitRunOptions::default(),
    )
    .ok()
    .map(|(out, _)| out.trim().to_string())
    .filter(|s| !s.is_empty());

    let output = if let Some(up) = upstream {
        let range = format!("{up}..{target_ref}");
        run_git(
            &["rev-list", "-n", &rev_limit, &range],
            repo_root,
            &GitRunOptions::default(),
        )
    } else {
        run_git(
            &["rev-list", "-n", &rev_limit, &target_ref, "--not", "--remotes"],
            repo_root,
            &GitRunOptions::default(),
        )
    };

    match output {
        Ok((stdout, _)) => stdout
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .map(|l| l.to_string())
            .collect(),
        Err(_) => HashSet::new(),
    }
}

pub fn get_commits(repo_root: &Path, branch: &str, limit: u32) -> Result<Vec<CommitInfo>, String> {
    let safe_limit = limit.clamp(1, 200).to_string();
    let mut args = vec!["log"];
    let clean_branch = branch.trim();
    if !clean_branch.is_empty() {
        args.push(clean_branch);
    }
    args.push("-n");
    args.push(&safe_limit);
    args.push("--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ar%x1f%s%x1f%D%x1e");
    args.push("--");

    match run_git(&args, repo_root, &GitRunOptions::default()) {
        Ok((stdout, _)) => {
            let unpushed_shas = if stdout.trim().is_empty() {
                HashSet::new()
            } else {
                get_unpushed_shas(repo_root, clean_branch, limit)
            };

            let commits = stdout
                .split('\x1e')
                .map(|r| r.trim())
                .filter(|r| !r.is_empty())
                .map(|rec| {
                    let parts: Vec<&str> = rec.split('\x1f').collect();
                    let sha = parts.first().copied().unwrap_or("").to_string();
                    let unpushed = unpushed_shas.contains(&sha);
                    CommitInfo {
                        sha,
                        short_sha: parts.get(1).copied().unwrap_or("").to_string(),
                        author: parts.get(2).copied().unwrap_or("").to_string(),
                        email: parts.get(3).copied().unwrap_or("").to_string(),
                        relative_date: parts.get(4).copied().unwrap_or("").to_string(),
                        subject: parts.get(5).copied().unwrap_or("").to_string(),
                        refs: parts.get(6).copied().unwrap_or("").to_string(),
                        unpushed,
                    }
                })
                .collect();
            Ok(commits)
        }
        Err(err) => {
            let lower = err.to_lowercase();
            if lower.contains("does not have any commits yet") {
                Ok(vec![])
            } else {
                Err(err)
            }
        }
    }
}

pub fn get_commit_diff(repo_root: &Path, sha: &str) -> Result<String, String> {
    let clean = sha.trim();
    if clean.len() < 4 || clean.len() > 40 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid commit SHA.".to_string());
    }
    let (stdout, _) = run_git(&["show", "--stat", "--patch", clean], repo_root, &GitRunOptions::default())?;
    Ok(stdout)
}

pub fn commit_changes(
    repo_root: &Path,
    message: &str,
    description: &str,
    skip_husky: bool,
    stage_all: bool,
) -> Result<String, String> {
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Commit message is required.".to_string());
    }
    if stage_all {
        run_git(&["add", "-A"], repo_root, &GitRunOptions::default())?;
    }
    let mut args = vec!["commit", "-m", clean_msg];
    let clean_desc = description.trim();
    if !clean_desc.is_empty() {
        args.push("-m");
        args.push(clean_desc);
    }
    if skip_husky {
        args.push("--no-verify");
    }
    let (stdout, _) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky,
            ..Default::default()
        },
    )?;
    Ok(stdout.trim().to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResult {
    pub published: bool,
    pub branch: String,
    pub output: String,
}

pub fn push_or_publish(
    repo_root: &Path,
    publish: bool,
    skip_husky: bool,
    force_with_lease: bool,
    force: bool,
    account_id: Option<String>,
) -> Result<PushResult, String> {
    let status = get_status(repo_root)?;
    if status.branch.is_empty() || status.branch == "(detached)" {
        return Err("Cannot push from a detached HEAD. Please switch to a branch first.".to_string());
    }
    let should_publish = publish || status.upstream.is_empty();
    let mut args = vec!["push"];
    if should_publish {
        args.push("-u");
        args.push("origin");
        args.push(&status.branch);
    }
    if force {
        args.push("--force");
    } else if force_with_lease {
        args.push("--force-with-lease");
    }
    if skip_husky {
        args.push("--no-verify");
    }

    let (stdout, stderr) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky,
            account_id,
            ..Default::default()
        },
    )?;
    let combined = [stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");

    Ok(PushResult {
        published: should_publish,
        branch: status.branch,
        output: combined,
    })
}

pub fn fetch_or_pull(
    repo_root: &Path,
    action: &str,
    account_id: Option<String>,
) -> Result<String, String> {
    let opts = GitRunOptions {
        account_id,
        ..Default::default()
    };
    let (stdout, stderr) = if action == "pull" {
        run_git(&["pull"], repo_root, &opts)?
    } else {
        run_git(&["fetch", "--all", "--prune"], repo_root, &opts)?
    };
    Ok([stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StashInfo {
    pub r#ref: String,
    pub message: String,
    pub relative_date: String,
}

pub fn list_stashes(repo_root: &Path) -> Result<Vec<StashInfo>, String> {
    let (stdout, _) = run_git(
        &["stash", "list", "--format=%gd%x1f%gs%x1f%ar%x1e"],
        repo_root,
        &GitRunOptions::default(),
    )?;
    let stashes = stdout
        .split('\x1e')
        .map(|r| r.trim())
        .filter(|r| !r.is_empty())
        .map(|rec| {
            let parts: Vec<&str> = rec.split('\x1f').collect();
            StashInfo {
                r#ref: parts.first().copied().unwrap_or("").to_string(),
                message: parts.get(1).copied().unwrap_or("").to_string(),
                relative_date: parts.get(2).copied().unwrap_or("").to_string(),
            }
        })
        .collect();
    Ok(stashes)
}

fn validate_stash_ref(stash_ref: &str) -> Result<(), String> {
    if let Some(inner) = stash_ref
        .strip_prefix("stash@{")
        .and_then(|s| s.strip_suffix('}'))
    {
        if !inner.is_empty() && inner.chars().all(|c| c.is_ascii_digit()) {
            return Ok(());
        }
    }
    Err("Invalid stash reference.".to_string())
}

pub fn get_stash_diff(repo_root: &Path, stash_ref: &str) -> Result<String, String> {
    validate_stash_ref(stash_ref)?;
    let (stdout, _) = run_git(&["stash", "show", "-p", stash_ref], repo_root, &GitRunOptions::default())?;
    Ok(stdout)
}

pub fn stash_action(
    repo_root: &Path,
    action: &str,
    stash_ref: &str,
    message: &str,
    include_untracked: bool,
    include_all: bool,
) -> Result<String, String> {
    if action == "push" {
        let mut args = vec!["stash", "push"];
        if include_all {
            args.push("-a");
        } else if include_untracked {
            args.push("-u");
        }
        let clean_msg = message.trim();
        if !clean_msg.is_empty() {
            args.push("-m");
            args.push(clean_msg);
        }
        let (stdout, _) = run_git(&args, repo_root, &GitRunOptions::default())?;
        return Ok(stdout.trim().to_string());
    }
    validate_stash_ref(stash_ref)?;
    if !matches!(action, "apply" | "pop" | "drop") {
        return Err("Unsupported stash action.".to_string());
    }
    let (stdout, _) = run_git(&["stash", action, stash_ref], repo_root, &GitRunOptions::default())?;
    Ok(stdout.trim().to_string())
}

fn wrap_conflict_err(err: String, repo_root: &Path, operation: &str) -> String {
    if let Ok(status) = get_status(repo_root) {
        let has_conflicts = !status.conflicts.is_empty()
            || status.in_progress.cherry_pick
            || status.in_progress.rebase
            || status.in_progress.merge
            || status.in_progress.revert;
        if has_conflicts {
            return GitErrorPayload::conflict(err, operation);
        }
    }
    GitErrorPayload::plain(err)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CherryPickResult {
    pub count: usize,
    pub target_branch: String,
    pub output: String,
}

pub fn cherry_pick(
    repo_root: &Path,
    shas: &[String],
    target_branch: &str,
    action: &str,
) -> Result<CherryPickResult, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };

    if action == "continue" {
        let (stdout, _) = run_git(&["cherry-pick", "--continue"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "cherry-pick"))?;
        return Ok(CherryPickResult {
            count: 0,
            target_branch: String::new(),
            output: stdout.trim().to_string(),
        });
    }
    if action == "skip" {
        let (stdout, _) = run_git(&["cherry-pick", "--skip"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "cherry-pick"))?;
        return Ok(CherryPickResult {
            count: 0,
            target_branch: String::new(),
            output: stdout.trim().to_string(),
        });
    }
    if action == "abort" {
        let (stdout, _) = run_git(&["cherry-pick", "--abort"], repo_root, &GitRunOptions::default())
            .map_err(GitErrorPayload::plain)?;
        return Ok(CherryPickResult {
            count: 0,
            target_branch: String::new(),
            output: stdout.trim().to_string(),
        });
    }

    let clean_shas: Vec<String> = shas
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if clean_shas.is_empty()
        || clean_shas
            .iter()
            .any(|s| s.len() < 4 || s.len() > 40 || !s.chars().all(|c| c.is_ascii_hexdigit()))
    {
        return Err(GitErrorPayload::plain("Invalid commit SHA for cherry-pick."));
    }

    let clean_target = target_branch.trim();
    if !clean_target.is_empty() {
        let status = get_status(repo_root).map_err(GitErrorPayload::plain)?;
        if status.branch != clean_target {
            run_git(&["checkout", clean_target], repo_root, &GitRunOptions::default())
                .map_err(GitErrorPayload::plain)?;
        }
    }

    let mut args = vec!["cherry-pick"];
    for s in &clean_shas {
        args.push(s.as_str());
    }
    let (stdout, _) = run_git(&args, repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "cherry-pick"))?;

    Ok(CherryPickResult {
        count: clean_shas.len(),
        target_branch: clean_target.to_string(),
        output: stdout.trim().to_string(),
    })
}

fn count_conflict_markers(text: &str) -> usize {
    text.lines()
        .filter(|line| line.starts_with("<<<<<<<"))
        .count()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFileInfo {
    pub path: String,
    pub status: String,
    pub marker_count: usize,
    pub binary: bool,
    pub missing: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictsResult {
    pub operation: Option<String>,
    pub branch: String,
    pub in_progress: InProgressOps,
    pub conflicts: Vec<ConflictFileInfo>,
}

pub fn get_conflict_files(repo_root: &Path) -> Result<ConflictsResult, String> {
    let status = get_status(repo_root)?;
    let operation = if status.in_progress.cherry_pick {
        Some("cherry-pick".to_string())
    } else if status.in_progress.rebase {
        Some("rebase".to_string())
    } else if status.in_progress.revert {
        Some("revert".to_string())
    } else if status.in_progress.merge {
        Some("merge".to_string())
    } else {
        None
    };

    let mut files = Vec::new();
    for item in &status.conflicts {
        let mut marker_count = 0;
        let mut binary = false;
        let mut missing = false;
        if let Ok(resolved) = resolve_safe_path(repo_root, &item.path) {
            match fs::metadata(&resolved) {
                Ok(meta) => {
                    if meta.len() <= 512 * 1024 {
                        if let Ok(bytes) = fs::read(&resolved) {
                            if bytes.contains(&0) {
                                binary = true;
                            } else {
                                let text = String::from_utf8_lossy(&bytes);
                                marker_count = count_conflict_markers(&text);
                            }
                        }
                    }
                }
                Err(_) => missing = true,
            }
        }
        files.push(ConflictFileInfo {
            path: item.path.clone(),
            status: item.status.clone(),
            marker_count,
            binary,
            missing,
        });
    }

    Ok(ConflictsResult {
        operation,
        branch: status.branch,
        in_progress: status.in_progress,
        conflicts: files,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFileContent {
    pub file_path: String,
    pub content: String,
    pub marker_count: usize,
}

pub fn get_conflict_file_content(repo_root: &Path, file_path: &str) -> Result<ConflictFileContent, String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    let meta = fs::metadata(&resolved).map_err(|e| format!("Failed to inspect file: {e}"))?;
    if meta.len() > 1024 * 1024 {
        return Err("Conflicted file is too large to edit inline (> 1 MB). Please open it in VS Code.".to_string());
    }
    let bytes = fs::read(&resolved).map_err(|e| format!("Failed to read file: {e}"))?;
    if bytes.contains(&0) {
        return Err("Binary file cannot be edited inline. Use Current/Incoming or open in VS Code.".to_string());
    }
    let content = String::from_utf8_lossy(&bytes).to_string();
    let marker_count = count_conflict_markers(&content);
    Ok(ConflictFileContent {
        file_path: file_path.to_string(),
        content,
        marker_count,
    })
}

pub fn resolve_conflict_file(
    repo_root: &Path,
    file_path: &str,
    strategy: &str,
    content: &str,
) -> Result<(), String> {
    let resolved = resolve_safe_path(repo_root, file_path)?;
    match strategy {
        "ours" => {
            run_git(&["checkout", "--ours", "--", file_path], repo_root, &GitRunOptions::default())?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "theirs" => {
            run_git(&["checkout", "--theirs", "--", file_path], repo_root, &GitRunOptions::default())?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "mark-resolved" => {
            run_git(&["add", "-A", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        "content" => {
            fs::write(&resolved, content).map_err(|e| format!("Failed to write file: {e}"))?;
            run_git(&["add", "--", file_path], repo_root, &GitRunOptions::default())?;
        }
        _ => return Err("Unsupported conflict resolution strategy.".to_string()),
    }
    Ok(())
}

pub fn squash_commits(
    repo_root: &Path,
    count: u32,
    message: &str,
    skip_husky: bool,
) -> Result<String, String> {
    if !(2..=100).contains(&count) {
        return Err("Squash count must be between 2 and 100.".to_string());
    }
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("New commit message is required for squash.".to_string());
    }
    let (porcelain, _) = run_git(&["status", "--porcelain"], repo_root, &GitRunOptions::default())?;
    if !porcelain.trim().is_empty() {
        return Err("Working tree has uncommitted changes. Please commit or stash them before squashing.".to_string());
    }
    let target = format!("HEAD~{count}");
    run_git(&["reset", "--soft", &target], repo_root, &GitRunOptions::default())?;
    let mut args = vec!["commit", "-m", clean_msg];
    if skip_husky {
        args.push("--no-verify");
    }
    let (stdout, _) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky,
            ..Default::default()
        },
    )?;
    Ok(stdout.trim().to_string())
}

pub fn rebase_branch(
    repo_root: &Path,
    target_branch: &str,
    action: &str,
) -> Result<String, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };
    if action == "continue" {
        let (stdout, _) = run_git(&["rebase", "--continue"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "rebase"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "skip" {
        let (stdout, _) = run_git(&["rebase", "--skip"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "rebase"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "abort" {
        let (stdout, _) = run_git(&["rebase", "--abort"], repo_root, &GitRunOptions::default())
            .map_err(GitErrorPayload::plain)?;
        return Ok(stdout.trim().to_string());
    }
    let clean_target = target_branch.trim();
    if clean_target.is_empty() {
        return Err(GitErrorPayload::plain("Target branch is required for rebase."));
    }
    let (stdout, _) = run_git(&["rebase", clean_target], repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "rebase"))?;
    Ok(stdout.trim().to_string())
}

fn validate_sha(sha: &str) -> Result<String, String> {
    let clean = sha.trim();
    if clean.len() < 4 || clean.len() > 40 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid commit SHA.".to_string());
    }
    Ok(clean.to_string())
}

pub fn create_tag(
    repo_root: &Path,
    sha: &str,
    name: &str,
    message: &str,
) -> Result<String, String> {
    let clean_sha = validate_sha(sha)?;
    let clean_name = name.trim();
    if clean_name.is_empty()
        || clean_name.contains("..")
        || clean_name
            .chars()
            .any(|c| c.is_whitespace() || "~^:?*[\\".contains(c))
    {
        return Err("Invalid tag name.".to_string());
    }
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        run_git(
            &["tag", clean_name, &clean_sha],
            repo_root,
            &GitRunOptions::default(),
        )?;
    } else {
        run_git(
            &["tag", "-a", clean_name, "-m", clean_msg, &clean_sha],
            repo_root,
            &GitRunOptions::default(),
        )?;
    }
    Ok(clean_name.to_string())
}

pub fn revert_commits(
    repo_root: &Path,
    shas: &[String],
    action: &str,
) -> Result<String, String> {
    let opts = GitRunOptions {
        git_editor_true: true,
        ..Default::default()
    };

    if action == "continue" {
        let (stdout, _) = run_git(&["revert", "--continue"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "revert"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "skip" {
        let (stdout, _) = run_git(&["revert", "--skip"], repo_root, &opts)
            .map_err(|e| wrap_conflict_err(e, repo_root, "revert"))?;
        return Ok(stdout.trim().to_string());
    }
    if action == "abort" {
        let (stdout, _) = run_git(&["revert", "--abort"], repo_root, &GitRunOptions::default())
            .map_err(GitErrorPayload::plain)?;
        return Ok(stdout.trim().to_string());
    }

    let mut clean_shas = Vec::with_capacity(shas.len());
    for s in shas {
        clean_shas.push(validate_sha(s).map_err(GitErrorPayload::plain)?);
    }
    if clean_shas.is_empty() {
        return Err(GitErrorPayload::plain("No commits specified to revert."));
    }

    let mut args = vec!["revert", "--no-edit"];
    for s in &clean_shas {
        args.push(s.as_str());
    }
    let (stdout, _) = run_git(&args, repo_root, &opts)
        .map_err(|e| wrap_conflict_err(e, repo_root, "revert"))?;
    Ok(stdout.trim().to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitMessageInfo {
    pub subject: String,
    pub body: String,
}

pub fn get_commit_message(repo_root: &Path, sha: &str) -> Result<CommitMessageInfo, String> {
    let clean_sha = validate_sha(sha)?;
    let (stdout, _) = run_git(
        &["log", "-1", "--format=%s%x1f%b", &clean_sha],
        repo_root,
        &GitRunOptions::default(),
    )?;
    let mut parts = stdout.splitn(2, '\x1f');
    let subject = parts.next().unwrap_or("").trim().to_string();
    let body = parts.next().unwrap_or("").trim().to_string();
    Ok(CommitMessageInfo { subject, body })
}

pub fn amend_commit(
    repo_root: &Path,
    message: &str,
    description: &str,
    skip_husky: bool,
) -> Result<String, String> {
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Commit message is required.".to_string());
    }
    let mut args = vec!["commit", "--amend", "-m", clean_msg];
    let clean_desc = description.trim();
    if !clean_desc.is_empty() {
        args.push("-m");
        args.push(clean_desc);
    }
    if skip_husky {
        args.push("--no-verify");
    }
    let (stdout, _) = run_git(
        &args,
        repo_root,
        &GitRunOptions {
            skip_husky,
            ..Default::default()
        },
    )?;
    Ok(stdout.trim().to_string())
}

pub fn undo_commit(repo_root: &Path) -> Result<CommitMessageInfo, String> {
    let (head_sha, _) = run_git(&["rev-parse", "HEAD"], repo_root, &GitRunOptions::default())
        .map_err(|_| "No commit to undo.".to_string())?;
    let msg = get_commit_message(repo_root, head_sha.trim())?;

    let has_parent = run_git(
        &["rev-parse", "--verify", "HEAD~1"],
        repo_root,
        &GitRunOptions::default(),
    )
    .is_ok();

    if has_parent {
        run_git(&["reset", "--soft", "HEAD~1"], repo_root, &GitRunOptions::default())?;
    } else {
        run_git(&["update-ref", "-d", "HEAD"], repo_root, &GitRunOptions::default())?;
    }

    Ok(msg)
}

pub fn reset_to_commit(repo_root: &Path, sha: &str, mode: &str) -> Result<String, String> {
    let clean_sha = validate_sha(sha)?;
    let flag = match mode.trim() {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        _ => return Err("Invalid reset mode. Expected soft, mixed, or hard.".to_string()),
    };
    let (stdout, _) = run_git(
        &["reset", flag, &clean_sha],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok(stdout.trim().to_string())
}

pub fn checkout_commit(repo_root: &Path, sha: &str) -> Result<String, String> {
    let clean_sha = validate_sha(sha)?;
    let (stdout, stderr) = run_git(
        &["checkout", &clean_sha],
        repo_root,
        &GitRunOptions::default(),
    )?;
    Ok([stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

struct TempFileGuard {
    path: PathBuf,
}

impl TempFileGuard {
    fn new(prefix: &str, content: &str, executable: bool) -> Result<Self, String> {
        let path = std::env::temp_dir().join(format!("{prefix}-{}", Uuid::new_v4()));
        fs::write(&path, content).map_err(|e| format!("Failed to create temporary file: {e}"))?;
        if executable {
            let perms = fs::Permissions::from_mode(0o700);
            fs::set_permissions(&path, perms)
                .map_err(|e| format!("Failed to set permissions on temporary script: {e}"))?;
        }
        Ok(Self { path })
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

/// Squash 2 or more contiguous commits on the current branch.
/// `shas` must be ordered oldest -> newest.
pub fn squash_selected_commits(
    repo_root: &Path,
    shas: &[String],
    message: &str,
    description: &str,
    skip_husky: bool,
) -> Result<String, String> {
    if shas.len() < 2 {
        return Err(GitErrorPayload::plain(
            "Select at least 2 commits to squash.",
        ));
    }
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err(GitErrorPayload::plain(
            "Commit message is required for squash.",
        ));
    }

    let mut clean_shas = Vec::with_capacity(shas.len());
    for s in shas {
        clean_shas.push(validate_sha(s).map_err(GitErrorPayload::plain)?);
    }

    let (porcelain, _) = run_git(&["status", "--porcelain"], repo_root, &GitRunOptions::default())
        .map_err(GitErrorPayload::plain)?;
    if !porcelain.trim().is_empty() {
        return Err(GitErrorPayload::plain(
            "Working tree has uncommitted changes. Please commit or stash them before squashing.",
        ));
    }

    let (head_out, _) = run_git(&["rev-parse", "HEAD"], repo_root, &GitRunOptions::default())
        .map_err(GitErrorPayload::plain)?;
    let head_sha = head_out.trim().to_string();

    let oldest = &clean_shas[0];
    let newest = &clean_shas[clean_shas.len() - 1];

    // Check if oldest has a parent
    let oldest_parent = run_git(
        &["rev-parse", "--verify", &format!("{oldest}^")],
        repo_root,
        &GitRunOptions::default(),
    )
    .ok()
    .map(|(s, _)| s.trim().to_string());

    // Fast path: newest selected commit is HEAD and selected commits are contiguous
    if newest == &head_sha {
        let rev_range = if let Some(ref parent) = oldest_parent {
            format!("{parent}..HEAD")
        } else {
            "HEAD".to_string()
        };
        let (rev_out, _) = run_git(
            &["rev-list", "--reverse", &rev_range],
            repo_root,
            &GitRunOptions::default(),
        )
        .map_err(GitErrorPayload::plain)?;
        let actual: Vec<&str> = rev_out.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
        let expected: Vec<&str> = clean_shas.iter().map(|s| s.as_str()).collect();

        if actual == expected {
            if let Some(ref parent) = oldest_parent {
                run_git(&["reset", "--soft", parent], repo_root, &GitRunOptions::default())
                    .map_err(GitErrorPayload::plain)?;
            } else {
                run_git(&["update-ref", "-d", "HEAD"], repo_root, &GitRunOptions::default())
                    .map_err(GitErrorPayload::plain)?;
            }
            let mut args = vec!["commit", "-m", clean_msg];
            let clean_desc = description.trim();
            if !clean_desc.is_empty() {
                args.push("-m");
                args.push(clean_desc);
            }
            if skip_husky {
                args.push("--no-verify");
            }
            let (stdout, _) = run_git(
                &args,
                repo_root,
                &GitRunOptions {
                    skip_husky,
                    ..Default::default()
                },
            )
            .map_err(GitErrorPayload::plain)?;
            return Ok(stdout.trim().to_string());
        }
    }

    // General path: contiguous commits below HEAD on current branch via non-interactive rebase
    let full_message = if description.trim().is_empty() {
        format!("{clean_msg}\n")
    } else {
        format!("{clean_msg}\n\n{}\n", description.trim())
    };
    let msg_guard = TempFileGuard::new("git-studio-squash-msg", &full_message, false)
        .map_err(GitErrorPayload::plain)?;

    let editor_script = "#!/bin/sh\ncp \"$GIT_STUDIO_SQUASH_MSG_FILE\" \"$1\"\n";
    let editor_guard = TempFileGuard::new("git-studio-squash-editor.sh", editor_script, true)
        .map_err(GitErrorPayload::plain)?;

    let mut seq_cases = String::new();
    for sha in &clean_shas[1..] {
        seq_cases.push_str(&format!(
            "      case \"{sha}\" in \"$sha\"*) is_fixup=1 ;; esac\n"
        ));
    }

    let seq_script = format!(
        "#!/bin/sh\n\
FILE=\"$1\"\n\
TMP=\"$FILE.tmp\"\n\
: > \"$TMP\"\n\
while IFS= read -r line; do\n\
  case \"$line\" in\n\
    \"pick \"*)\n\
      rest=\"${{line#pick }}\"\n\
      sha=\"${{rest%% *}}\"\n\
      is_oldest=0\n\
      case \"{oldest}\" in \"$sha\"*) is_oldest=1 ;; esac\n\
      if [ \"$is_oldest\" = \"1\" ]; then\n\
        printf 'reword %s\\n' \"$rest\" >> \"$TMP\"\n\
      else\n\
        is_fixup=0\n\
{seq_cases}\
        if [ \"$is_fixup\" = \"1\" ]; then\n\
          printf 'fixup %s\\n' \"$rest\" >> \"$TMP\"\n\
        else\n\
          printf '%s\\n' \"$line\" >> \"$TMP\"\n\
        fi\n\
      fi\n\
      ;;\n\
    *)\n\
      printf '%s\\n' \"$line\" >> \"$TMP\"\n\
      ;;\n\
  esac\n\
done < \"$FILE\"\n\
mv \"$TMP\" \"$FILE\"\n"
    );
    let seq_guard = TempFileGuard::new("git-studio-squash-seq.sh", &seq_script, true)
        .map_err(GitErrorPayload::plain)?;

    let mut cmd = Command::new("git");
    cmd.current_dir(repo_root);
    let current_path = std::env::var("PATH").unwrap_or_default();
    cmd.env(
        "PATH",
        format!("/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:{current_path}"),
    );
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("GIT_SEQUENCE_EDITOR", &seq_guard.path);
    cmd.env("GIT_EDITOR", &editor_guard.path);
    cmd.env("GIT_STUDIO_SQUASH_MSG_FILE", &msg_guard.path);
    if skip_husky {
        cmd.env("HUSKY", "0");
    }

    cmd.args(["rebase", "-i"]);
    if let Some(ref parent) = oldest_parent {
        cmd.arg(parent);
    } else {
        cmd.arg("--root");
    }

    let output = cmd
        .output()
        .map_err(|e| GitErrorPayload::plain(format!("Failed to execute git rebase: {e}")))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();

    if !output.status.success() {
        let msg = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else if !stdout.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            "git rebase failed while squashing commits".to_string()
        };
        return Err(wrap_conflict_err(msg, repo_root, "rebase"));
    }

    Ok(stdout.trim().to_string())
}

pub fn set_repo_identity(repo_root: &Path, name: &str, email: &str) -> Result<(), String> {
    if !name.trim().is_empty() {
        run_git(&["config", "user.name", name.trim()], repo_root, &GitRunOptions::default())?;
    }
    if !email.trim().is_empty() {
        run_git(&["config", "user.email", email.trim()], repo_root, &GitRunOptions::default())?;
    }
    Ok(())
}

pub fn ensure_no_origin(repo_root: &Path) -> Result<(), String> {
    let (remotes, _) = run_git(&["remote"], repo_root, &GitRunOptions::default())?;
    if remotes.lines().any(|name| name.trim() == "origin") {
        return Err("This repository already has an origin remote. Use Push instead.".to_string());
    }
    Ok(())
}

fn initialize_repository(
    parent: &Path,
    name: &str,
    user: &str,
    email: &str,
) -> Result<PathBuf, String> {
    crate::github::validate_repository_name(name)?;
    let target = parent.join(name);
    fs::create_dir(&target).map_err(|e| format!("Cannot create {}: {e}", target.display()))?;
    run_git(&["init", "-b", "main"], &target, &GitRunOptions::default())?;
    set_repo_identity(&target, user, email)?;
    run_git(
        &["commit", "--allow-empty", "-m", "Initial commit"],
        &target,
        &GitRunOptions::default(),
    )?;
    Ok(target)
}

pub fn create_local_repository(
    parent_dir: &str,
    name: &str,
    account_id: &str,
) -> Result<SavedRepo, String> {
    let state = load_state()?;
    let account = state
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .ok_or("Select a signed-in GitHub account.")?;
    let target = initialize_repository(Path::new(parent_dir), name, &account.name, &account.email)?;
    add_or_update_saved_repo(&target.to_string_lossy(), Some(account_id.to_string()))
}

/// Clone a repository with optional GitHub account authentication, add it to the store,
/// and optionally bind the account & local git identity.
pub fn clone_repository(
    url: &str,
    parent_dir: &str,
    folder_name: &str,
    account_id: Option<String>,
    configure_identity: bool,
) -> Result<SavedRepo, String> {
    let clean_url = url.trim();
    if clean_url.is_empty() {
        return Err("Repository URL is required.".to_string());
    }
    let parent = Path::new(parent_dir.trim());
    if !parent.exists() || !parent.is_dir() {
        return Err(format!("Destination directory does not exist: {parent_dir}"));
    }

    let derived_name = if !folder_name.trim().is_empty() {
        folder_name.trim().to_string()
    } else {
        clean_url
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or("repository")
            .trim_end_matches(".git")
            .to_string()
    };

    let target_dir = parent.join(&derived_name);
    if target_dir.exists() {
        return Err(format!(
            "Target folder already exists: {}",
            target_dir.to_string_lossy()
        ));
    }

    let target_str = target_dir.to_string_lossy().to_string();
    run_git(
        &["clone", clean_url, &target_str],
        parent,
        &GitRunOptions {
            account_id: account_id.clone(),
            ..Default::default()
        },
    )?;

    let repo_root = resolve_repo_root(&target_str)?;

    if configure_identity {
        if let Some(ref acct_id) = account_id {
            if let Ok(state) = load_state() {
                if let Some(acct) = state.accounts.iter().find(|a| &a.id == acct_id) {
                    let _ = set_repo_identity(Path::new(&repo_root), &acct.name, &acct.email);
                }
            }
        }
    }

    add_or_update_saved_repo(&repo_root, account_id)
}

pub fn add_or_update_saved_repo(
    dir_path: &str,
    account_id: Option<String>,
) -> Result<SavedRepo, String> {
    let repo_root = resolve_repo_root(dir_path)?;
    let repo_name = Path::new(&repo_root)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| repo_root.clone());

    let mut state = load_state()?;

    if let Some(existing) = state.repositories.iter_mut().find(|r| r.path == repo_root) {
        existing.last_opened_at = now_iso();
        if account_id.is_some() {
            existing.account_id = account_id;
        }
        let cloned = existing.clone();
        state.active_repo_id = Some(cloned.id.clone());
        save_state(&state)?;
        return Ok(cloned);
    }

    // Auto-match account if none explicitly provided
    let resolved_account = account_id.or_else(|| state.default_account_id.clone());

    let saved = SavedRepo {
        id: Uuid::new_v4().to_string(),
        name: repo_name,
        path: repo_root,
        account_id: resolved_account,
        last_opened_at: now_iso(),
    };
    state.active_repo_id = Some(saved.id.clone());
    state.repositories.insert(0, saved.clone());
    save_state(&state)?;
    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn new_repository_has_initial_commit_and_preserves_existing_folders() {
        let parent = std::env::temp_dir().join(format!("git_studio_create_{}", Uuid::new_v4()));
        fs::create_dir(&parent).unwrap();
        let repo = initialize_repository(&parent, "new-repo", "Test", "test@example.com").unwrap();
        let status = get_status(&repo).unwrap();
        assert_eq!(status.branch, "main");
        assert_ne!(status.oid, "(initial)");
        assert!(status.staged.is_empty() && status.unstaged.is_empty());
        fs::write(repo.join("keep.txt"), "keep").unwrap();
        assert!(initialize_repository(&parent, "new-repo", "Other", "other@example.com").is_err());
        assert_eq!(fs::read_to_string(repo.join("keep.txt")).unwrap(), "keep");
        for invalid in ["", "..", "../escape", "/absolute", "two words"] {
            assert!(initialize_repository(&parent, invalid, "Test", "test@example.com").is_err());
        }
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn publishing_requires_no_origin_and_push_sets_upstream() {
        let repo = init_temp_repo("main");
        let remote = repo.join("remote.git");
        run_git(
            &["init", "--bare", remote.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        run_git(
            &["remote", "add", "upstream", remote.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        ensure_no_origin(&repo).unwrap();
        run_git(
            &["remote", "add", "origin", remote.to_str().unwrap()],
            &repo,
            &GitRunOptions::default(),
        )
        .unwrap();
        assert!(ensure_no_origin(&repo).is_err());
        push_or_publish(&repo, true, false, false, false, None).unwrap();
        assert_eq!(get_status(&repo).unwrap().upstream, "origin/main");
        fs::remove_dir_all(repo).unwrap();
    }

    fn init_temp_repo(default_branch: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("git_studio_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        run_git(&["init", "-b", default_branch], &dir, &GitRunOptions::default()).unwrap();
        run_git(&["config", "user.name", "Test"], &dir, &GitRunOptions::default()).unwrap();
        run_git(&["config", "user.email", "test@example.com"], &dir, &GitRunOptions::default()).unwrap();
        fs::write(dir.join("README.md"), "hello\n").unwrap();
        run_git(&["add", "README.md"], &dir, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", "initial"], &dir, &GitRunOptions::default()).unwrap();
        dir
    }

    #[test]
    fn delete_current_branch_switches_to_master() {
        let repo = init_temp_repo("master");
        create_branch(&repo, "feature/test", "", true).unwrap();

        let res = delete_branch(&repo, "feature/test", false).unwrap();
        assert_eq!(res.deleted_branch, "feature/test");
        assert_eq!(res.current_branch, "master");

        let branches = get_branches(&repo).unwrap();
        assert_eq!(branches.current, "master");
        assert!(!branches.local.iter().any(|b| b.name == "feature/test"));

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn delete_unmerged_branch_restores_on_failure_and_succeeds_with_force() {
        let repo = init_temp_repo("main");
        create_branch(&repo, "feature/unmerged", "", true).unwrap();
        fs::write(repo.join("work.txt"), "wip\n").unwrap();
        run_git(&["add", "work.txt"], &repo, &GitRunOptions::default()).unwrap();
        run_git(&["commit", "-m", "wip"], &repo, &GitRunOptions::default()).unwrap();

        let err = delete_branch(&repo, "feature/unmerged", false).unwrap_err();
        assert!(err.contains("not fully merged") || err.contains("git branch -D"));
        assert_eq!(get_branches(&repo).unwrap().current, "feature/unmerged");

        let res = delete_branch(&repo, "feature/unmerged", true).unwrap();
        assert_eq!(res.deleted_branch, "feature/unmerged");
        assert_eq!(res.current_branch, "main");
        assert_eq!(get_branches(&repo).unwrap().current, "main");

        let _ = fs::remove_dir_all(&repo);
    }
}
