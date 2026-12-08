//! Minimal GitHub REST client (blocking, via ureq).

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::super::now_ms;

const API: &str = "https://api.github.com";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub author: Option<String>,
    /// ISO 8601, straight from GitHub.
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RepoIssues {
    pub open: u64,
    pub latest: Option<Issue>,
}

/// Error codes are worded by the frontend (`github.error.*`).
#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    /// Missing or private without access (GitHub answers 404 / 422).
    NotFound,
    /// Global token/auth rejection (HTTP 401).
    Unauthorized,
    /// Per-repository 403 (e.g. SAML SSO / fine-grained PAT scope) — does not
    /// invalidate the token for other repositories.
    Forbidden,
    /// Rate limited until this unix time in ms.
    RateLimited(u64),
    Network,
    Http,
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Error::NotFound => "notFound",
            Error::Unauthorized | Error::Forbidden => "unauthorized",
            Error::RateLimited(_) => "rateLimited",
            Error::Network => "network",
            Error::Http => "http",
        }
    }
}

fn classify_error_status(
    status: u16,
    retry_after_secs: Option<u64>,
    ratelimit_remaining: Option<u64>,
    ratelimit_reset_secs: Option<u64>,
    now: u64,
) -> Option<Error> {
    match status {
        200 => None,
        401 => Some(Error::Unauthorized),
        404 | 422 => Some(Error::NotFound),
        403 | 429 => {
            let retry = retry_after_secs.map(|secs| now + secs * 1000);
            let exhausted = ratelimit_remaining == Some(0);
            let reset = ratelimit_reset_secs
                .filter(|_| exhausted)
                .map(|secs| secs * 1000);
            if status == 429 || retry.is_some() || exhausted {
                let until = retry.or(reset).unwrap_or(now + 60_000);
                Some(Error::RateLimited(until))
            } else {
                Some(Error::Forbidden)
            }
        }
        _ => Some(Error::Http),
    }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(15)))
        .build()
        .into()
}

fn get(path: &str, query: &[(&str, &str)], token: Option<&str>) -> Result<Value, Error> {
    let mut req = agent()
        .get(format!("{API}{path}"))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header("User-Agent", "windows-island");
    for (k, v) in query {
        req = req.query(*k, *v);
    }
    if let Some(token) = token {
        req = req.header("Authorization", &format!("Bearer {token}"));
    }
    let mut res = req.call().map_err(|_| Error::Network)?;

    let status = res.status().as_u16();
    let header = |name: &str| {
        res.headers()
            .get(name)
            .and_then(|h| h.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
    };
    if let Some(err) = classify_error_status(
        status,
        header("retry-after"),
        header("x-ratelimit-remaining"),
        header("x-ratelimit-reset"),
        now_ms(),
    ) {
        return Err(err);
    }
    let body = res
        .body_mut()
        .read_to_string()
        .map_err(|_| Error::Network)?;
    serde_json::from_str(&body).map_err(|_| Error::Http)
}

/// Open issues (pull requests excluded) and the newest one.
pub fn repo_issues(repo: &str, token: Option<&str>) -> Result<RepoIssues, Error> {
    let q = format!("repo:{repo} is:issue is:open");
    let v = get(
        "/search/issues",
        &[
            ("q", &q),
            ("sort", "created"),
            ("order", "desc"),
            ("per_page", "1"),
        ],
        token,
    )?;
    let latest = v["items"].get(0).map(|i| Issue {
        number: i["number"].as_u64().unwrap_or(0),
        title: i["title"].as_str().unwrap_or_default().to_string(),
        url: i["html_url"].as_str().unwrap_or_default().to_string(),
        author: i["user"]["login"].as_str().map(str::to_string),
        created_at: i["created_at"].as_str().unwrap_or_default().to_string(),
    });
    Ok(RepoIssues {
        open: v["total_count"].as_u64().unwrap_or(0),
        latest,
    })
}

/// Login of the token's owner.
pub fn login(token: &str) -> Result<String, Error> {
    let v = get("/user", &[], Some(token))?;
    Ok(v["login"].as_str().unwrap_or_default().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separates_per_repo_403_from_global_401() {
        assert_eq!(
            classify_error_status(401, None, Some(59), None, 1000),
            Some(Error::Unauthorized)
        );
        assert_eq!(
            classify_error_status(403, None, Some(29), None, 1000),
            Some(Error::Forbidden)
        );
        assert_eq!(
            classify_error_status(403, None, Some(0), Some(2), 1000),
            Some(Error::RateLimited(2000))
        );
        assert_eq!(
            classify_error_status(429, Some(30), None, None, 1000),
            Some(Error::RateLimited(31_000))
        );
    }
}
