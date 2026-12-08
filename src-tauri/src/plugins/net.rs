//! HTTP for the marketplace (indexes, packages) and for plugins' `net.fetch`.

use std::collections::BTreeMap;
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde::{Deserialize, Serialize};
use ureq::config::Config;
use ureq::http::Uri;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

use super::package::MAX_PACKAGE_BYTES;
use super::permissions::{Permission, allows_host};
use super::source::{Index, Source};

const MAX_INDEX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_FETCH_BYTES: u64 = 10 * 1024 * 1024;
const USER_AGENT: &str = concat!("NotchUs/", env!("CARGO_PKG_VERSION"));

fn is_public_v4(v4: Ipv4Addr) -> bool {
    let o = v4.octets();
    let is_this_network = o[0] == 0;
    let is_cgnat = o[0] == 100 && (o[1] & 0xc0) == 64; // 100.64.0.0/10
    let is_ietf_protocol = o[0] == 192 && o[1] == 0 && o[2] == 0; // 192.0.0.0/24
    let is_benchmarking = o[0] == 198 && (o[1] & 0xfe) == 18; // 198.18.0.0/15
    let is_reserved = (o[0] & 0xf0) == 240; // 240.0.0.0/4
    !v4.is_loopback()
        && !v4.is_private()
        && !v4.is_link_local()
        && !v4.is_unspecified()
        && !v4.is_multicast()
        && !v4.is_broadcast()
        && !v4.is_documentation()
        && !is_this_network
        && !is_cgnat
        && !is_ietf_protocol
        && !is_benchmarking
        && !is_reserved
}

fn is_public_v6(v6: Ipv6Addr) -> bool {
    if let Some(mapped) = v6.to_ipv4_mapped() {
        return is_public_v4(mapped);
    }
    let s = v6.segments();
    let is_unique_local = (s[0] & 0xfe00) == 0xfc00; // fc00::/7
    let is_link_local = (s[0] & 0xffc0) == 0xfe80; // fe80::/10
    let is_site_local = (s[0] & 0xffc0) == 0xfec0; // fec0::/10
    let is_nat64 = s[0] == 0x0064 && s[1] == 0xff9b && s[2] == 0 && s[3] == 0 && s[4] == 0 && s[5] == 0; // 64:ff9b::/96
    let is_doc = s[0] == 0x2001 && s[1] == 0x0db8; // 2001:db8::/32
    let is_teredo = s[0] == 0x2001 && s[1] == 0x0000; // 2001::/32
    !v6.is_loopback()
        && !v6.is_unspecified()
        && !v6.is_multicast()
        && !is_unique_local
        && !is_link_local
        && !is_site_local
        && !is_nat64
        && !is_doc
        && !is_teredo
}

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => is_public_v6(v6),
    }
}

/// Resolves DNS once per connection and rejects any non-public IP before TCP connect,
/// eliminating DNS-rebinding TOCTOU while keeping TLS SNI and the `Host` header intact.
#[derive(Debug, Default)]
struct PublicResolver;

impl Resolver for PublicResolver {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, ureq::Error> {
        let addrs = DefaultResolver::default().resolve(uri, config, timeout)?;
        if addrs.is_empty() || !addrs.iter().all(|addr| is_public_ip(addr.ip())) {
            return Err(ureq::Error::Io(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "requests to private or local addresses aren't allowed",
            )));
        }
        Ok(addrs)
    }
}

fn check_url_basics(url: &url::Url) -> Result<(), String> {
    if url.scheme() != "https" {
        return Err("only https requests".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("links with credentials aren't allowed".into());
    }
    if url.host_str().is_none() {
        return Err("no host".into());
    }
    Ok(())
}

fn public_agent() -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .https_only(true)
        .http_status_as_error(false)
        .max_redirects(0)
        .proxy(None)
        .timeout_global(Some(Duration::from_secs(30)))
        .user_agent(USER_AGENT)
        .build();
    ureq::Agent::with_parts(config, DefaultConnector::default(), PublicResolver)
}

fn marketplace_get(raw_url: &str) -> Result<ureq::http::Response<ureq::Body>, String> {
    let agent = public_agent();
    let mut current = url::Url::parse(raw_url).map_err(|e| format!("{raw_url}: {e}"))?;
    for _ in 0..=5 {
        check_url_basics(&current)?;
        let res = agent
            .get(current.as_str())
            .call()
            .map_err(|e| format!("{current}: {e}"))?;
        let status = res.status().as_u16();
        if (300..400).contains(&status) {
            let loc = res
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| format!("{current}: redirect without location"))?;
            current = current
                .join(loc)
                .map_err(|e| format!("{current}: bad redirect {loc}: {e}"))?;
            continue;
        }
        if status >= 400 {
            return Err(format!("{current}: HTTP {status}"));
        }
        return Ok(res);
    }
    Err(format!("{raw_url}: too many redirects"))
}

pub fn fetch_index(source: &Source) -> Result<Index, String> {
    let mut res = marketplace_get(&source.index_url)?;
    let text = res
        .body_mut()
        .with_config()
        .limit(MAX_INDEX_BYTES)
        .read_to_string()
        .map_err(|e| e.to_string())?;
    Index::parse(&text, &source.index_url)
}

pub fn download(url: &str) -> Result<Vec<u8>, String> {
    let mut res = marketplace_get(url)?;
    res.body_mut()
        .with_config()
        .limit(MAX_PACKAGE_BYTES)
        .read_to_vec()
        .map_err(|e| e.to_string())
}

/// A plugin's request, as `island.net.fetch` sends it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchRequest {
    pub url: String,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    /// Text body, or base64 when `body_base64` is set.
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub body_base64: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchResponse {
    pub status: u16,
    pub url: String,
    pub headers: BTreeMap<String, String>,
    /// The body as base64 (the SDK decodes it into text, JSON or bytes).
    pub body: String,
}

/// Headers a plugin can't set: they'd let it pose as something else.
const FORBIDDEN_HEADERS: &[&str] = &[
    "host",
    "content-length",
    "connection",
    "transfer-encoding",
    "cookie",
];

pub fn plugin_fetch(granted: &[Permission], req: FetchRequest) -> Result<FetchResponse, String> {
    let url = url::Url::parse(&req.url).map_err(|e| format!("{}: {e}", req.url))?;
    check_url_basics(&url)?;
    let host = url.host_str().ok_or("no host")?;
    if !allows_host(granted, host, url.port()) {
        return Err(format!("permission 'network:{host}' wasn't granted"));
    }
    let method = req.method.as_deref().unwrap_or("GET").to_ascii_uppercase();
    let mut builder = ureq::http::Request::builder()
        .method(method.as_str())
        .uri(url.as_str());
    for (name, value) in &req.headers {
        if FORBIDDEN_HEADERS.contains(&name.to_ascii_lowercase().as_str()) {
            continue;
        }
        builder = builder.header(name, value);
    }
    let body = match req.body {
        Some(body) if req.body_base64 => BASE64.decode(body).map_err(|e| e.to_string())?,
        Some(body) => body.into_bytes(),
        None => Vec::new(),
    };
    let request = builder.body(body).map_err(|e| e.to_string())?;

    // No redirects: each hop would need its own permission, so the plugin gets
    // the 3xx and may follow it itself. `public_agent()` resolves DNS once and
    // validates every resolved IP before connecting directly to that SocketAddr.
    let agent = public_agent();
    let mut res = agent.run(request).map_err(|e| e.to_string())?;
    let headers = res
        .headers()
        .iter()
        .filter(|(name, _)| name.as_str() != "set-cookie")
        .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_string())))
        .collect();
    let bytes = res
        .body_mut()
        .with_config()
        .limit(MAX_FETCH_BYTES)
        .read_to_vec()
        .map_err(|e| e.to_string())?;
    Ok(FetchResponse {
        status: res.status().as_u16(),
        url: url.to_string(),
        headers,
        body: BASE64.encode(bytes),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_private_and_loopback_ips() {
        assert!(!is_public_ip("127.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("10.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("172.16.0.1".parse().unwrap()));
        assert!(!is_public_ip("192.168.1.1".parse().unwrap()));
        assert!(!is_public_ip("169.254.169.254".parse().unwrap()));
        assert!(!is_public_ip("100.64.0.1".parse().unwrap()));
        assert!(!is_public_ip("100.127.255.254".parse().unwrap()));
        assert!(!is_public_ip("192.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("198.18.0.1".parse().unwrap()));
        assert!(!is_public_ip("198.19.255.254".parse().unwrap()));
        assert!(!is_public_ip("240.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("0.1.2.3".parse().unwrap()));
        assert!(!is_public_ip("::1".parse().unwrap()));
        assert!(!is_public_ip("fe80::1".parse().unwrap()));
        assert!(!is_public_ip("fc00::1".parse().unwrap()));
        assert!(!is_public_ip("fec0::1".parse().unwrap()));
        assert!(!is_public_ip("64:ff9b::127.0.0.1".parse().unwrap()));
        assert!(!is_public_ip("2001:db8::1".parse().unwrap()));
        assert!(!is_public_ip("2001::1".parse().unwrap()));
        assert!(!is_public_ip("::ffff:100.64.0.1".parse().unwrap()));
        assert!(is_public_ip("8.8.8.8".parse().unwrap()));
        assert!(is_public_ip("1.1.1.1".parse().unwrap()));
        assert!(is_public_ip("2606:4700:4700::1111".parse().unwrap()));
    }

    #[test]
    fn rejects_userinfo_and_non_https() {
        assert!(check_url_basics(&url::Url::parse("https://user:pw@example.com/a").unwrap()).is_err());
        assert!(check_url_basics(&url::Url::parse("https://user@example.com/a").unwrap()).is_err());
        assert!(check_url_basics(&url::Url::parse("http://example.com/a").unwrap()).is_err());
        assert!(check_url_basics(&url::Url::parse("https://example.com/a").unwrap()).is_ok());
    }
}
