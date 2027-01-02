//! Dev-only peer pair. Never opens the installed endpoint or the operating-system credential store.
use super::*;

#[cfg(windows)]
async fn pair() -> (
    impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
    impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
) {
    use tokio::net::windows::named_pipe::{ClientOptions, ServerOptions};
    let id = rand::random::<u128>();
    let name = format!(r"\\.\pipe\planner-fixture-{id:x}");
    let server = ServerOptions::new()
        .first_pipe_instance(true)
        .reject_remote_clients(true)
        .create(&name)
        .unwrap();
    let client = ClientOptions::new().open(&name).unwrap();
    server.connect().await.unwrap();
    (server, client)
}
#[cfg(unix)]
async fn pair() -> (
    impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
    impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
) {
    tokio::net::UnixStream::pair().unwrap()
}

#[derive(Clone)]
pub struct Peer {
    pub queue: mpsc::Sender<Job>,
    pub native: bool,
}

pub async fn call(peer: Peer, action: &str, args: Value) -> Result<Value> {
    let queue = peer.queue;
    if queue.is_closed() {
        return Err(UNAVAILABLE);
    }
    if peer.native {
        let (server, client) = pair().await;
        roundtrip(server, client, queue, action, args).await
    } else {
        let (server, client) = tokio::io::duplex(65536);
        roundtrip(server, client, queue, action, args).await
    }
}

async fn roundtrip(
    server: impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
    client: impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
    queue: mpsc::Sender<Job>,
    action: &str,
    args: Value,
) -> Result<Value> {
    let key = rand::random();
    let cred = || Credential {
        key,
        profile: "device".into(),
        grant: "fixture".into(),
        expires: u64::MAX,
        pending: action == "pair",
    };
    let mut client_credential = cred();
    if action == "bad-key" {
        client_credential.key = rand::random()
    }
    // A detached server must observe EOF itself if an MCP call is cancelled.
    let host = tokio::spawn(handle(server, std::future::ready(Ok(cred())), queue));
    let received = exchange(
        client,
        &client_credential,
        Request {
            release: super::release(),
            version: 1,
            action: action.into(),
            args,
        },
    )
    .await;
    host.await.unwrap()?;
    received
}

/// Only built by the test-fixtures feature. Both sides use the production
/// challenge, frame authentication, release and action checks over the supplied stream.
fn disposable(key: [u8; 32]) -> Credential {
    Credential {
        key,
        profile: "device".into(),
        grant: "fixture".into(),
        expires: u64::MAX,
        pending: false,
    }
}

pub async fn client(
    stream: impl AsyncRead + AsyncWrite + Unpin,
    key: [u8; 32],
    action: &str,
    args: Value,
) -> Result<Value> {
    timeout(
        WAIT,
        exchange(
            stream,
            &disposable(key),
            Request {
                release: super::release(),
                version: 1,
                action: action.into(),
                args,
            },
        ),
    )
    .await
    .map_err(|_| UNAVAILABLE)?
}

pub async fn server(
    stream: impl AsyncRead + AsyncWrite + Unpin,
    key: [u8; 32],
    queue: mpsc::Sender<Job>,
) -> Result<()> {
    timeout(
        WAIT,
        handle(stream, std::future::ready(Ok(disposable(key))), queue),
    )
    .await
    .map_err(|_| UNAVAILABLE)?
}
