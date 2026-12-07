use std::process::Command;

pub fn open_in_vscode(repo_path: &str) -> Result<(), String> {
    if Command::new("code").arg(repo_path).spawn().is_ok() {
        return Ok(());
    }
    Command::new("open")
        .args(["-a", "Visual Studio Code", repo_path])
        .spawn()
        .map_err(|e| format!("Failed to open VS Code: {e}"))?;
    Ok(())
}

pub fn open_in_vsrustium(repo_path: &str) -> Result<(), String> {
    if Command::new("vsrustium").arg(repo_path).spawn().is_ok() {
        return Ok(());
    }
    Command::new("open")
        .args(["-a", "VSRustium", repo_path])
        .spawn()
        .map_err(|e| format!("Failed to open VSRustium: {e}"))?;
    Ok(())
}

pub fn open_in_ghostty(repo_path: &str) -> Result<(), String> {
    Command::new("open")
        .args(["-a", "Ghostty", repo_path])
        .spawn()
        .map_err(|e| format!("Failed to open Ghostty: {e}"))?;
    Ok(())
}

pub fn open_in_terminal(repo_path: &str) -> Result<(), String> {
    Command::new("open")
        .args(["-a", "Terminal", repo_path])
        .spawn()
        .map_err(|e| format!("Failed to open Terminal: {e}"))?;
    Ok(())
}

pub fn open_in_finder(repo_path: &str) -> Result<(), String> {
    Command::new("open")
        .arg(repo_path)
        .spawn()
        .map_err(|e| format!("Failed to open Finder: {e}"))?;
    Ok(())
}
