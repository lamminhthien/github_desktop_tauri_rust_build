use crate::store::{
    delete_token, get_token, load_state, now_iso, save_state, store_token, GitHubAccount,
};
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, AUTHORIZATION, USER_AGENT};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::process::Command;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowPollResult {
    pub status: String, // "pending" | "slow_down" | "expired" | "denied" | "authorized"
    pub message: Option<String>,
    pub account: Option<GitHubAccount>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRepo {
    pub id: u64,
    pub full_name: String,
    pub name: String,
    pub owner: String,
    pub private: bool,
    pub description: String,
    pub clone_url: String,
    pub ssh_url: String,
    pub default_branch: String,
    pub updated_at: String,
    pub language: String,
}

#[derive(Debug, Deserialize)]
struct GhUserResponse {
    login: String,
    name: Option<String>,
    email: Option<String>,
    avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhEmailEntry {
    email: String,
    primary: bool,
    verified: bool,
}

#[derive(Debug, Deserialize)]
struct GhRepoOwner {
    login: String,
}

#[derive(Debug, Deserialize)]
struct GhRepoEntry {
    id: u64,
    full_name: String,
    name: String,
    owner: GhRepoOwner,
    private: bool,
    description: Option<String>,
    clone_url: String,
    ssh_url: String,
    default_branch: Option<String>,
    updated_at: Option<String>,
    language: Option<String>,
}

#[derive(Debug, Deserialize)]
struct DeviceCodeResponse {
    device_code: Option<String>,
    user_code: Option<String>,
    verification_uri: Option<String>,
    expires_in: Option<u64>,
    interval: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

#[derive(Debug, Deserialize)]
struct DeviceTokenResponse {
    access_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

pub fn normalize_host(host: &str) -> String {
    let trimmed = host.trim().trim_end_matches('/');
    let stripped = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or(trimmed);
    if stripped.is_empty() {
        "github.com".to_string()
    } else {
        stripped.to_lowercase()
    }
}

pub(crate) fn api_base_url(host: &str) -> String {
    let h = normalize_host(host);
    if h == "github.com" {
        "https://api.github.com".to_string()
    } else {
        format!("https://{h}/api/v3")
    }
}

pub(crate) fn build_client(token: Option<&str>) -> Result<reqwest::Client, String> {
    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static("Git-Studio-Mac/0.1.0"));
    headers.insert(
        ACCEPT,
        HeaderValue::from_static("application/vnd.github+json"),
    );
    if let Some(tok) = token {
        let val = format!("Bearer {}", tok.trim());
        let header_val =
            HeaderValue::from_str(&val).map_err(|e| format!("Invalid token characters: {e}"))?;
        headers.insert(AUTHORIZATION, header_val);
    }
    reqwest::Client::builder()
        .default_headers(headers)
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))
}

async fn fetch_user_profile(
    host: &str,
    token: &str,
) -> Result<(String, String, String, String), String> {
    let client = build_client(Some(token))?;
    let base = api_base_url(host);

    let resp = client
        .get(format!("{base}/user"))
        .send()
        .await
        .map_err(|e| format!("GitHub API request failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("GitHub authentication failed ({status}): {body}"));
    }

    let user: GhUserResponse = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub user profile: {e}"))?;

    let mut email = user.email.unwrap_or_default();
    if email.is_empty() {
        if let Ok(email_resp) = client.get(format!("{base}/user/emails")).send().await {
            if email_resp.status().is_success() {
                if let Ok(entries) = email_resp.json::<Vec<GhEmailEntry>>().await {
                    if let Some(primary) = entries.iter().find(|e| e.primary && e.verified) {
                        email = primary.email.clone();
                    } else if let Some(first) = entries.first() {
                        email = first.email.clone();
                    }
                }
            }
        }
    }

    if email.is_empty() {
        email = format!("{}@users.noreply.{}", user.login, normalize_host(host));
    }

    let display_name = user
        .name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| user.login.clone());
    let avatar_url = user.avatar_url.unwrap_or_default();

    Ok((user.login, display_name, email, avatar_url))
}

fn upsert_account_in_store(
    host: String,
    login: String,
    name: String,
    email: String,
    avatar_url: String,
    auth_method: String,
    token: &str,
) -> Result<GitHubAccount, String> {
    let mut state = load_state()?;

    let existing_idx = state
        .accounts
        .iter()
        .position(|a| a.host.eq_ignore_ascii_case(&host) && a.login.eq_ignore_ascii_case(&login));

    let account = if let Some(idx) = existing_idx {
        let id = state.accounts[idx].id.clone();
        store_token(&id, token)?;
        state.accounts[idx].name = name;
        state.accounts[idx].email = email;
        state.accounts[idx].avatar_url = avatar_url;
        state.accounts[idx].auth_method = auth_method;
        state.accounts[idx].clone()
    } else {
        let id = Uuid::new_v4().to_string();
        store_token(&id, token)?;
        let acct = GitHubAccount {
            id: id.clone(),
            login,
            name,
            email,
            avatar_url,
            host,
            auth_method,
            created_at: now_iso(),
        };
        state.accounts.push(acct.clone());
        if state.default_account_id.is_none() {
            state.default_account_id = Some(id);
        }
        acct
    };

    save_state(&state)?;
    Ok(account)
}

pub async fn login_with_pat(host: String, token: String) -> Result<GitHubAccount, String> {
    let clean_token = token.trim().to_string();
    if clean_token.is_empty() {
        return Err("Personal Access Token is required.".to_string());
    }
    let clean_host = normalize_host(&host);
    let (login, name, email, avatar_url) = fetch_user_profile(&clean_host, &clean_token).await?;
    upsert_account_in_store(
        clean_host,
        login,
        name,
        email,
        avatar_url,
        "pat".to_string(),
        &clean_token,
    )
}

pub async fn start_device_flow(
    host: String,
    client_id: String,
) -> Result<DeviceFlowStart, String> {
    let clean_client = client_id.trim().to_string();
    if clean_client.is_empty() {
        return Err("GitHub OAuth App Client ID is required for browser device login.".to_string());
    }
    let clean_host = normalize_host(&host);
    let client = reqwest::Client::new();
    let resp = client
        .post(format!("https://{clean_host}/login/device/code"))
        .header(ACCEPT, "application/json")
        .header(USER_AGENT, "Git-Studio-Mac/0.1.0")
        .form(&[
            ("client_id", clean_client.as_str()),
            ("scope", "repo read:user user:email"),
        ])
        .send()
        .await
        .map_err(|e| format!("Failed to start GitHub device flow: {e}"))?;

    let payload: DeviceCodeResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid response from GitHub device flow: {e}"))?;

    if let Some(err) = payload.error {
        return Err(payload.error_description.unwrap_or(err));
    }

    // Save the client_id for convenience
    if let Ok(mut state) = load_state() {
        state.oauth_client_id = Some(clean_client);
        let _ = save_state(&state);
    }

    Ok(DeviceFlowStart {
        device_code: payload.device_code.unwrap_or_default(),
        user_code: payload.user_code.unwrap_or_default(),
        verification_uri: payload
            .verification_uri
            .unwrap_or_else(|| format!("https://{clean_host}/login/device")),
        expires_in: payload.expires_in.unwrap_or(900),
        interval: payload.interval.unwrap_or(5),
    })
}

pub async fn poll_device_flow(
    host: String,
    client_id: String,
    device_code: String,
) -> Result<DeviceFlowPollResult, String> {
    let clean_host = normalize_host(&host);
    let client = reqwest::Client::new();
    let resp = client
        .post(format!("https://{clean_host}/login/oauth/access_token"))
        .header(ACCEPT, "application/json")
        .header(USER_AGENT, "Git-Studio-Mac/0.1.0")
        .form(&[
            ("client_id", client_id.trim()),
            ("device_code", device_code.trim()),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .send()
        .await
        .map_err(|e| format!("Failed to poll GitHub device flow: {e}"))?;

    let payload: DeviceTokenResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid token response from GitHub: {e}"))?;

    if let Some(token) = payload.access_token {
        let (login, name, email, avatar_url) = fetch_user_profile(&clean_host, &token).await?;
        let account = upsert_account_in_store(
            clean_host,
            login,
            name,
            email,
            avatar_url,
            "oauth".to_string(),
            &token,
        )?;
        return Ok(DeviceFlowPollResult {
            status: "authorized".to_string(),
            message: Some(format!("Signed in as @{}", account.login)),
            account: Some(account),
        });
    }

    match payload.error.as_deref() {
        Some("authorization_pending") => Ok(DeviceFlowPollResult {
            status: "pending".to_string(),
            message: Some("Waiting for browser authorization...".to_string()),
            account: None,
        }),
        Some("slow_down") => Ok(DeviceFlowPollResult {
            status: "slow_down".to_string(),
            message: Some("Slowing down polling interval...".to_string()),
            account: None,
        }),
        Some("expired_token") => Ok(DeviceFlowPollResult {
            status: "expired".to_string(),
            message: Some("Device code expired. Please try again.".to_string()),
            account: None,
        }),
        Some("access_denied") => Ok(DeviceFlowPollResult {
            status: "denied".to_string(),
            message: Some("Authorization was denied in browser.".to_string()),
            account: None,
        }),
        other => Err(payload
            .error_description
            .or_else(|| other.map(|s| s.to_string()))
            .unwrap_or_else(|| "Unknown OAuth polling error".to_string())),
    }
}

/// Detect and import all accounts logged into GitHub CLI (`gh`).
pub async fn import_gh_cli_accounts() -> Result<Vec<GitHubAccount>, String> {
    let output = Command::new("gh")
        .args(["auth", "status"])
        .output()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                "GitHub CLI (gh) is not installed.".to_string()
            } else {
                format!("Failed to run gh auth status: {e}")
            }
        })?;

    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );

    // Parse lines like: "✓ Logged in to github.com account octocat (keyring)"
    // or "✓ Logged in to github.com as octocat (...)"
    let mut discovered: Vec<(String, String)> = Vec::new();
    let mut seen: HashSet<(String, String)> = HashSet::new();

    for line in combined.lines() {
        let lower = line.to_lowercase();
        if let Some(pos) = lower.find("logged in to ") {
            let rest = &line[pos + "logged in to ".len()..];
            let tokens: Vec<&str> = rest.split_whitespace().collect();
            if tokens.len() >= 3 && (tokens[1].eq_ignore_ascii_case("account") || tokens[1].eq_ignore_ascii_case("as")) {
                let host = normalize_host(tokens[0]);
                let login = tokens[2]
                    .trim_matches(|c: char| c == '(' || c == ')' || c == ',' || c == '.')
                    .to_string();
                if !login.is_empty() && seen.insert((host.clone(), login.clone())) {
                    discovered.push((host, login));
                }
            }
        }
    }

    if discovered.is_empty() {
        return Err(
            "No logged-in GitHub CLI accounts found. Run `gh auth login` in terminal or add an account via PAT/Browser."
                .to_string(),
        );
    }

    let mut imported = Vec::new();
    for (host, login) in discovered {
        // Try `gh auth token --hostname <host> --user <login>` first (gh >= 2.40 multi-account)
        let token_out = Command::new("gh")
            .args(["auth", "token", "--hostname", &host, "--user", &login])
            .output()
            .or_else(|_| {
                Command::new("gh")
                    .args(["auth", "token", "--hostname", &host])
                    .output()
            });

        let token = match token_out {
            Ok(out) if out.status.success() => {
                String::from_utf8_lossy(&out.stdout).trim().to_string()
            }
            _ => {
                // Fallback without --user
                match Command::new("gh")
                    .args(["auth", "token", "--hostname", &host])
                    .output()
                {
                    Ok(out) if out.status.success() => {
                        String::from_utf8_lossy(&out.stdout).trim().to_string()
                    }
                    _ => continue,
                }
            }
        };

        if token.is_empty() {
            continue;
        }

        if let Ok((api_login, name, email, avatar_url)) = fetch_user_profile(&host, &token).await {
            if let Ok(acct) = upsert_account_in_store(
                host,
                api_login,
                name,
                email,
                avatar_url,
                "gh_cli".to_string(),
                &token,
            ) {
                imported.push(acct);
            }
        }
    }

    if imported.is_empty() {
        return Err("Found gh accounts, but could not retrieve valid tokens from gh CLI.".to_string());
    }

    Ok(imported)
}

pub fn remove_account(account_id: &str) -> Result<(), String> {
    let mut state = load_state()?;
    state.accounts.retain(|a| a.id != account_id);
    if state.default_account_id.as_deref() == Some(account_id) {
        state.default_account_id = state.accounts.first().map(|a| a.id.clone());
    }
    for repo in &mut state.repositories {
        if repo.account_id.as_deref() == Some(account_id) {
            repo.account_id = None;
        }
    }
    delete_token(account_id);
    save_state(&state)
}

pub fn set_default_account(account_id: &str) -> Result<(), String> {
    let mut state = load_state()?;
    if !state.accounts.iter().any(|a| a.id == account_id) {
        return Err("Account not found.".to_string());
    }
    state.default_account_id = Some(account_id.to_string());
    save_state(&state)
}

pub fn validate_repository_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 100
        || matches!(name, "." | "..")
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    {
        return Err(
            "Use a repository name of 1-100 letters, numbers, dots, hyphens or underscores."
                .to_string(),
        );
    }
    Ok(())
}

pub async fn create_repository(
    account_id: &str,
    name: &str,
    description: &str,
    private: bool,
) -> Result<String, String> {
    validate_repository_name(name)?;
    let state = load_state()?;
    let account = state
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .ok_or("GitHub account not found.")?;
    let token = get_token(account_id)?;
    let response = build_client(Some(&token))?
        .post(format!("{}/user/repos", api_base_url(&account.host)))
        .json(&serde_json::json!({
            "name": name,
            "description": description,
            "private": private,
            "auto_init": false,
        }))
        .send()
        .await
        .map_err(|e| format!("Failed to create GitHub repository: {e}"))?;
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(format!(
            "GitHub repository creation failed ({status}): {body}"
        ));
    }
    let repo: GhRepoEntry = response
        .json()
        .await
        .map_err(|e| format!("Failed to read created GitHub repository: {e}"))?;
    Ok(repo.clone_url)
}

pub async fn list_account_repos(account_id: &str) -> Result<Vec<RemoteRepo>, String> {
    let state = load_state()?;
    let account = state
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "GitHub account not found.".to_string())?
        .clone();

    let token = get_token(&account.id)?;
    let client = build_client(Some(&token))?;
    let base = api_base_url(&account.host);

    let resp = client
        .get(format!(
            "{base}/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member"
        ))
        .send()
        .await
        .map_err(|e| format!("Failed to fetch GitHub repositories: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("GitHub API error ({status}): {body}"));
    }

    let entries: Vec<GhRepoEntry> = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub repositories: {e}"))?;

    Ok(entries
        .into_iter()
        .map(|r| RemoteRepo {
            id: r.id,
            full_name: r.full_name,
            name: r.name,
            owner: r.owner.login,
            private: r.private,
            description: r.description.unwrap_or_default(),
            clone_url: r.clone_url,
            ssh_url: r.ssh_url,
            default_branch: r.default_branch.unwrap_or_else(|| "main".to_string()),
            updated_at: r.updated_at.unwrap_or_default(),
            language: r.language.unwrap_or_default(),
        })
        .collect())
}
