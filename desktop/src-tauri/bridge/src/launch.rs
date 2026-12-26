//! One-use, per-process launch capabilities. Only show, account management and disable are representable.
//! Nothing from the launcher becomes a URL, argument, script or editor request.
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Action {
    Show,
    Disable,
    Account,
}

pub fn directory(root: &Path) -> io::Result<PathBuf> {
    let dir = root.join("owner-launch");
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut private = builder;
        private.mode(0o700);
        private
    };
    if let Err(e) = builder.create(&dir)
        && e.kind() != io::ErrorKind::AlreadyExists
    {
        return Err(e);
    }
    let meta = dir.symlink_metadata()?;
    if !meta.is_dir() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.uid() != root.metadata()?.uid() || meta.mode() & 0o077 != 0 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Inherit the user's LocalAppData ACL. Refuse junctions and other reparse points.
        if meta.file_attributes() & 0x400 != 0 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    Ok(dir)
}
pub fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(bytes)
}
pub fn read<const N: usize>(path: &Path) -> io::Result<[u8; N]> {
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || meta.len() != N as u64 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut data = [0; N];
    File::open(path)?.read_exact(&mut data)?;
    Ok(data)
}
pub fn forward(root: &Path, action: Action) -> io::Result<()> {
    let dir = directory(root)?;
    let token = read::<112>(&dir.join("ticket"))?;
    let path = dir.join(format!("pending-{:032x}", rand::random::<u128>()));
    let mut proof = [0; 48];
    let start = match action {
        Action::Show => 0,
        Action::Disable => 32,
        Action::Account => 64,
    };
    proof[..32].copy_from_slice(&token[start..start + 32]);
    rand::fill(&mut proof[32..]);
    write_new(&path, &proof)?;
    // Atomically publish the complete proof without replacing a competing launch.
    let publish = fs::hard_link(&path, dir.join("request"));
    fs::remove_file(path)?;
    publish?;
    for _ in 0..100 {
        std::thread::sleep(std::time::Duration::from_millis(50));
        if let Ok(next) = read::<112>(&dir.join("ticket"))
            && next != token
        {
            return if next[96..] == proof[32..] {
                Ok(())
            } else {
                Err(io::ErrorKind::Interrupted.into())
            };
        }
    }
    Err(io::ErrorKind::TimedOut.into())
}
