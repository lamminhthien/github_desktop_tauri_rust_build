use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::process::Command;

const KEYCHAIN_SERVICE: &str = "com.gitstudio.mac.github";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedRepo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub account_id: Option<String>,
    pub last_opened_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubAccount {
    pub id: String,
    pub login: String,
    pub name: String,
    pub email: String,
    pub avatar_url: String,
    pub host: String,
    pub auth_method: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppStateData {
    pub repositories: Vec<SavedRepo>,
    pub accounts: Vec<GitHubAccount>,
    pub active_repo_id: Option<String>,
    pub default_account_id: Option<String>,
    pub oauth_client_id: Option<String>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub zoom: Option<f64>,
}

pub fn state_file_path() -> Result<PathBuf, String> {
    let base = dirs::data_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Unable to determine application data directory.".to_string())?;
    let dir = base.join("com.gitstudio.mac");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data directory: {e}"))?;
    Ok(dir.join("state.json"))
}

pub fn load_state() -> Result<AppStateData, String> {
    let path = state_file_path()?;
    if !path.exists() {
        return Ok(AppStateData::default());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed to read state.json: {e}"))?;
    let state: AppStateData =
        serde_json::from_str(&raw).map_err(|e| format!("Failed to parse state.json: {e}"))?;
    Ok(state)
}

pub fn save_state(state: &AppStateData) -> Result<(), String> {
    let path = state_file_path()?;
    let json =
        serde_json::to_string_pretty(state).map_err(|e| format!("Failed to serialize state: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write state.json: {e}"))?;
    Ok(())
}

pub fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

/// Store a GitHub token securely in the macOS Keychain.
pub fn store_token(account_id: &str, token: &str) -> Result<(), String> {
    let output = Command::new("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            account_id,
            "-w",
            token,
        ])
        .output()
        .map_err(|e| format!("Failed to invoke macOS security CLI: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("Failed to save token in macOS Keychain: {stderr}"));
    }
    Ok(())
}

/// Retrieve a GitHub token from the macOS Keychain.
pub fn get_token(account_id: &str) -> Result<String, String> {
    let output = Command::new("/usr/bin/security")
        .args([
            "find-generic-password",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            account_id,
            "-w",
        ])
        .output()
        .map_err(|e| format!("Failed to invoke macOS security CLI: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("Token not found in macOS Keychain: {stderr}"));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

/// Delete a GitHub token from the macOS Keychain.
pub fn delete_token(account_id: &str) {
    let _ = Command::new("/usr/bin/security")
        .args([
            "delete-generic-password",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            account_id,
        ])
        .output();
}
