//! The webview never selects a host or reads back a saved credential.
use serde::Deserialize;
use serde_json::Value;
use std::{env::var_os, fs, io::Read, net::SocketAddr, path::PathBuf, time::Duration};
use tokio::sync::Mutex;

type Result<T> = std::result::Result<T, &'static str>;
const LIMIT: usize = 1 << 20;
static LOCK: Mutex<()> = Mutex::const_new(());

fn valid(token: &str) -> bool {
    token.strip_prefix("orbyn_planner_").is_some_and(|s| {
        s.len() == 64
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

fn allowed(url: &str) -> bool {
    url.strip_prefix("http://").is_some_and(|s| {
        !s.contains('%')
            && s.parse::<SocketAddr>()
                .is_ok_and(|a| a.ip().is_loopback() && a.port() != 0)
    })
}

// The packaged sidecar runs serve without --data-dir. Mirror default_data_dir.
fn folder() -> Option<PathBuf> {
    if let Some(dir) = var_os("ORBYN_DATA_DIR") {
        return Some(dir.into());
    }
    let home = || {
        var_os("HOME")
            .or_else(|| var_os("USERPROFILE"))
            .map(PathBuf::from)
    };
    #[cfg(windows)]
    let dir = var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(home)
        .map(|p| p.join("Orbyn"));
    #[cfg(target_os = "macos")]
    let dir = home().map(|p| p.join("Library/Application Support/Orbyn"));
    #[cfg(not(any(windows, target_os = "macos")))]
    let dir = var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| home().map(|p| p.join(".local/share")))
        .map(|p| p.join("orbyn"));
    dir
}

fn discover() -> Result<String> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Link {
        url: String,
    }
    let path = folder()
        .filter(|p| p.is_absolute())
        .ok_or("offline")?
        .join("planner-link.json");
    if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= 4096) {
        return Err("offline");
    }
    let mut data = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(4097).read_to_end(&mut data))
        .map_err(|_| "offline")?;
    if data.len() > 4096 {
        return Err("offline");
    }
    let link: Link = serde_json::from_slice(&data).map_err(|_| "offline")?;
    Ok(link.url)
}

async fn read(base: &str, token: &str, since: Option<&str>) -> Result<Value> {
    if !valid(token) {
        return Err("refused");
    }
    if !allowed(base) {
        return Err("offline");
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| "offline")?;
    let mut request = client
        .get(format!("{base}/api/connected/planner/progress"))
        .bearer_auth(token);
    if let Some(since) = since {
        if since.len() > 48 {
            return Err("invalid");
        }
        request = request.query(&[("since", since)]);
    }
    let mut response = request.send().await.map_err(|_| "offline")?;
    match response.status().as_u16() {
        200 => (),
        401 => return Err("refused"),
        _ => return Err("offline"),
    }
    if response.content_length().is_some_and(|n| n > LIMIT as u64) {
        return Err("invalid");
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "offline")? {
        if chunk.len() > LIMIT - data.len() {
            return Err("invalid");
        }
        data.extend_from_slice(&chunk);
    }
    let value: Value = serde_json::from_slice(&data).map_err(|_| "invalid")?;
    if value.to_string().contains(token) {
        return Err("invalid");
    }
    if value["version"] != 1 {
        return Err("update");
    }
    if !value["items"].is_array()
        || !value["projects"].is_array()
        || !value["generated_at"].is_string()
        || !value["truncated"].is_boolean()
    {
        return Err("invalid");
    }
    Ok(value)
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(|_| "store")?
}

// A random connection id travels with the device-only links on adoption.
fn entry(scope: &str) -> Result<keyring::Entry> {
    if scope.len() != 36 || !scope.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err("store");
    }
    keyring::Entry::new("dev.orbyn.planner.engineering.v1", scope).map_err(|_| "store")
}

#[tauri::command]
pub async fn engineering_connect(scope: String, token: String) -> Result<Value> {
    let _guard = LOCK.lock().await;
    let snapshot = read(&blocking(discover).await?, &token, None).await?;
    blocking(move || entry(&scope)?.set_password(&token).map_err(|_| "store")).await?;
    Ok(snapshot)
}

#[tauri::command]
pub async fn engineering_snapshot(scope: String, since: Option<String>) -> Result<Value> {
    let _guard = LOCK.lock().await;
    let token = blocking(move || {
        entry(&scope)?.get_password().map_err(|err| match err {
            keyring::Error::NoEntry => "refused",
            _ => "store",
        })
    })
    .await?;
    read(&blocking(discover).await?, &token, since.as_deref()).await
}

#[tauri::command]
pub async fn engineering_disconnect(scope: String) -> Result<()> {
    let _guard = LOCK.lock().await;
    blocking(move || match entry(&scope)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("store"),
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_literal_loopback() {
        for bad in [
            "https://127.0.0.1:8",
            "http://localhost:8",
            "http://192.168.0.1:8",
            "http://127.1:8",
            "http://127.0.0.1",
            "http://127.0.0.1:0",
            "http://user@127.0.0.1:8",
            "http://127.0.0.1:8/",
            "http://127.0.0.1:8?q",
            "http://127.0.0.1:8#x",
        ] {
            assert!(!allowed(bad));
        }
        assert!(allowed("http://127.0.0.1:8000"));
        assert!(allowed("http://[::1]:8000"));
    }

    #[tokio::test]
    async fn refuses_redirect_large_body_and_token_echo() {
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::TcpListener,
        };
        let token = format!("orbyn_planner_{}", "a".repeat(64));
        assert!(!valid(&token.to_uppercase()));
        assert!(!valid(&token[..token.len() - 1]));
        for (status, body, reason) in [
            (302, token.clone(), "offline"),
            (401, token.clone(), "refused"),
            (200, " ".repeat(2 << 20), "invalid"),
            (200, format!(r#"{{"title":"{token}"}}"#), "invalid"),
        ] {
            let socket = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", socket.local_addr().unwrap());
            let response = format!(
                "HTTP/1.1 {status} Test\r\nLocation: {base}/other\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            );
            let server = tokio::spawn(async move {
                let (mut conn, _) = socket.accept().await.unwrap();
                let mut buf = [0; 4096];
                let n = conn.read(&mut buf).await.unwrap();
                let _ = conn.write_all(response.as_bytes()).await;
                drop(conn);
                let req = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                assert!(req.starts_with("get /api/connected/planner/progress?since="));
                assert!(!req.contains("origin:"));
                assert!(
                    tokio::time::timeout(std::time::Duration::from_millis(100), socket.accept())
                        .await
                        .is_err()
                );
            });
            let err = read(&base, &token, Some("2026-12-29T00:00:00Z"))
                .await
                .unwrap_err();
            assert!(!err.contains(&token));
            assert_eq!(err, reason);
            server.await.unwrap();
        }
    }
}
