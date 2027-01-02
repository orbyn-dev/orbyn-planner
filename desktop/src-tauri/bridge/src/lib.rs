//! One encrypted request per local connection. No keys go to the webview.
use chacha20poly1305::{
    KeyInit, XChaCha20Poly1305,
    aead::{Aead, Payload},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    sync::{mpsc, oneshot},
    time::timeout,
};
use zeroize::{Zeroize, Zeroizing};

mod endpoint;
pub mod launch;
#[cfg(feature = "packaged")]
pub mod package;

fn release() -> Option<String> {
    #[cfg(feature = "packaged")]
    {
        Some(package::CONTRACT.into())
    }
    #[cfg(not(feature = "packaged"))]
    {
        None
    }
}
#[cfg(feature = "test-fixtures")]
pub mod fixture;
pub use endpoint::listen;

const LIMIT: usize = 1_048_576;
const WAIT: Duration = Duration::from_secs(20);
const UNAVAILABLE: &str = "planner_unavailable";
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Serialize, Deserialize)]
struct Credential {
    key: [u8; 32],
    grant: String,
    profile: String,
    expires: u64,
    pending: bool,
}
impl Drop for Credential {
    fn drop(&mut self) {
        self.key.zeroize()
    }
}

fn vault() -> Result<keyring::Entry> {
    keyring::Entry::new("dev.orbyn.planner.mcp.v1", "local").map_err(|_| "vault_unavailable")
}
fn load() -> Result<Credential> {
    let secret = Zeroizing::new(vault()?.get_secret().map_err(|e| match e {
        keyring::Error::NoEntry => "grant_revoked",
        _ => "vault_unavailable",
    })?);
    serde_json::from_slice(&secret).map_err(|_| "invalid_grant")
}
fn save(cred: &Credential) -> Result<()> {
    let bytes = Zeroizing::new(serde_json::to_vec(cred).map_err(|_| "invalid_grant")?);
    vault()?.set_secret(&bytes).map_err(|_| "vault_unavailable")
}
fn now() -> Result<u64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "invalid_clock")?
        .as_millis() as u64)
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Request {
    version: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    release: Option<String>,
    action: String,
    args: Value,
}

#[derive(Serialize)]
pub struct Call {
    version: u8,
    profile: String,
    grant: String,
    action: String,
    args: Value,
}
pub struct Job {
    pub call: Call,
    pub reply: oneshot::Sender<Value>,
}

async fn send(
    stream: &mut (impl AsyncWrite + Unpin),
    key: &[u8; 32],
    aad: &[u8],
    body: &impl Serialize,
) -> Result<()> {
    let nonce = rand::random::<[u8; 24]>();
    let bytes = serde_json::to_vec(body).map_err(|_| "invalid_input")?;
    let encrypted = XChaCha20Poly1305::new(key.into())
        .encrypt(&nonce.into(), Payload { msg: &bytes, aad })
        .map_err(|_| "authentication_failed")?;
    if encrypted.len() > LIMIT {
        return Err("message_too_large");
    }
    stream.write_all(&nonce).await.map_err(|_| UNAVAILABLE)?;
    stream
        .write_u32(encrypted.len() as u32)
        .await
        .map_err(|_| UNAVAILABLE)?;
    stream
        .write_all(&encrypted)
        .await
        .map_err(|_| UNAVAILABLE)?;
    stream.flush().await.map_err(|_| UNAVAILABLE)
}

async fn receive<T: serde::de::DeserializeOwned>(
    stream: &mut (impl AsyncRead + Unpin),
    key: &[u8; 32],
    aad: &[u8],
) -> Result<T> {
    let mut nonce = [0; 24];
    stream
        .read_exact(&mut nonce)
        .await
        .map_err(|_| UNAVAILABLE)?;
    let len = stream.read_u32().await.map_err(|_| UNAVAILABLE)? as usize;
    if !(16..=LIMIT).contains(&len) {
        return Err("invalid_frame");
    }
    let mut data = vec![0; len];
    stream
        .read_exact(&mut data)
        .await
        .map_err(|_| UNAVAILABLE)?;
    let bytes = XChaCha20Poly1305::new(key.into())
        .decrypt(&nonce.into(), Payload { msg: &data, aad })
        .map_err(|_| "authentication_failed")?;
    serde_json::from_slice(&bytes).map_err(|_| "invalid_frame")
}

// Both peers contribute fresh randomness. Direction and version are authenticated too.
async fn exchange(
    mut socket: impl AsyncRead + AsyncWrite + Unpin,
    cred: &Credential,
    request: Request,
) -> Result<Value> {
    let mut context = [0; 50];
    socket
        .read_exact(&mut context[..24])
        .await
        .map_err(|_| UNAVAILABLE)?;
    context[24..48].copy_from_slice(&rand::random::<[u8; 24]>());
    socket
        .write_all(&context[24..48])
        .await
        .map_err(|_| UNAVAILABLE)?;
    context[48] = 1;
    send(&mut socket, &cred.key, &context, &request).await?;
    context[49] = 1;
    receive(&mut socket, &cred.key, &context).await
}

async fn handle(
    mut socket: impl AsyncRead + AsyncWrite + Unpin,
    credential: impl Future<Output = Result<Credential>>,
    queue: mpsc::Sender<Job>,
) -> Result<()> {
    let mut context = [0; 50];
    context[..24].copy_from_slice(&rand::random::<[u8; 24]>());
    socket
        .write_all(&context[..24])
        .await
        .map_err(|_| UNAVAILABLE)?;
    socket
        .read_exact(&mut context[24..48])
        .await
        .map_err(|_| UNAVAILABLE)?;
    context[48] = 1;
    let cred = credential.await?;
    let req: Request = receive(&mut socket, &cred.key, &context).await?;
    let value = if req.version != 1 || req.release != release() {
        json!({"error":"unsupported_version"})
    } else if cred.expires <= now()? && req.action != "revoke" {
        json!({"error":"grant_expired"})
    } else if cred.pending != (req.action == "pair")
        || !matches!(
            req.action.as_str(),
            "pair"
                | "revoke"
                | "task.get"
                | "task.search"
                | "task.create"
                | "checklist.complete"
                | "checklist.rename"
                | "reminder.set"
                | "reminder.status"
                | "reminder.snooze"
                | "reminder.dismiss"
                | "organization.get"
                | "progress.get"
                | "task.edit"
                | "task.complete"
                | "task.duplicate"
                | "task.trash"
                | "task.restore"
                | "task.repeat"
                | "checklist.change"
                | "list.save"
                | "project.save"
                | "section.edit"
                | "event.create"
                | "event.get"
                | "event.reschedule"
                | "plan.preview"
                | "plan.apply"
        )
    {
        json!({"error":"scope_denied"})
    } else {
        let (reply, rx) = oneshot::channel();
        let call = Call {
            version: 1,
            profile: cred.profile.clone(),
            grant: cred.grant.clone(),
            action: req.action,
            args: req.args,
        };
        queue
            .try_send(Job { call, reply })
            .map_err(|_| UNAVAILABLE)?;
        tokio::select! {
            _=socket.read_u8()=>return Err("cancelled"),
            result=rx=>result.unwrap_or_else(|_|json!({"error":"planner_unavailable"})),
        }
    };
    context[49] = 1;
    send(&mut socket, &cred.key, &context, &value).await?;
    // Closing the Windows server handle can discard unread reply bytes. The client
    // closes after reading the frame. The outer deadline bounds a misbehaving peer.
    let _ = socket.read_u8().await;
    Ok(())
}

async fn serve(socket: impl AsyncRead + AsyncWrite + Unpin, queue: mpsc::Sender<Job>) {
    let _ = timeout(WAIT, async {
        let credential = async {
            tokio::task::spawn_blocking(load)
                .await
                .map_err(|_| UNAVAILABLE)?
        };
        handle(socket, credential, queue).await
    })
    .await;
}

pub async fn call(action: &str, args: Value) -> Result<Value> {
    timeout(WAIT, async {
        let socket = endpoint::connect().await?;
        let cred = tokio::task::spawn_blocking(load)
            .await
            .map_err(|_| "vault_unavailable")??;
        if cred.expires <= now()? && action != "revoke" {
            return Err("grant_expired");
        }
        exchange(
            socket,
            &cred,
            Request {
                release: release(),
                version: 1,
                action: action.into(),
                args,
            },
        )
        .await
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

/// Only the explicit terminal control mode may change the local credential.
pub async fn control(mode: &str) -> Result<()> {
    use std::io::{IsTerminal, Write, stderr, stdin};
    if !stdin().is_terminal() || !stderr().is_terminal() {
        return Err("terminal_required");
    }
    if mode == "revoke" {
        if matches!(load(), Err("grant_revoked")) {
            return Ok(());
        }
        let result = call("revoke", json!({})).await;
        vault()?
            .delete_credential()
            .map_err(|_| "vault_unavailable")?;
        return match result {
            Ok(v) if v["revoked"] == true => Ok(()),
            _ => Err("credential_removed_without_host_ack"),
        };
    }
    fn ask(label: &str) -> Result<String> {
        eprint!("{label}: ");
        stderr().flush().map_err(|_| "terminal_required")?;
        let mut line = String::new();
        stdin()
            .read_line(&mut line)
            .map_err(|_| "terminal_required")?;
        Ok(line.trim().to_owned())
    }
    if mode != "pair" {
        return Err("invalid_mode");
    }
    let profile = ask("Open Planner account ID or device")?;
    let split = |s: String| {
        s.split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect::<Vec<_>>()
    };
    let lists = split(ask("Readable list IDs, comma separated")?);
    let calendars = split(ask(
        "Local calendars for event reads (and event writes if write access is selected), IDs comma separated or empty",
    )?);
    let projects = split(ask("Project IDs, comma separated or empty")?);
    let tags = split(ask("Tag IDs, comma separated or empty")?);
    let write = match ask("Access (read or write, both include reading tasks)")?.as_str() {
        "read" => false,
        "write" => true,
        _ => return Err("invalid_input"),
    };
    let create = write
        && match ask(
            "Allow creating lists and projects and adding those new IDs to this grant? (yes/no)",
        )?
        .as_str()
        {
            "yes" => true,
            "no" => false,
            _ => return Err("invalid_input"),
        };
    if profile.is_empty()
        || lists.is_empty()
        || ask("Type PAIR to grant this local connector access for 24 hours")? != "PAIR"
    {
        return Err("cancelled");
    }
    match vault()?.get_secret() {
        Ok(mut bytes) => {
            bytes.zeroize();
            return Err("revoke_first");
        }
        Err(keyring::Error::NoEntry) => {}
        Err(_) => return Err("vault_unavailable"),
    }
    let expires = now()? + 86_400_000;
    let mut cred = Credential {
        profile,
        key: rand::random(),
        grant: format!("{:032x}", rand::random::<u128>()),
        expires,
        pending: true,
    };
    save(&cred)?;
    match call(
        "pair",
        json!({"lists":lists,"calendars":calendars,"calendar_access":!calendars.is_empty(),"projects":projects,"tags":tags,"create":create,"write":write,"expires":expires}),
    )
    .await
    {
        Ok(v) if v["paired"] == true => {
            cred.pending = false;
            save(&cred)
        }
        other => {
            vault()?
                .delete_credential()
                .map_err(|_| "vault_unavailable")?;
            Err(other.err().unwrap_or("pairing_refused"))
        }
    }
}
