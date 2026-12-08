use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::Duration,
};

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Connection {
    pub url: String,
    pub token: String,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pid: u32,
}

#[tauri::command]
pub fn get_server_connection(state: tauri::State<'_, Connection>) -> Connection {
    state.inner().clone()
}

fn node_binary(root: &Path) -> PathBuf {
    let suffix = if cfg!(windows) { ".exe" } else { "" };
    let names = [
        format!("gitty-node{suffix}"),
        format!("gitty-node-{}{suffix}", env!("GITTY_TARGET")),
    ];
    let mut dirs = vec![root.to_path_buf(), root.join("src-tauri/binaries")];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            dirs.push(dir.to_path_buf());
            if let Some(parent) = dir.parent() {
                dirs.extend([
                    parent.join("Resources"),
                    parent.join("lib/Gitty"),
                    parent.join("lib/gitty"),
                ]);
            }
        }
    }
    for dir in dirs {
        for name in &names {
            let path = dir.join(name);
            if path.is_file() {
                return path;
            }
        }
    }
    #[cfg(windows)]
    for (var, rest) in [
        ("ProgramFiles", "nodejs/node.exe"),
        ("LOCALAPPDATA", "Programs/nodejs/node.exe"),
    ] {
        if let Some(base) = std::env::var_os(var) {
            let path = PathBuf::from(base).join(rest);
            if path.is_file() {
                return path;
            }
        }
    }
    #[cfg(not(windows))]
    for path in [
        "/opt/homebrew/bin/node",
        "/usr/local/bin/node",
        "/usr/bin/node",
    ] {
        if Path::new(path).is_file() {
            return PathBuf::from(path);
        }
    }
    PathBuf::from("node")
}

pub fn spawn(
    root: Option<PathBuf>,
    data_dir: Option<PathBuf>,
    last_repo: Option<String>,
) -> (Option<Child>, Connection) {
    match start(root, data_dir, last_repo) {
        Ok((child, connection)) => (Some(child), connection),
        Err(error) => (
            None,
            Connection {
                error: Some(error),
                ..Default::default()
            },
        ),
    }
}

fn start(
    root: Option<PathBuf>,
    data_dir: Option<PathBuf>,
    last_repo: Option<String>,
) -> Result<(Child, Connection), String> {
    let root = root.ok_or("Application resources are missing. Please reinstall Gitty.")?;
    let data_dir = data_dir.ok_or("Cannot locate the user data directory.")?;
    fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    let ready = data_dir.join(format!("server-{}.json", std::process::id()));
    let _ = fs::remove_file(&ready);
    let log_path = data_dir.join("server.log");
    let log = fs::File::create(&log_path).map_err(|e| e.to_string())?;
    let mut cmd = Command::new(node_binary(&root));
    cmd.arg(root.join("server.mjs"))
        .current_dir(&root)
        .env("GITTY_DATA_DIR", &data_dir)
        .env("PORT", "0")
        .env("GITTY_READY_FILE", &ready)
        .env("GITTY_PARENT_PID", std::process::id().to_string())
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log);
    if let Some(repo) = last_repo {
        cmd.arg(format!("--repo={repo}"));
    }
    #[cfg(target_os = "macos")]
    cmd.env(
        "PATH",
        format!(
            "/opt/homebrew/bin:/usr/local/bin:{}",
            std::env::var("PATH").unwrap_or_default()
        ),
    );
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| {
        format!(
            "Cannot start the bundled Node runtime: {e}. Log: {}",
            log_path.display()
        )
    })?;
    for _ in 0..100 {
        if let Ok(raw) = fs::read_to_string(&ready) {
            if let Ok(connection) = serde_json::from_str::<Connection>(&raw) {
                if connection.pid == child.id()
                    && connection.url.starts_with("http://127.0.0.1:")
                    && connection.token.len() == 64
                {
                    let _ = fs::remove_file(&ready);
                    return Ok((child, connection));
                }
            }
        }
        if let Ok(Some(status)) = child.try_wait() {
            let _ = fs::remove_file(&ready);
            return Err(format!(
                "Local service exited ({status}). Log: {}",
                log_path.display()
            ));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
    let _ = child.wait();
    let _ = fs::remove_file(&ready);
    Err(format!(
        "Local service startup timed out. Log: {}",
        log_path.display()
    ))
}
