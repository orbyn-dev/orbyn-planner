//! Cross-application fixture only. The harness gives both children an opaque
//! random endpoint ID, a per-test synthetic key and a port (0 for native IPC)
//! over private stdin before stdio starts. No desktop settings or keyring.
#[path = "../src/main.rs"]
#[allow(dead_code)]
mod server;

use planner_bridge::{Job, fixture};
use rmcp::ServiceExt;
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    process::{Child, ChildStdout, Command, Stdio},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::mpsc,
};

const OFF: &str = "planner_unavailable";
struct TestBridge {
    id: u128,
    key: [u8; 32],
    port: u16,
}

#[cfg(windows)]
fn name(id: u128) -> String {
    format!(r"\\.\pipe\planner-cross-app-{id:032x}")
}
#[cfg(unix)]
fn dir(id: u128) -> std::path::PathBuf {
    // macOS TMPDIR can exceed sockaddr_un's 104 bytes with the random suffix.
    // The listener exclusively creates this random directory with mode 0700.
    #[cfg(target_os = "macos")]
    let root = std::path::PathBuf::from("/private/tmp");
    #[cfg(not(target_os = "macos"))]
    let root = std::env::temp_dir();
    root.join(format!("p-{id:032x}"))
}

impl server::Dispatch for TestBridge {
    async fn dispatch(&self, action: &str, args: Value) -> Result<Value, &'static str> {
        if self.port != 0 {
            let stream = TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, self.port))
                .await
                .map_err(|_| OFF)?;
            return fixture::client(stream, self.key, action, args).await;
        }
        #[cfg(windows)]
        let stream = tokio::net::windows::named_pipe::ClientOptions::new()
            .open(name(self.id))
            .map_err(|e| {
                eprintln!("fixture pipe open failed: {:?}", e.raw_os_error());
                OFF
            })?;
        #[cfg(unix)]
        let stream = tokio::net::UnixStream::connect(dir(self.id).join("ipc"))
            .await
            .map_err(|_| OFF)?;
        fixture::client(stream, self.key, action, args).await
    }
}

fn accept(
    stream: impl tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
    key: [u8; 32],
    tx: &mpsc::Sender<Job>,
) {
    let queue = tx.clone();
    tokio::spawn(async move {
        // Invalid authentication closes only that connection.
        if let Err(code) = fixture::server(stream, key, queue).await {
            eprintln!("fixture bridge rejected connection: {code}");
        }
    });
}

#[cfg(windows)]
fn native(
    id: u128,
    key: [u8; 32],
    tx: mpsc::Sender<Job>,
) -> io::Result<tokio::task::JoinHandle<()>> {
    use tokio::net::windows::named_pipe::ServerOptions;
    let make = move |first| {
        ServerOptions::new()
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .create(name(id))
    };
    let mut pipe = make(true)?;
    Ok(tokio::spawn(async move {
        loop {
            pipe.connect().await.unwrap();
            let connected = std::mem::replace(&mut pipe, make(false).unwrap());
            accept(connected, key, &tx);
        }
    }))
}
#[cfg(unix)]
fn native(
    id: u128,
    key: [u8; 32],
    tx: mpsc::Sender<Job>,
) -> io::Result<tokio::task::JoinHandle<()>> {
    use std::os::unix::fs::DirBuilderExt;
    std::fs::DirBuilder::new().mode(0o700).create(dir(id))?;
    let socket = tokio::net::UnixListener::bind(dir(id).join("ipc"))?;
    Ok(tokio::spawn(async move {
        while let Ok((stream, _)) = socket.accept().await {
            accept(stream, key, &tx);
        }
    }))
}

struct Web {
    process: Child,
    output: BufReader<ChildStdout>,
}
impl Web {
    fn request(&mut self, req: Value) -> Value {
        writeln!(self.process.stdin.as_mut().unwrap(), "{req}").unwrap();
        let mut line = String::new();
        self.output.read_line(&mut line).unwrap();
        serde_json::from_str(&line).expect("fixture owner disconnected")
    }
}

async fn owner(test: TestBridge, loopback: bool) -> io::Result<()> {
    let (tx, mut rx) = mpsc::channel::<Job>(4);
    let (listener, port) = if loopback {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).await?;
        let port = listener.local_addr()?.port();
        (
            tokio::spawn(async move {
                while let Ok((stream, _)) = listener.accept().await {
                    accept(stream, test.key, &tx);
                }
            }),
            port,
        )
    } else {
        (native(test.id, test.key, tx)?, 0)
    };
    let mut process = Command::new("node")
        .args([
            "--experimental-transform-types",
            "scripts/bridge-fixture.mjs",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let output = BufReader::new(process.stdout.take().unwrap());
    let web = Arc::new(Mutex::new(Web { process, output }));
    let control = |action: &str, args: Value| json!({"version":1,"profile":"device","grant":"fixture","action":action,"args":args});
    let expires = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis()
        + 600_000;
    let mut ready = web.lock().unwrap().request(control(
        "pair",
        json!({"expires":expires,"lists":["inbox"],"calendars":[],"write":true}),
    ));
    ready["port"] = json!(port);
    let worker = web.clone();
    let thread = std::thread::spawn(move || {
        while let Some(job) = rx.blocking_recv() {
            let result = worker.lock().unwrap().request(json!(job.call));
            let _ = job.reply.send(result);
        }
    });
    println!("{ready}");
    for line in io::stdin().lock().lines() {
        let op = line?;
        let request = match op.as_str() {
            "snapshot" | "complete" => json!({"fixture":op}),
            "revoke" => control("revoke", json!({})),
            _ => panic!("unknown fixture operation"),
        };
        println!("{}", web.lock().unwrap().request(request));
    }
    listener.abort();
    let _ = listener.await;
    #[cfg(unix)]
    if !loopback {
        std::fs::remove_file(dir(test.id).join("ipc"))?;
        std::fs::remove_dir(dir(test.id))?;
    }
    thread.join().unwrap();
    let mut web = web.lock().unwrap();
    drop(web.process.stdin.take());
    assert!(web.process.wait()?.success());
    Ok(())
}

#[tokio::main(worker_threads = 2)]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut bytes = [0; 50];
    io::stdin().read_exact(&mut bytes)?;
    let test = TestBridge {
        id: u128::from_be_bytes(bytes[..16].try_into()?),
        key: bytes[16..48].try_into()?,
        port: u16::from_be_bytes(bytes[48..].try_into()?),
    };
    match std::env::args().nth(1).as_deref() {
        Some("fixture-owner") => owner(test, false).await?,
        Some("fixture-loopback") => owner(test, true).await?,
        None => {
            server::Planner(test)
                .serve(rmcp::transport::stdio())
                .await?
                .waiting()
                .await?;
        }
        _ => return Err("unknown fixture mode".into()),
    }
    Ok(())
}

#[cfg(all(test, target_os = "macos"))]
#[tokio::test]
async fn macos_fixture_accepts_a_native_socket() {
    let id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let (tx, _rx) = mpsc::channel(1);
    let listener = native(id, [0; 32], tx).unwrap();
    let path = dir(id).join("ipc");
    let connection = tokio::net::UnixStream::connect(&path).await;
    listener.abort();
    std::fs::remove_file(path).unwrap();
    std::fs::remove_dir(dir(id)).unwrap();
    connection.unwrap();
}
