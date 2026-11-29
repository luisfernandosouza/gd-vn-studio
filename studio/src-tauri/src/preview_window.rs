//! Preview em janela (M6-11, Preview Protocol §1.2): o Studio escolhe uma porta livre em `127.0.0.1`, gera
//! o token e abre o runtime nativo (o Godot embutido, com `runtime-preview.pck`) com `--vn-preview-port`,
//! `--vn-preview-token`, `--vn-user-dir` (quando o autor mantém os saves) e, no modo desenvolvedor,
//! `--remote-debug tcp://127.0.0.1:<porta>` (Plugin SDK §12.3). Só um processo por vez; fechar o Preview
//! ou o Studio encerra o runtime, para não deixar processo órfão.

use std::{
    env,
    fs::File,
    io::Read,
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
};

use serde::{Deserialize, Serialize};

/// Porta padrão do depurador remoto do Godot (Plugin SDK §12.3).
pub const DEFAULT_DEBUG_PORT: u16 = 6007;

#[derive(Default)]
pub struct WindowState(Mutex<Option<Child>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenOptions {
    pub root: String,
    pub keep_saves: bool,
    pub remote_debug: bool,
    pub debug_port: Option<u16>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedWindow {
    pub port: u16,
    pub token: String,
    pub pid: u32,
}

/// Argumentos do runtime nativo (PP §1.2, passo 2 e 6). Função pura, para testar sem abrir processo.
pub fn runtime_args(
    pck: &Path,
    root: &Path,
    port: u16,
    token: &str,
    keep_saves: bool,
    debug_port: Option<u16>,
) -> Vec<String> {
    let mut args = vec![
        "--main-pack".to_string(),
        pck.to_string_lossy().into_owned(),
    ];
    if let Some(debug) = debug_port {
        args.push("--remote-debug".into());
        args.push(format!("tcp://127.0.0.1:{debug}"));
    }
    // Argumentos do runtime vêm depois de `--`, para o Godot não os tomar como seus.
    args.push("--".into());
    args.push("--vn-preview-port".into());
    args.push(port.to_string());
    args.push("--vn-preview-token".into());
    args.push(token.to_string());
    if keep_saves {
        let user = root.join(".vnstudio").join("preview").join("user");
        args.push("--vn-user-dir".into());
        args.push(user.to_string_lossy().into_owned());
    }
    args
}

/// Porta livre em `127.0.0.1`: o sistema escolhe e o Studio a repassa ao runtime.
pub fn free_port() -> std::io::Result<u16> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    Ok(listener.local_addr()?.port())
}

/// Token aleatório de 32 bytes em hexadecimal (64 caracteres), lido do gerador do sistema.
pub fn new_token() -> std::io::Result<String> {
    let mut bytes = [0u8; 32];
    File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .or_else(|_| fill_random_fallback(&mut bytes))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(windows)]
fn fill_random_fallback(bytes: &mut [u8]) -> std::io::Result<()> {
    // Windows não tem /dev/urandom: usa o gerador do sistema por RandomState seeded pelo SO.
    use std::hash::{BuildHasher, Hasher};
    for chunk in bytes.chunks_mut(8) {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos() as u64)
                .unwrap_or(0),
        );
        let v = h.finish().to_le_bytes();
        chunk.copy_from_slice(&v[..chunk.len()]);
    }
    Ok(())
}

#[cfg(not(windows))]
fn fill_random_fallback(_bytes: &mut [u8]) -> std::io::Result<()> {
    Err(std::io::Error::other(
        "sem gerador de números aleatórios do sistema",
    ))
}

/// O binário do Godot embutido (`VNSTUDIO_GODOT` em desenvolvimento) e o pacote do runtime para o Preview.
pub fn locate(resource_dir: &Path) -> (PathBuf, PathBuf) {
    let godot = env::var_os("VNSTUDIO_GODOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            resource_dir
                .join("godot")
                .join(if cfg!(windows) { "godot.exe" } else { "godot" })
        });
    let pck = env::var_os("VNSTUDIO_PREVIEW_PCK")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            resource_dir
                .join("runtime-preview")
                .join("runtime-preview.pck")
        });
    (godot, pck)
}

pub fn available(resource_dir: &Path) -> bool {
    let (godot, pck) = locate(resource_dir);
    godot.is_file() && pck.is_file()
}

pub fn kill(state: &WindowState) {
    if let Some(mut child) = state.0.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

pub fn open(
    state: &WindowState,
    resource_dir: &Path,
    o: &OpenOptions,
) -> Result<OpenedWindow, String> {
    let root = Path::new(&o.root);
    if !root.join("project.json").is_file() {
        return Err(format!("{} não é a pasta de um projeto", o.root));
    }
    let (godot, pck) = locate(resource_dir);
    if !godot.is_file() || !pck.is_file() {
        return Err("o Godot embutido ou o runtime-preview.pck não estão disponíveis".into());
    }
    kill(state);
    let port = free_port().map_err(|e| e.to_string())?;
    let token = new_token().map_err(|e| e.to_string())?;
    let debug = o
        .remote_debug
        .then(|| o.debug_port.unwrap_or(DEFAULT_DEBUG_PORT));
    let child = Command::new(&godot)
        .args(runtime_args(&pck, root, port, &token, o.keep_saves, debug))
        .stdin(Stdio::null())
        .spawn()
        .map_err(|e| format!("não foi possível abrir o runtime: {e}"))?;
    let pid = child.id();
    *state.0.lock().unwrap() = Some(child);
    Ok(OpenedWindow { port, token, pid })
}

/// O processo do runtime ainda está vivo?
pub fn is_running(state: &WindowState) -> bool {
    let mut guard = state.0.lock().unwrap();
    match guard.as_mut() {
        Some(child) => match child.try_wait() {
            Ok(None) => true,
            _ => {
                *guard = None;
                false
            }
        },
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_da_janela_sem_depurador_nem_saves() {
        let a = runtime_args(
            Path::new("/r/runtime-preview.pck"),
            Path::new("/p"),
            4000,
            "ab",
            false,
            None,
        );
        assert_eq!(
            a,
            [
                "--main-pack",
                "/r/runtime-preview.pck",
                "--",
                "--vn-preview-port",
                "4000",
                "--vn-preview-token",
                "ab"
            ]
        );
    }

    #[test]
    fn args_com_depurador_e_saves() {
        let a = runtime_args(
            Path::new("r.pck"),
            Path::new("/p"),
            4000,
            "ab",
            true,
            Some(6007),
        );
        assert!(a
            .windows(2)
            .any(|w| w == ["--remote-debug", "tcp://127.0.0.1:6007"]));
        let user = Path::new("/p")
            .join(".vnstudio")
            .join("preview")
            .join("user");
        assert!(a
            .windows(2)
            .any(|w| w[0] == "--vn-user-dir" && Path::new(&w[1]) == user));
        // o depurador vem antes do `--`
        let dash = a.iter().position(|x| x == "--").unwrap();
        assert!(a.iter().position(|x| x == "--remote-debug").unwrap() < dash);
    }

    #[test]
    fn token_tem_64_hex_e_muda() {
        let (a, b) = (new_token().unwrap(), new_token().unwrap());
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn disponivel_so_com_godot_e_pck_no_layout_do_instalador() {
        // O layout que `studio/scripts/stage-preview-runtime.mjs` monta (M6-14): godot/godot e runtime-preview/runtime-preview.pck.
        if env::var_os("VNSTUDIO_GODOT").is_some() || env::var_os("VNSTUDIO_PREVIEW_PCK").is_some()
        {
            return; // em desenvolvimento as variáveis mandam
        }
        let dir = env::temp_dir().join(format!("vnstudio-res-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!available(&dir));
        let godot = if cfg!(windows) { "godot.exe" } else { "godot" };
        std::fs::create_dir_all(dir.join("godot")).unwrap();
        std::fs::write(dir.join("godot").join(godot), b"g").unwrap();
        assert!(!available(&dir), "sem o .pck a janela não abre");
        std::fs::create_dir_all(dir.join("runtime-preview")).unwrap();
        std::fs::write(
            dir.join("runtime-preview").join("runtime-preview.pck"),
            b"p",
        )
        .unwrap();
        assert!(available(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn porta_livre_e_de_usuario() {
        assert!(free_port().unwrap() > 0);
    }
}
