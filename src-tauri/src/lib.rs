mod external;
mod git;
mod github;
mod pulls;
mod store;

use git::{
    BranchInfo, BranchesResult, CherryPickResult, CommitInfo, CommitMessageInfo,
    ConflictFileContent, ConflictsResult, DeleteBranchResult, GitCredentialsStatus, GitStatus,
    PushResult, StashInfo,
};
use github::{DeviceFlowPollResult, DeviceFlowStart, RemoteRepo};
use serde::Serialize;
use std::path::Path;
use store::{load_state, now_iso, save_state, AppStateData, GitHubAccount, SavedRepo};
use tauri::Manager;

fn resolve_window_theme(theme: &str) -> Option<tauri::Theme> {
    match theme {
        "light" | "light-high-contrast" | "light-colorblind" => Some(tauri::Theme::Light),
        "dark" | "dark-dimmed" | "dark-high-contrast" | "dark-colorblind" => {
            Some(tauri::Theme::Dark)
        }
        _ => None, // "system" -> follow macOS appearance
    }
}

#[tauri::command]
fn set_theme(window: tauri::Window, theme: String) -> Result<AppStateData, String> {
    let valid = matches!(
        theme.as_str(),
        "system"
            | "dark"
            | "light"
            | "dark-dimmed"
            | "dark-high-contrast"
            | "light-high-contrast"
            | "dark-colorblind"
            | "light-colorblind"
    );
    let normalized = if valid {
        theme
    } else {
        "dark".to_string()
    };

    let _ = window.set_theme(resolve_window_theme(&normalized));

    let mut state = load_state()?;
    state.theme = Some(normalized);
    save_state(&state)?;
    Ok(state)
}

fn normalize_zoom(zoom: f64) -> f64 {
    if !zoom.is_finite() {
        1.0
    } else {
        (zoom.clamp(0.5, 2.5) * 100.0).round() / 100.0
    }
}

#[tauri::command]
fn set_zoom(webview: tauri::Webview, zoom: f64) -> Result<AppStateData, String> {
    let normalized = normalize_zoom(zoom);
    webview
        .set_zoom(normalized)
        .map_err(|e| format!("Failed to set zoom: {e}"))?;

    let mut state = load_state()?;
    state.zoom = Some(normalized);
    save_state(&state)?;
    Ok(state)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct StatusAndCreds {
    repo_root: String,
    status: GitStatus,
    credentials: GitCredentialsStatus,
}

#[tauri::command]
fn get_app_state() -> Result<AppStateData, String> {
    load_state()
}

#[tauri::command]
fn add_local_repository(path: String, account_id: Option<String>) -> Result<SavedRepo, String> {
    git::add_or_update_saved_repo(&path, account_id)
}

#[tauri::command]
fn remove_repository(repo_id: String) -> Result<AppStateData, String> {
    let mut state = load_state()?;
    state.repositories.retain(|r| r.id != repo_id);
    if state.active_repo_id.as_deref() == Some(&repo_id) {
        state.active_repo_id = state.repositories.first().map(|r| r.id.clone());
    }
    save_state(&state)?;
    Ok(state)
}

#[tauri::command]
fn set_active_repository(repo_id: String) -> Result<AppStateData, String> {
    let mut state = load_state()?;
    if let Some(repo) = state.repositories.iter_mut().find(|r| r.id == repo_id) {
        repo.last_opened_at = now_iso();
        state.active_repo_id = Some(repo_id);
        save_state(&state)?;
        Ok(state)
    } else {
        Err("Repository not found.".to_string())
    }
}

#[tauri::command]
fn bind_repo_account(
    repo_id: String,
    account_id: Option<String>,
    apply_identity: bool,
) -> Result<AppStateData, String> {
    let mut state = load_state()?;
    let repo_path = {
        let repo = state
            .repositories
            .iter_mut()
            .find(|r| r.id == repo_id)
            .ok_or_else(|| "Repository not found.".to_string())?;
        repo.account_id = account_id.clone();
        repo.path.clone()
    };

    if apply_identity {
        if let Some(ref aid) = account_id {
            if let Some(acct) = state.accounts.iter().find(|a| &a.id == aid) {
                git::set_repo_identity(Path::new(&repo_path), &acct.name, &acct.email)?;
            }
        }
    }

    save_state(&state)?;
    Ok(state)
}

#[tauri::command]
async fn clone_repository(
    url: String,
    parent_dir: String,
    folder_name: String,
    account_id: Option<String>,
    configure_identity: bool,
) -> Result<SavedRepo, String> {
    tokio::task::spawn_blocking(move || {
        git::clone_repository(&url, &parent_dir, &folder_name, account_id, configure_identity)
    })
    .await
    .map_err(|e| format!("Clone task failed: {e}"))?
}

// ---- GitHub Multi-Account Commands ----

#[tauri::command]
async fn create_repository(
    parent_dir: String,
    name: String,
    account_id: String,
) -> Result<SavedRepo, String> {
    tokio::task::spawn_blocking(move || {
        git::create_local_repository(&parent_dir, &name, &account_id)
    })
    .await
    .map_err(|e| format!("Create task failed: {e}"))?
}

#[tauri::command]
async fn publish_repository(
    repo_path: String,
    account_id: String,
    name: String,
    description: String,
    private: bool,
) -> Result<String, String> {
    let path = repo_path.clone();
    tokio::task::spawn_blocking(move || {
        let root = git::resolve_repo_root(&path)?;
        git::ensure_no_origin(Path::new(&root))?;
        let status = git::get_status(Path::new(&root))?;
        if status.branch.is_empty() || status.branch == "(detached)" {
            return Err("Switch to a branch before publishing.".to_string());
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Publish task failed: {e}"))??;

    let url = github::create_repository(&account_id, name.trim(), &description, private).await?;
    tokio::task::spawn_blocking(move || {
        let root = git::resolve_repo_root(&repo_path)?;
        let path = Path::new(&root);
        git::run_git(&["remote", "add", "origin", &url], path, &git::GitRunOptions::default())
            .map_err(|e| format!("GitHub repository created at {url}, but adding origin failed: {e}"))?;
        git::add_or_update_saved_repo(&root, Some(account_id.clone()))
            .map_err(|e| format!("Origin added at {url}, but saving the account failed: {e}"))?;
        if git::get_status(path)?.oid == "(initial)" {
            return Ok("Repository published. Commit your changes, then Push to upload them.".to_string());
        }
        git::push_or_publish(path, true, false, false, Some(account_id))
            .map_err(|e| format!("GitHub repository created and origin added at {url}, but push failed. Use Push to retry: {e}"))?;
        Ok("Repository published to GitHub.".to_string())
    }).await.map_err(|e| format!("Publish task failed: {e}"))?
}

#[tauri::command]
async fn github_login_pat(host: String, token: String) -> Result<GitHubAccount, String> {
    github::login_with_pat(host, token).await
}

#[tauri::command]
async fn github_start_device_flow(
    host: String,
    client_id: String,
) -> Result<DeviceFlowStart, String> {
    github::start_device_flow(host, client_id).await
}

#[tauri::command]
async fn github_poll_device_flow(
    host: String,
    client_id: String,
    device_code: String,
) -> Result<DeviceFlowPollResult, String> {
    github::poll_device_flow(host, client_id, device_code).await
}

#[tauri::command]
async fn github_import_gh_cli() -> Result<Vec<GitHubAccount>, String> {
    github::import_gh_cli_accounts().await
}

#[tauri::command]
fn github_remove_account(account_id: String) -> Result<AppStateData, String> {
    github::remove_account(&account_id)?;
    load_state()
}

#[tauri::command]
fn github_set_default_account(account_id: String) -> Result<AppStateData, String> {
    github::set_default_account(&account_id)?;
    load_state()
}

#[tauri::command]
async fn github_list_repos(account_id: String) -> Result<Vec<RemoteRepo>, String> {
    github::list_account_repos(&account_id).await
}

// ---- Pull Requests ----

#[tauri::command]
async fn pr_list(repo_path: String, account_id: Option<String>, state: String) -> Result<serde_json::Value, String> {
    pulls::list(repo_path, account_id, state).await
}

#[tauri::command]
async fn pr_detail(repo_path: String, account_id: Option<String>, number: u64) -> Result<serde_json::Value, String> {
    pulls::detail(repo_path, account_id, number).await
}

#[tauri::command]
async fn pr_comments(repo_path: String, account_id: Option<String>, number: u64) -> Result<serde_json::Value, String> {
    pulls::comments(repo_path, account_id, number).await
}

#[tauri::command]
async fn pr_checks(repo_path: String, account_id: Option<String>, sha: String) -> Result<serde_json::Value, String> {
    pulls::checks(repo_path, account_id, sha).await
}

#[tauri::command]
async fn pr_rerun_checks(repo_path: String, account_id: Option<String>, sha: String) -> Result<u32, String> {
    pulls::rerun_checks(repo_path, account_id, sha).await
}

#[tauri::command]
async fn pr_branch_status(repo_path: String, account_id: Option<String>, branch: String) -> Result<serde_json::Value, String> {
    pulls::branch_status(repo_path, account_id, branch).await
}

/// Native macOS notification (no extra plugin required).
#[tauri::command]
fn notify_user(title: String, body: String) -> Result<(), String> {
    let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
    let script = format!(
        "display notification \"{}\" with title \"{}\" sound name \"Glass\"",
        esc(&body),
        esc(&title)
    );
    std::process::Command::new("osascript")
        .args(["-e", &script])
        .spawn()
        .map_err(|e| format!("Failed to send notification: {e}"))?;
    Ok(())
}

#[tauri::command]
async fn pr_merge(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    method: String,
    title: Option<String>,
    message: Option<String>,
    sha: Option<String>,
) -> Result<serde_json::Value, String> {
    pulls::merge(repo_path, account_id, number, method, title, message, sha).await
}

#[tauri::command]
async fn pr_set_state(repo_path: String, account_id: Option<String>, number: u64, state: String) -> Result<(), String> {
    pulls::set_state(repo_path, account_id, number, state).await
}

#[tauri::command]
async fn pr_add_comment(repo_path: String, account_id: Option<String>, number: u64, body: String) -> Result<(), String> {
    pulls::add_comment(repo_path, account_id, number, body).await
}

// ---- Git Studio Operations ----

#[tauri::command]
async fn git_status_and_creds(
    repo_path: String,
    account_id: Option<String>,
) -> Result<StatusAndCreds, String> {
    tokio::task::spawn_blocking(move || {
        let root = git::resolve_repo_root(&repo_path)?;
        let root_path = Path::new(&root);
        let status = git::get_status(root_path)?;
        let credentials = git::get_credentials_status(root_path, account_id.as_deref())?;
        Ok(StatusAndCreds {
            repo_root: root,
            status,
            credentials,
        })
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_diff(
    repo_path: String,
    file_path: String,
    staged: bool,
    untracked: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::get_diff(Path::new(&repo_path), &file_path, staged, untracked)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_stage(
    repo_path: String,
    files: Vec<String>,
    stage: bool,
    all: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::stage_files(Path::new(&repo_path), &files, stage, all)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_discard(
    repo_path: String,
    file_path: String,
    untracked: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::discard_changes(Path::new(&repo_path), &file_path, untracked)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_branches(repo_path: String) -> Result<BranchesResult, String> {
    tokio::task::spawn_blocking(move || git::get_branches(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_create_branch(
    repo_path: String,
    name: String,
    start_point: String,
    checkout: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::create_branch(Path::new(&repo_path), &name, &start_point, checkout)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_switch_branch(repo_path: String, name: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::switch_branch(Path::new(&repo_path), &name))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_delete_branch(
    repo_path: String,
    name: String,
    force: bool,
) -> Result<DeleteBranchResult, String> {
    tokio::task::spawn_blocking(move || git::delete_branch(Path::new(&repo_path), &name, force))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_rename_branch(
    repo_path: String,
    old_name: String,
    new_name: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::rename_branch(Path::new(&repo_path), &old_name, &new_name))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_commits(
    repo_path: String,
    branch: String,
    limit: u32,
) -> Result<Vec<CommitInfo>, String> {
    tokio::task::spawn_blocking(move || git::get_commits(Path::new(&repo_path), &branch, limit))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_commit_diff(repo_path: String, sha: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_commit_diff(Path::new(&repo_path), &sha))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_commit(
    repo_path: String,
    message: String,
    description: String,
    skip_husky: bool,
    stage_all: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::commit_changes(
            Path::new(&repo_path),
            &message,
            &description,
            skip_husky,
            stage_all,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_push(
    repo_path: String,
    publish: bool,
    skip_husky: bool,
    force_with_lease: bool,
    account_id: Option<String>,
) -> Result<PushResult, String> {
    tokio::task::spawn_blocking(move || {
        git::push_or_publish(
            Path::new(&repo_path),
            publish,
            skip_husky,
            force_with_lease,
            account_id,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_fetch_or_pull(
    repo_path: String,
    action: String,
    account_id: Option<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::fetch_or_pull(Path::new(&repo_path), &action, account_id)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_stashes(repo_path: String) -> Result<Vec<StashInfo>, String> {
    tokio::task::spawn_blocking(move || git::list_stashes(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_stash_diff(repo_path: String, stash_ref: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::get_stash_diff(Path::new(&repo_path), &stash_ref))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_stash_action(
    repo_path: String,
    action: String,
    stash_ref: String,
    message: String,
    include_untracked: bool,
    include_all: Option<bool>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::stash_action(
            Path::new(&repo_path),
            &action,
            &stash_ref,
            &message,
            include_untracked,
            include_all.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_cherry_pick(
    repo_path: String,
    shas: Vec<String>,
    target_branch: String,
    action: String,
) -> Result<CherryPickResult, String> {
    tokio::task::spawn_blocking(move || {
        git::cherry_pick(Path::new(&repo_path), &shas, &target_branch, &action)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_conflicts(repo_path: String) -> Result<ConflictsResult, String> {
    tokio::task::spawn_blocking(move || git::get_conflict_files(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_conflict_file(
    repo_path: String,
    file_path: String,
) -> Result<ConflictFileContent, String> {
    tokio::task::spawn_blocking(move || {
        git::get_conflict_file_content(Path::new(&repo_path), &file_path)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_conflict_resolve(
    repo_path: String,
    file_path: String,
    strategy: String,
    content: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git::resolve_conflict_file(Path::new(&repo_path), &file_path, &strategy, &content)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_squash(
    repo_path: String,
    count: u32,
    message: String,
    skip_husky: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::squash_commits(Path::new(&repo_path), count, &message, skip_husky)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_rebase(
    repo_path: String,
    target_branch: String,
    action: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::rebase_branch(Path::new(&repo_path), &target_branch, &action)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_create_tag(
    repo_path: String,
    sha: String,
    name: String,
    message: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::create_tag(Path::new(&repo_path), &sha, &name, &message)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_revert(
    repo_path: String,
    shas: Vec<String>,
    action: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::revert_commits(Path::new(&repo_path), &shas, &action)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_commit_message(
    repo_path: String,
    sha: String,
) -> Result<CommitMessageInfo, String> {
    tokio::task::spawn_blocking(move || git::get_commit_message(Path::new(&repo_path), &sha))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_amend_commit(
    repo_path: String,
    message: String,
    description: String,
    skip_husky: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::amend_commit(Path::new(&repo_path), &message, &description, skip_husky)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_undo_commit(repo_path: String) -> Result<CommitMessageInfo, String> {
    tokio::task::spawn_blocking(move || git::undo_commit(Path::new(&repo_path)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_reset_to_commit(
    repo_path: String,
    sha: String,
    mode: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::reset_to_commit(Path::new(&repo_path), &sha, &mode)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_checkout_commit(repo_path: String, sha: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git::checkout_commit(Path::new(&repo_path), &sha))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn git_squash_selected(
    repo_path: String,
    shas: Vec<String>,
    message: String,
    description: String,
    skip_husky: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git::squash_selected_commits(
            Path::new(&repo_path),
            &shas,
            &message,
            &description,
            skip_husky,
        )
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

// ---- External macOS Integrations ----

#[tauri::command]
fn open_external(app: String, repo_path: String) -> Result<(), String> {
    match app.as_str() {
        "vscode" => external::open_in_vscode(&repo_path),
        "vsrustium" => external::open_in_vsrustium(&repo_path),
        "ghostty" => external::open_in_ghostty(&repo_path),
        "terminal" => external::open_in_terminal(&repo_path),
        "finder" => external::open_in_finder(&repo_path),
        "github" => external::open_in_github(&repo_path),
        _ => Err(format!("Unsupported external app: {app}")),
    }
}

#[tauri::command]
fn git_get_repo_settings(repo_path: String) -> Result<git::RepoSettings, String> {
    git::get_repo_settings(&repo_path)
}

#[tauri::command]
fn git_save_repo_settings(
    repo_path: String,
    remote_url: String,
    gitignore: String,
    git_user_name: String,
    git_user_email: String,
) -> Result<(), String> {
    git::save_repo_settings(&repo_path, &remote_url, &gitignore, &git_user_name, &git_user_email)
}

#[tauri::command]
fn get_default_clone_dir() -> String {
    dirs::home_dir()
        .map(|h| {
            let code_dir = h.join("Code");
            if code_dir.exists() {
                code_dir
            } else {
                h
            }
        })
        .unwrap_or_else(|| std::path::PathBuf::from("/"))
        .to_string_lossy()
        .to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = std::marker::PhantomData::<BranchInfo>;
    tauri::Builder::default()
        .setup(|app| {
            if let Ok(state) = load_state() {
                if let Some(win) = app.get_webview_window("main") {
                    if let Some(theme) = state.theme.as_deref() {
                        let _ = win.set_theme(resolve_window_theme(theme));
                    }
                    if let Some(zoom) = state.zoom {
                        let _ = win.set_zoom(normalize_zoom(zoom));
                    }
                }
            }
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_app_state,
            set_theme,
            set_zoom,
            add_local_repository,
            remove_repository,
            set_active_repository,
            bind_repo_account,
            clone_repository,
            create_repository,
            publish_repository,
            github_login_pat,
            github_start_device_flow,
            github_poll_device_flow,
            github_import_gh_cli,
            github_remove_account,
            github_set_default_account,
            github_list_repos,
            pr_list,
            pr_detail,
            pr_comments,
            pr_checks,
            pr_merge,
            pr_rerun_checks,
            pr_branch_status,
            notify_user,
            pr_set_state,
            pr_add_comment,
            git_status_and_creds,
            git_diff,
            git_stage,
            git_discard,
            git_branches,
            git_create_branch,
            git_switch_branch,
            git_delete_branch,
            git_rename_branch,
            git_commits,
            git_commit_diff,
            git_commit,
            git_push,
            git_fetch_or_pull,
            git_stashes,
            git_stash_diff,
            git_stash_action,
            git_cherry_pick,
            git_conflicts,
            git_conflict_file,
            git_conflict_resolve,
            git_squash,
            git_rebase,
            git_create_tag,
            git_revert,
            git_commit_message,
            git_amend_commit,
            git_undo_commit,
            git_reset_to_commit,
            git_checkout_commit,
            git_squash_selected,
            git_get_repo_settings,
            git_save_repo_settings,
            open_external,
            get_default_clone_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Git Studio");
}
