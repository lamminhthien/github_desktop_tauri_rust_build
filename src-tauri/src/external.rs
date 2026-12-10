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

pub fn open_in_github(repo_path: &str) -> Result<(), String> {
    let out = Command::new("git")
        .args(["-C", repo_path, "remote", "-v"])
        .output()
        .map_err(|e| format!("Failed to run git: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let mut urls: Vec<(String, String)> = text
        .lines()
        .filter_map(|l| {
            let p: Vec<&str> = l.split_whitespace().collect();
            (p.len() >= 2).then(|| (p[0].to_string(), p[1].to_string()))
        })
        .collect();
    urls.sort_by_key(|(n, _)| n != "origin");
    for (_, url) in urls {
        if let Some((host, owner, repo)) = crate::pulls::parse_remote(&url) {
            let web = format!("https://{host}/{owner}/{repo}");
            return Command::new("open")
                .arg(web)
                .spawn()
                .map(|_| ())
                .map_err(|e| format!("Failed to open browser: {e}"));
        }
    }
    Err("No GitHub remote found for this repository".to_string())
}
