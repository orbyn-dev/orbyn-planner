use super::{Job, Result, UNAVAILABLE, mpsc, serve};
use std::sync::Arc;
use tokio::sync::Semaphore;

#[cfg(windows)]
use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeClient, ServerOptions};
#[cfg(windows)]
fn name() -> Result<String> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut user = DefaultHasher::new();
    dirs::data_local_dir().ok_or(UNAVAILABLE)?.hash(&mut user);
    Ok(format!(r"\\.\pipe\orbyn-planner-v1-{:016x}", user.finish()))
}
#[cfg(windows)]
pub(super) async fn connect() -> Result<NamedPipeClient> {
    ClientOptions::new().open(name()?).map_err(|_| UNAVAILABLE)
}
#[cfg(windows)]
pub async fn listen(queue: mpsc::Sender<Job>) -> Result<()> {
    let name = name()?;
    let mut server = ServerOptions::new()
        .reject_remote_clients(true)
        .first_pipe_instance(true)
        .create(&name)
        .map_err(|_| UNAVAILABLE)?;
    let slots = Arc::new(Semaphore::new(16));
    loop {
        let permit = slots
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| UNAVAILABLE)?;
        server.connect().await.map_err(|_| UNAVAILABLE)?;
        let next = ServerOptions::new()
            .reject_remote_clients(true)
            .create(&name)
            .map_err(|_| UNAVAILABLE)?;
        let queue = queue.clone();
        tokio::spawn(async move {
            let _permit = permit;
            serve(server, queue).await
        });
        server = next;
    }
}

#[cfg(unix)]
fn path() -> Result<std::path::PathBuf> {
    use std::os::unix::fs::MetadataExt;
    let home = dirs::home_dir().ok_or(UNAVAILABLE)?;
    let dir = home.join(".orbyn-planner-ipc");
    let stat = dir.symlink_metadata().map_err(|_| UNAVAILABLE)?;
    if !stat.is_dir()
        || stat.mode() & 0o077 != 0
        || stat.uid() != home.metadata().map_err(|_| UNAVAILABLE)?.uid()
    {
        return Err(UNAVAILABLE);
    }
    Ok(dir.join("v1.sock"))
}
#[cfg(unix)]
pub(super) async fn connect() -> Result<tokio::net::UnixStream> {
    tokio::net::UnixStream::connect(path()?)
        .await
        .map_err(|_| UNAVAILABLE)
}
#[cfg(all(unix, feature = "packaged"))]
pub(super) async fn unlink_stopped() -> Result<()> {
    use std::os::unix::fs::FileTypeExt;
    let dir = dirs::home_dir()
        .ok_or(UNAVAILABLE)?
        .join(".orbyn-planner-ipc");
    if !dir.try_exists().map_err(|_| UNAVAILABLE)? {
        return Ok(());
    }
    let socket = path()?;
    match socket.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Ok(m) if m.file_type().is_socket() => {
            if !matches!(tokio::net::UnixStream::connect(&socket).await,Err(e) if e.kind()==std::io::ErrorKind::ConnectionRefused)
            {
                return Err(UNAVAILABLE);
            }
            std::fs::remove_file(socket).map_err(|_| UNAVAILABLE)
        }
        _ => Err(UNAVAILABLE),
    }
}

#[cfg(unix)]
pub async fn listen(queue: mpsc::Sender<Job>) -> Result<()> {
    use std::os::unix::fs::{DirBuilderExt, FileTypeExt};
    let dir = dirs::home_dir()
        .ok_or(UNAVAILABLE)?
        .join(".orbyn-planner-ipc");
    if let Err(e) = std::fs::DirBuilder::new().mode(0o700).create(dir)
        && e.kind() != std::io::ErrorKind::AlreadyExists
    {
        return Err(UNAVAILABLE);
    }
    let socket = path()?;
    if let Ok(stat) = socket.symlink_metadata() {
        if !stat.file_type().is_socket()
            || !matches!(tokio::net::UnixStream::connect(&socket).await,Err(e) if e.kind()==std::io::ErrorKind::ConnectionRefused)
        {
            return Err(UNAVAILABLE);
        }
        std::fs::remove_file(&socket).map_err(|_| UNAVAILABLE)?;
    }
    let listener = tokio::net::UnixListener::bind(socket).map_err(|_| UNAVAILABLE)?;
    let slots = Arc::new(Semaphore::new(16));
    loop {
        let permit = slots
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| UNAVAILABLE)?;
        let (stream, _) = listener.accept().await.map_err(|_| UNAVAILABLE)?;
        let queue = queue.clone();
        tokio::spawn(async move {
            let _permit = permit;
            serve(stream, queue).await
        });
    }
}
