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

/// Onde a janela do Preview abre, em pixels físicos (F1.9, #269).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Placement {
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
}

/// Fração da área útil do monitor que a janela ocupa no máximo: sobra espaço para a barra de título.
const FIT: f64 = 0.8;

/// Resolução base usada quando `project.json` não diz outra (Data Model §2).
pub const DEFAULT_RESOLUTION: (u32, u32) = (1920, 1080);

/// Tamanho e posição da janela do Preview: a resolução do jogo, reduzida (sem distorcer) até caber em 80%
/// da área útil do monitor do Studio, e centralizada nela. Sem isto, o Godot abre a janela com a resolução
/// base (1920×1080) e, num monitor do mesmo tamanho, a barra de título fica fora da tela.
pub fn placement(work: (i32, i32, u32, u32), resolution: (u32, u32)) -> Option<Placement> {
    let (wx, wy, ww, wh) = work;
    let (rw, rh) = resolution;
    if ww == 0 || wh == 0 || rw == 0 || rh == 0 {
        return None;
    }
    let scale = (f64::from(ww) * FIT / f64::from(rw))
        .min(f64::from(wh) * FIT / f64::from(rh))
        .min(1.0);
    let width = ((f64::from(rw) * scale).floor() as u32).max(1);
    let height = ((f64::from(rh) * scale).floor() as u32).max(1);
    Some(Placement {
        width,
        height,
        x: wx + ((ww - width) / 2) as i32,
        y: wy + ((wh - height) / 2) as i32,
    })
}

/// `settings.resolution` de `project.json`, ou a resolução padrão.
pub fn project_resolution(root: &Path) -> (u32, u32) {
    let read = || -> Option<(u32, u32)> {
        let text = std::fs::read_to_string(root.join("project.json")).ok()?;
        let json: serde_json::Value = serde_json::from_str(&text).ok()?;
        let res = json.get("settings")?.get("resolution")?.as_array()?;
        let w = u32::try_from(res.first()?.as_u64()?).ok()?;
        let h = u32::try_from(res.get(1)?.as_u64()?).ok()?;
        (w > 0 && h > 0).then_some((w, h))
    };
    read().unwrap_or(DEFAULT_RESOLUTION)
}

/// Argumentos do runtime nativo (PP §1.2, passo 2 e 6). Função pura, para testar sem abrir processo.
pub fn runtime_args(
    pck: &Path,
    root: &Path,
    port: u16,
    token: &str,
    keep_saves: bool,
    debug_port: Option<u16>,
    window: Option<Placement>,
) -> Vec<String> {
    let mut args = vec![
        "--main-pack".to_string(),
        pck.to_string_lossy().into_owned(),
    ];
    if let Some(w) = window {
        args.push("--resolution".into());
        args.push(format!("{}x{}", w.width, w.height));
        args.push("--position".into());
        args.push(format!("{},{}", w.x, w.y));
    }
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

/// Abre o runtime do Preview. `work_area` é a área útil (x, y, largura, altura em pixels físicos) do
/// monitor onde está o Studio; sem ela, o Godot escolhe tamanho e posição.
pub fn open(
    state: &WindowState,
    resource_dir: &Path,
    o: &OpenOptions,
    work_area: Option<(i32, i32, u32, u32)>,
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
    let window = work_area.and_then(|work| placement(work, project_resolution(root)));
    let child = Command::new(&godot)
        .args(runtime_args(
            &pck,
            root,
            port,
            &token,
            o.keep_saves,
            debug,
            window,
        ))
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

/// Extensões que o Godot precisa importar antes de entrarem no pacote.
const IMPORTED: [&str; 11] = [
    "png", "jpg", "jpeg", "webp", "svg", "ogg", "mp3", "wav", "ttf", "otf", "glb",
];

fn has_importable(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|e| {
        let path = e.path();
        if path.is_dir() {
            return has_importable(&path);
        }
        path.extension()
            .and_then(|x| x.to_str())
            .is_some_and(|x| IMPORTED.contains(&x.to_ascii_lowercase().as_str()))
    })
}

/// Nomes vindos da página: só letras minúsculas, dígitos, `_` e o `-` do hash, para não sair da pasta.
fn safe_name(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

/// Empacota `.vnstudio/preview/plugins/<name>/` em `<name>.pck`, com o Godot embutido em modo headless
/// (PP §1.3). `pack_plugin.gd` é gravado pelo Studio na mesma pasta. A cópia é apagada no fim.
pub fn pack_plugin(godot: &Path, root: &Path, name: &str, namespace: &str) -> Result<(), String> {
    if !safe_name(name) || !safe_name(namespace) {
        return Err("nome de plugin inválido".into());
    }
    if !godot.is_file() {
        return Err("o Godot embutido não está disponível".into());
    }
    let base = root.join(".vnstudio").join("preview").join("plugins");
    let copy = base.join(name);
    std::fs::write(copy.join("project.godot"), "config_version=5\n").map_err(|e| e.to_string())?;
    let run = |args: &[&std::ffi::OsStr]| -> Result<(), String> {
        let out = Command::new(godot)
            .arg("--headless")
            .arg("--path")
            .arg(&copy)
            .args(args)
            .stdin(Stdio::null())
            .output()
            .map_err(|e| format!("não foi possível rodar o Godot: {e}"))?;
        if out.status.success() {
            return Ok(());
        }
        Err(format!(
            "o Godot falhou ao empacotar {namespace}: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    };
    if has_importable(&copy) {
        run(&["--import".as_ref()])?;
    }
    let script = base.join("pack_plugin.gd");
    let partial = base.join(format!("{name}.partial.pck"));
    run(&[
        "--script".as_ref(),
        script.as_os_str(),
        "--".as_ref(),
        "--ns".as_ref(),
        namespace.as_ref(),
        "--out".as_ref(),
        partial.as_os_str(),
    ])?;
    std::fs::rename(&partial, base.join(format!("{name}.pck"))).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(&copy);
    Ok(())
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
            None,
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
    fn janela_cabe_no_monitor_e_fica_centralizada() {
        // Monitor 1920×1080 com barra de tarefas de 40 px: 1920×1080 não cabe; vira 16:9 em 80% da área útil.
        let p = placement((0, 0, 1920, 1040), (1920, 1080)).unwrap();
        assert_eq!((p.width, p.height), (1479, 832));
        assert_eq!((p.x, p.y), (220, 104));
        assert!(p.y > 0, "a barra de título fica dentro da tela");
        // Monitor à esquerda do principal (coordenadas negativas) e jogo pequeno: não amplia.
        let p = placement((-2560, 0, 2560, 1400), (1280, 720)).unwrap();
        assert_eq!((p.width, p.height), (1280, 720));
        assert_eq!((p.x, p.y), (-1920, 340));
        // Jogo vertical num monitor deitado.
        let p = placement((0, 0, 1920, 1080), (1080, 1920)).unwrap();
        assert_eq!(p.height, 864);
        assert!(p.width < p.height);
        assert!(placement((0, 0, 0, 0), (1920, 1080)).is_none());
    }

    #[test]
    fn args_com_tamanho_e_posicao_antes_do_separador() {
        let w = Placement {
            width: 1479,
            height: 832,
            x: 220,
            y: 104,
        };
        let a = runtime_args(
            Path::new("r.pck"),
            Path::new("/p"),
            4000,
            "ab",
            false,
            None,
            Some(w),
        );
        assert!(a.windows(2).any(|x| x == ["--resolution", "1479x832"]));
        assert!(a.windows(2).any(|x| x == ["--position", "220,104"]));
        let dash = a.iter().position(|x| x == "--").unwrap();
        assert!(a.iter().position(|x| x == "--position").unwrap() < dash);
    }

    #[test]
    fn resolucao_do_projeto_ou_padrao() {
        let dir = env::temp_dir().join(format!("vnstudio-res-proj-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(project_resolution(&dir), DEFAULT_RESOLUTION);
        std::fs::write(
            dir.join("project.json"),
            r#"{"settings":{"resolution":[1280,720]}}"#,
        )
        .unwrap();
        assert_eq!(project_resolution(&dir), (1280, 720));
        let _ = std::fs::remove_dir_all(&dir);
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
