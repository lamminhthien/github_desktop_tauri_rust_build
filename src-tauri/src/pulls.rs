//! GitHub pull request support: list, detail, comments, CI checks and merge.

use crate::github::{api_base_url, build_client, normalize_host};
use crate::store::{get_token, load_state};
use serde_json::{json, Value};
use std::path::Path;
use std::process::Command;

struct Target {
    base: String,
    owner: String,
    repo: String,
    token: String,
    host: String,
    client: reqwest::Client,
}

impl Target {
    fn repo_url(&self, suffix: &str) -> String {
        format!("{}/repos/{}/{}{}", self.base, self.owner, self.repo, suffix)
    }
    fn web_url(&self, suffix: &str) -> String {
        format!("https://{}/{}/{}{}", self.host, self.owner, self.repo, suffix)
    }
}

/// Parse `https://host/owner/repo(.git)`, `git@host:owner/repo.git`, `ssh://git@host/owner/repo`.
pub(crate) fn parse_remote(url: &str) -> Option<(String, String, String)> {
    let u = url.trim();
    let (host, path) = if let Some(rest) = u.split("://").nth(1) {
        let rest = rest.rsplit_once('@').map(|(_, r)| r).unwrap_or(rest);
        let (h, p) = rest.split_once('/')?;
        (h.split(':').next()?.to_string(), p.to_string())
    } else {
        let rest = u.rsplit_once('@').map(|(_, r)| r).unwrap_or(u);
        let (h, p) = rest.split_once(':')?;
        (h.to_string(), p.to_string())
    };
    let path = path.trim_matches('/').trim_end_matches(".git");
    let (owner, repo) = path.split_once('/')?;
    if owner.is_empty() || repo.is_empty() || repo.contains('/') {
        return None;
    }
    Some((normalize_host(&host), owner.to_string(), repo.to_string()))
}

fn git_out(root: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git").current_dir(root).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn resolve_target(repo_path: &str, account_id: Option<String>) -> Result<Target, String> {
    let root = Path::new(repo_path);
    // Prefer origin, then the first remote that parses.
    let mut candidates: Vec<String> = Vec::new();
    if let Some(u) = git_out(root, &["remote", "get-url", "origin"]) {
        candidates.push(u);
    }
    if let Some(list) = git_out(root, &["remote", "-v"]) {
        for line in list.lines() {
            if let Some(u) = line.split_whitespace().nth(1) {
                candidates.push(u.to_string());
            }
        }
    }
    let (host, owner, repo) = candidates
        .iter()
        .find_map(|u| parse_remote(u))
        .ok_or("This repository has no GitHub remote (origin).")?;

    let state = load_state()?;
    let account = account_id
        .as_deref()
        .and_then(|id| state.accounts.iter().find(|a| a.id == id))
        .filter(|a| normalize_host(&a.host) == host)
        .or_else(|| {
            state
                .default_account_id
                .as_deref()
                .and_then(|id| state.accounts.iter().find(|a| a.id == id))
                .filter(|a| normalize_host(&a.host) == host)
        })
        .or_else(|| state.accounts.iter().find(|a| normalize_host(&a.host) == host))
        .ok_or_else(|| {
            format!("No GitHub account signed in for {host}. Add one under GitHub Accounts.")
        })?;
    let token = get_token(&account.id)?;
    Ok(Target {
        base: api_base_url(&host),
        owner,
        repo,
        client: build_client(Some(&token))?,
        token,
        host,
    })
}

async fn gh_send(req: reqwest::RequestBuilder) -> Result<Value, String> {
    let resp = req
        .send()
        .await
        .map_err(|e| format!("GitHub request failed: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let msg = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v.get("message").and_then(|m| m.as_str().map(String::from)))
            .unwrap_or(text);
        return Err(format!("GitHub API error ({status}): {msg}"));
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
}

fn s(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn user_of(v: &Value) -> (String, String) {
    let u = v.get("user").or_else(|| v.get("author"));
    match u {
        Some(u) => (s(u, "login"), s(u, "avatar_url")),
        None => ("ghost".into(), String::new()),
    }
}

fn summarize_pr(p: &Value) -> Value {
    let (author, avatar) = user_of(p);
    let merged = p.get("merged_at").map(|m| !m.is_null()).unwrap_or(false)
        || p.get("merged").and_then(|m| m.as_bool()).unwrap_or(false);
    json!({
        "number": p["number"],
        "title": s(p, "title"),
        "state": s(p, "state"),
        "draft": p.get("draft").and_then(|d| d.as_bool()).unwrap_or(false),
        "merged": merged,
        "author": author,
        "authorAvatar": avatar,
        "createdAt": s(p, "created_at"),
        "updatedAt": s(p, "updated_at"),
        "headRef": p["head"]["ref"].as_str().unwrap_or(""),
        "headSha": p["head"]["sha"].as_str().unwrap_or(""),
        "headRepo": p["head"]["repo"]["full_name"].as_str().unwrap_or(""),
        "baseRef": p["base"]["ref"].as_str().unwrap_or(""),
        "htmlUrl": s(p, "html_url"),
        "labels": p.get("labels").and_then(|l| l.as_array()).map(|a| a.iter().map(|l| json!({"name": s(l, "name"), "color": s(l, "color")})).collect::<Vec<_>>()).unwrap_or_default(),
    })
}

pub async fn list(repo_path: String, account_id: Option<String>, state: String) -> Result<Value, String> {
    let t = resolve_target(&repo_path, account_id)?;
    let st = match state.as_str() {
        "closed" | "all" => state.as_str(),
        _ => "open",
    };
    let data = gh_send(t.client.get(t.repo_url(&format!(
        "/pulls?state={st}&sort=updated&direction=desc&per_page=50"
    ))))
    .await?;
    let items: Vec<Value> = data
        .as_array()
        .map(|a| a.iter().map(summarize_pr).collect())
        .unwrap_or_default();
    Ok(json!({
        "owner": t.owner, "repo": t.repo, "host": t.host,
        "webUrl": t.web_url(""),
        "pulls": items,
    }))
}

pub async fn detail(repo_path: String, account_id: Option<String>, number: u64) -> Result<Value, String> {
    let t = resolve_target(&repo_path, account_id)?;
    let (pr, repo_info) = tokio::join!(
        gh_send(t.client.get(t.repo_url(&format!("/pulls/{number}")))),
        gh_send(t.client.get(t.repo_url("")))
    );
    let mut pr = pr?;
    // GitHub computes mergeability lazily; retry once if still unknown.
    if pr.get("state").and_then(|x| x.as_str()) == Some("open") && pr["mergeable"].is_null() {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        if let Ok(p2) = gh_send(t.client.get(t.repo_url(&format!("/pulls/{number}")))).await {
            pr = p2;
        }
    }
    let repo_info = repo_info.unwrap_or(Value::Null);
    let mut out = summarize_pr(&pr);
    let obj = out.as_object_mut().unwrap();
    obj.insert("body".into(), json!(s(&pr, "body")));
    obj.insert("mergeable".into(), pr["mergeable"].clone());
    obj.insert("mergeableState".into(), json!(s(&pr, "mergeable_state")));
    obj.insert("additions".into(), pr["additions"].clone());
    obj.insert("deletions".into(), pr["deletions"].clone());
    obj.insert("changedFiles".into(), pr["changed_files"].clone());
    obj.insert("commits".into(), pr["commits"].clone());
    obj.insert("mergedBy".into(), json!(pr["merged_by"]["login"].as_str().unwrap_or("")));
    obj.insert("mergedAt".into(), json!(s(&pr, "merged_at")));
    obj.insert(
        "allowedMethods".into(),
        json!({
            "merge": repo_info.get("allow_merge_commit").and_then(|b| b.as_bool()).unwrap_or(true),
            "squash": repo_info.get("allow_squash_merge").and_then(|b| b.as_bool()).unwrap_or(true),
            "rebase": repo_info.get("allow_rebase_merge").and_then(|b| b.as_bool()).unwrap_or(true),
        }),
    );
    obj.insert(
        "canMerge".into(),
        json!(repo_info["permissions"]["push"].as_bool().unwrap_or(true)),
    );
    Ok(out)
}

pub async fn comments(repo_path: String, account_id: Option<String>, number: u64) -> Result<Value, String> {
    let t = resolve_target(&repo_path, account_id)?;
    let (issue, reviews, inline) = tokio::join!(
        gh_send(t.client.get(t.repo_url(&format!("/issues/{number}/comments?per_page=100")))),
        gh_send(t.client.get(t.repo_url(&format!("/pulls/{number}/reviews?per_page=100")))),
        gh_send(t.client.get(t.repo_url(&format!("/pulls/{number}/comments?per_page=100"))))
    );
    let mut items: Vec<Value> = Vec::new();
    for c in issue?.as_array().cloned().unwrap_or_default() {
        let (author, avatar) = user_of(&c);
        items.push(json!({
            "kind": "comment", "id": c["id"], "author": author, "avatar": avatar,
            "body": s(&c, "body"), "createdAt": s(&c, "created_at"), "htmlUrl": s(&c, "html_url"),
        }));
    }
    for r in reviews?.as_array().cloned().unwrap_or_default() {
        let state = s(&r, "state");
        let body = s(&r, "body");
        if state == "PENDING" || (state == "COMMENTED" && body.trim().is_empty()) {
            continue;
        }
        let (author, avatar) = user_of(&r);
        items.push(json!({
            "kind": "review", "id": r["id"], "author": author, "avatar": avatar,
            "body": body, "state": state, "createdAt": s(&r, "submitted_at"), "htmlUrl": s(&r, "html_url"),
        }));
    }
    for c in inline?.as_array().cloned().unwrap_or_default() {
        let (author, avatar) = user_of(&c);
        items.push(json!({
            "kind": "inline", "id": c["id"], "author": author, "avatar": avatar,
            "body": s(&c, "body"), "createdAt": s(&c, "created_at"), "htmlUrl": s(&c, "html_url"),
            "path": s(&c, "path"), "line": c["line"].clone().as_u64().or(c["original_line"].as_u64()),
            "diffHunk": s(&c, "diff_hunk"), "inReplyTo": c["in_reply_to_id"],
        }));
    }
    items.sort_by(|a, b| s(a, "createdAt").cmp(&s(b, "createdAt")));
    Ok(Value::Array(items))
}

fn check_state_from_run(run: &Value) -> &'static str {
    if s(run, "status") != "completed" {
        return "pending";
    }
    match s(run, "conclusion").as_str() {
        "success" => "success",
        "neutral" | "skipped" => "skipped",
        _ => "failure",
    }
}

fn duration_secs(r: &Value) -> Option<i64> {
    let a = chrono::DateTime::parse_from_rfc3339(r["started_at"].as_str()?).ok()?;
    let b = chrono::DateTime::parse_from_rfc3339(r["completed_at"].as_str()?).ok()?;
    Some((b - a).num_seconds().max(0))
}

pub async fn checks(repo_path: String, account_id: Option<String>, sha: String) -> Result<Value, String> {
    let t = resolve_target(&repo_path, account_id)?;
    let (runs, status, wf) = tokio::join!(
        gh_send(t.client.get(t.repo_url(&format!("/commits/{sha}/check-runs?per_page=100")))),
        gh_send(t.client.get(t.repo_url(&format!("/commits/{sha}/status")))),
        gh_send(t.client.get(t.repo_url(&format!("/actions/runs?head_sha={sha}&per_page=100"))))
    );
    // check_suite id -> (workflow name, workflow run id)
    let mut suites: std::collections::HashMap<u64, (String, u64)> = std::collections::HashMap::new();
    if let Ok(wf) = &wf {
        for r in wf["workflow_runs"].as_array().cloned().unwrap_or_default() {
            if let (Some(sid), Some(rid)) = (r["check_suite_id"].as_u64(), r["id"].as_u64()) {
                suites.insert(sid, (s(&r, "name"), rid));
            }
        }
    }
    let mut items: Vec<Value> = Vec::new();
    // Tolerate one of the two endpoints being unavailable (e.g. token scope).
    if let Ok(runs) = &runs {
        for r in runs["check_runs"].as_array().cloned().unwrap_or_default() {
            let suite = r["check_suite"]["id"].as_u64().and_then(|id| suites.get(&id));
            let group = suite
                .map(|(n, _)| n.clone())
                .unwrap_or_else(|| r["app"]["name"].as_str().unwrap_or("Other").to_string());
            let summary = r["output"]["summary"].as_str().or(r["output"]["text"].as_str()).unwrap_or("");
            items.push(json!({
                "name": s(&r, "name"),
                "state": check_state_from_run(&r),
                "conclusion": s(&r, "conclusion"),
                "group": group,
                "runId": suite.map(|(_, id)| *id),
                "detail": r["output"]["title"].as_str().unwrap_or(""),
                "summary": summary.chars().take(1200).collect::<String>(),
                "source": r["app"]["name"].as_str().unwrap_or(""),
                "url": r["details_url"].as_str().or(r["html_url"].as_str()).unwrap_or(""),
                "durationSecs": duration_secs(&r),
                "startedAt": s(&r, "started_at"),
                "completedAt": s(&r, "completed_at"),
            }));
        }
    }
    if let Ok(status) = &status {
        for c in status["statuses"].as_array().cloned().unwrap_or_default() {
            let st = match s(&c, "state").as_str() {
                "success" => "success",
                "pending" => "pending",
                _ => "failure",
            };
            items.push(json!({
                "name": s(&c, "context"), "state": st, "conclusion": s(&c, "state"),
                "group": "Other", "runId": null,
                "detail": s(&c, "description"), "summary": "",
                "source": "status", "url": s(&c, "target_url"), "durationSecs": null,
                "startedAt": s(&c, "created_at"), "completedAt": s(&c, "updated_at"),
            }));
        }
    }
    if let (Err(e1), Err(_)) = (&runs, &status) {
        return Err(e1.clone());
    }
    let any = |st: &str| items.iter().any(|i| i["state"] == st);
    let overall = if items.is_empty() {
        "none"
    } else if any("failure") {
        "failure"
    } else if any("pending") {
        "pending"
    } else {
        "success"
    };
    Ok(json!({ "overall": overall, "items": items }))
}

/// Re-run failed jobs (or every finished run when nothing failed) for a commit.
pub async fn rerun_checks(repo_path: String, account_id: Option<String>, sha: String) -> Result<u32, String> {
    let t = resolve_target(&repo_path, account_id)?;
    let wf = gh_send(t.client.get(t.repo_url(&format!("/actions/runs?head_sha={sha}&per_page=100")))).await?;
    let runs = wf["workflow_runs"].as_array().cloned().unwrap_or_default();
    let finished: Vec<&Value> = runs.iter().filter(|r| s(r, "status") == "completed").collect();
    let failed: Vec<&Value> = finished
        .iter()
        .copied()
        .filter(|r| !matches!(s(r, "conclusion").as_str(), "success" | "skipped" | "neutral"))
        .collect();
    let mut count = 0;
    let mut last_err = None;
    if failed.is_empty() {
        for r in finished {
            let id = r["id"].as_u64().unwrap_or(0);
            match gh_send(t.client.post(t.repo_url(&format!("/actions/runs/{id}/rerun")))).await {
                Ok(_) => count += 1,
                Err(e) => last_err = Some(e),
            }
        }
    } else {
        for r in failed {
            let id = r["id"].as_u64().unwrap_or(0);
            match gh_send(t.client.post(t.repo_url(&format!("/actions/runs/{id}/rerun-failed-jobs")))).await {
                Ok(_) => count += 1,
                Err(e) => last_err = Some(e),
            }
        }
    }
    if count == 0 {
        return Err(last_err.unwrap_or_else(|| "No finished GitHub Actions runs to re-run.".into()));
    }
    Ok(count)
}

/// Open PR for a branch of this repository (if any) together with its CI state.
pub async fn branch_status(repo_path: String, account_id: Option<String>, branch: String) -> Result<Value, String> {
    let t = resolve_target(&repo_path, account_id.clone())?;
    let list = gh_send(t.client.get(t.repo_url(&format!(
        "/pulls?state=open&head={}:{}&per_page=1",
        t.owner, branch
    ))))
    .await?;
    let Some(pr) = list.as_array().and_then(|a| a.first()) else {
        return Ok(Value::Null);
    };
    let summary = summarize_pr(pr);
    let sha = s(&summary, "headSha");
    let checks = checks(repo_path, account_id, sha).await.unwrap_or(Value::Null);
    Ok(json!({ "pr": summary, "checks": checks }))
}

pub async fn merge(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    method: String,
    title: Option<String>,
    message: Option<String>,
    sha: Option<String>,
) -> Result<Value, String> {
    let t = resolve_target(&repo_path, account_id)?;
    let method = match method.as_str() {
        "squash" | "rebase" => method.as_str(),
        _ => "merge",
    };
    let mut body = json!({ "merge_method": method });
    if let Some(title) = title.filter(|x| !x.trim().is_empty()) {
        body["commit_title"] = json!(title);
    }
    if let Some(message) = message.filter(|x| !x.trim().is_empty()) {
        body["commit_message"] = json!(message);
    }
    if let Some(sha) = sha.filter(|x| !x.is_empty()) {
        body["sha"] = json!(sha);
    }
    let res = gh_send(
        t.client
            .put(t.repo_url(&format!("/pulls/{number}/merge")))
            .json(&body),
    )
    .await?;
    Ok(json!({ "merged": res["merged"].as_bool().unwrap_or(false), "message": s(&res, "message") }))
}

pub async fn set_state(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    state: String,
) -> Result<(), String> {
    let t = resolve_target(&repo_path, account_id)?;
    let state = if state == "closed" { "closed" } else { "open" };
    gh_send(
        t.client
            .patch(t.repo_url(&format!("/pulls/{number}")))
            .json(&json!({ "state": state })),
    )
    .await?;
    Ok(())
}

pub async fn add_comment(
    repo_path: String,
    account_id: Option<String>,
    number: u64,
    body: String,
) -> Result<(), String> {
    if body.trim().is_empty() {
        return Err("Comment cannot be empty.".into());
    }
    let t = resolve_target(&repo_path, account_id)?;
    gh_send(
        t.client
            .post(t.repo_url(&format!("/issues/{number}/comments")))
            .json(&json!({ "body": body })),
    )
    .await?;
    let _ = &t.token;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_remote;

    #[test]
    fn parses_remote_urls() {
        let exp = Some(("github.com".to_string(), "o".to_string(), "r".to_string()));
        assert_eq!(parse_remote("https://github.com/o/r.git"), exp);
        assert_eq!(parse_remote("git@github.com:o/r.git"), exp);
        assert_eq!(parse_remote("ssh://git@github.com/o/r"), exp);
        assert_eq!(parse_remote("https://user:tok@github.com/o/r"), exp);
        assert_eq!(parse_remote("/local/path"), None);
    }
}
