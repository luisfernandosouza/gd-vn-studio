//! Comandos nativos do assistente de exportação (M7-06; Req §7.1): rodam `vnstudio build` (o mesmo motor da
//! CLI, BS §1 princípio 5), mostram o andamento e abrem a pasta da entrega.
//!
//! A CLI vem de `VNSTUDIO_CLI` (caminho do `vnstudio` ou do `vnstudio.js`, que roda no Node), do motor embutido no
//! instalador (`embedded`: Node, CLI, Godot e templates, tudo sem internet, M8-03) ou do `vnstudio` no PATH.

use serde::{Deserialize, Serialize};
use std::{
    env,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tauri::{Emitter, Manager};

use crate::embedded;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildRequest {
    pub project_root: String,
    pub platforms: Vec<String>,
    pub out_dir: String,
    pub edition: String,
    pub new_save_key: bool,
    /// Pasta dos templates compilados com a chave do PCK (Preferências da máquina, BS §8.4).
    #[serde(default)]
    pub pck_templates: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct CliRun {
    pub code: i32,
    pub result_path: String,
}

/// Argumentos de `vnstudio build` para o pedido. `result` é o arquivo de `--result-json`.
pub fn build_args(req: &BuildRequest, result: &Path) -> Vec<String> {
    let mut args = vec![
        "build".to_string(),
        embedded::strip_verbatim(&req.project_root),
        "--platform".to_string(),
        req.platforms.join(","),
        "--out".to_string(),
        embedded::strip_verbatim(&req.out_dir),
        "--edition".to_string(),
        req.edition.clone(),
        "--result-json".to_string(),
        embedded::strip_verbatim(&result.to_string_lossy()),
    ];
    if req.new_save_key {
        args.push("--new-save-key".to_string());
    }
    if let Some(dir) = req.pck_templates.as_ref().filter(|d| !d.is_empty()) {
        args.push("--pck-templates".to_string());
        args.push(embedded::strip_verbatim(dir));
    }
    args
}

/// `VNSTUDIO_CLI` ganha do embutido, para desenvolver contra outra CLI. A versão do Studio vai no ambiente, para o
/// `build-manifest.json` (`tools.studio`).
fn cli_command(engine: Option<&embedded::Engine>) -> Command {
    let mut cmd = cli_program(engine);
    cmd.env("VNSTUDIO_STUDIO_VERSION", env!("CARGO_PKG_VERSION"));
    cmd
}

fn cli_program(engine: Option<&embedded::Engine>) -> Command {
    match env::var_os("VNSTUDIO_CLI") {
        Some(path) => {
            let path = PathBuf::from(path);
            if path.extension().is_some_and(|e| e == "js" || e == "mjs") {
                let mut cmd = Command::new("node");
                cmd.arg(path);
                cmd
            } else {
                Command::new(path)
            }
        }
        None => match engine {
            Some(e) => {
                let mut cmd = Command::new(&e.node);
                cmd.arg(&e.cli);
                if let Some(specs) = &e.specs {
                    cmd.env("VNSTUDIO_SPECS", specs);
                }
                cmd
            }
            None => Command::new("vnstudio"),
        },
    }
}

/// `--godot` com o Godot embutido, quando não há `VNSTUDIO_CLI` nem `VNSTUDIO_GODOT` apontando outro.
fn godot_args(engine: Option<&embedded::Engine>) -> Vec<String> {
    if env::var_os("VNSTUDIO_CLI").is_some() || env::var_os("VNSTUDIO_GODOT").is_some() {
        return Vec::new();
    }
    match engine.and_then(|e| e.godot.as_ref()) {
        Some(godot) => vec![
            "--godot".to_string(),
            embedded::strip_verbatim(&godot.to_string_lossy()),
        ],
        None => Vec::new(),
    }
}

#[tauri::command]
pub async fn export_run_build(
    app: tauri::AppHandle,
    request: BuildRequest,
) -> Result<CliRun, String> {
    let result = env::temp_dir().join(format!("vnstudio-build-{}.json", std::process::id()));
    let _ = std::fs::remove_file(&result);
    let resources = app
        .path()
        .resource_dir()
        .map(|d| embedded::simplify_path(&d))
        .unwrap_or_else(|_| PathBuf::from("."));
    let engine = embedded::locate_engine(&resources, cfg!(windows));
    if engine.is_some() {
        // Os templates de exportação vêm no instalador: o Godot os acha na pasta de dados dele, sem internet.
        if let Some(root) = embedded::current_templates_root() {
            embedded::install_templates(&resources.join("export-templates"), &root)
                .map_err(|e| format!("Não consegui instalar os templates de exportação ({e})."))?;
        }
    }
    let mut args = build_args(&request, &result);
    args.extend(godot_args(engine.as_ref()));
    let handle = app.clone();
    let code = tauri::async_runtime::spawn_blocking(move || -> Result<i32, String> {
        let mut child = cli_command(engine.as_ref())
            .args(&args)
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Não consegui iniciar o vnstudio ({e}). Instale a CLI ou aponte VNSTUDIO_CLI para ela."))?;
        if let Some(stderr) = child.stderr.take() {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                let _ = handle.emit("export-log", line);
            }
        }
        let status = child.wait().map_err(|e| e.to_string())?;
        Ok(status.code().unwrap_or(-1))
    })
    .await
    .map_err(|e| e.to_string())??;
    if !result.is_file() {
        return Err(format!(
            "o vnstudio terminou (código {code}) sem gravar o resultado do build"
        ));
    }
    Ok(CliRun {
        code,
        result_path: result.to_string_lossy().into_owned(),
    })
}

#[derive(Debug, Serialize)]
pub struct SaveKeyRun {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Subcomandos de `vnstudio save-key` que o Studio pode pedir (BS §8.1).
pub fn save_key_args_ok(args: &[String]) -> bool {
    matches!(
        args.first().map(String::as_str),
        Some("export" | "import" | "status")
    ) && args.len() >= 2
}

/// Subcomandos de `vnstudio sign-profile` que o Studio pode pedir (BS §3.3).
pub fn sign_profile_args_ok(args: &[String]) -> bool {
    match args.first().map(String::as_str) {
        Some("list") => true,
        Some("set" | "remove") => args.len() >= 2,
        _ => false,
    }
}

/// Roda `vnstudio sign-profile <args>` (listar, criar ou apagar perfis de assinatura). As senhas vão por
/// `VNSTUDIO_SIGN_PASSWORD` e `VNSTUDIO_SIGN_NOTARY_PASSWORD`, nunca na linha de comando.
#[tauri::command]
pub async fn sign_profile_run(
    app: tauri::AppHandle,
    args: Vec<String>,
    password: Option<String>,
    notary_password: Option<String>,
) -> Result<SaveKeyRun, String> {
    if !sign_profile_args_ok(&args) {
        return Err("subcomando de perfil de assinatura inválido".into());
    }
    let resources = app
        .path()
        .resource_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let engine = embedded::locate_engine(&resources, cfg!(windows));
    tauri::async_runtime::spawn_blocking(move || -> Result<SaveKeyRun, String> {
        let mut cmd = cli_command(engine.as_ref());
        cmd.arg("sign-profile").args(&args);
        if let Some(p) = password.filter(|p| !p.is_empty()) {
            cmd.env("VNSTUDIO_SIGN_PASSWORD", p);
        }
        if let Some(p) = notary_password.filter(|p| !p.is_empty()) {
            cmd.env("VNSTUDIO_SIGN_NOTARY_PASSWORD", p);
        }
        let out = cmd
            .output()
            .map_err(|e| format!("Não consegui iniciar o vnstudio ({e}). Instale a CLI ou aponte VNSTUDIO_CLI para ela."))?;
        Ok(SaveKeyRun {
            code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Roda `vnstudio save-key <args>` (exportar, importar ou conferir a chave de saves). A senha do `.vnkey`
/// vai por `VNSTUDIO_KEY_PASSWORD`, nunca na linha de comando.
#[tauri::command]
pub async fn save_key_run(
    app: tauri::AppHandle,
    args: Vec<String>,
    password: Option<String>,
) -> Result<SaveKeyRun, String> {
    if !save_key_args_ok(&args) {
        return Err("subcomando de chave de saves inválido".into());
    }
    let resources = app
        .path()
        .resource_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let engine = embedded::locate_engine(&resources, cfg!(windows));
    tauri::async_runtime::spawn_blocking(move || -> Result<SaveKeyRun, String> {
        let mut cmd = cli_command(engine.as_ref());
        cmd.arg("save-key").args(&args);
        if let Some(p) = password {
            cmd.env("VNSTUDIO_KEY_PASSWORD", p);
        }
        let out = cmd
            .output()
            .map_err(|e| format!("Não consegui iniciar o vnstudio ({e}). Instale a CLI ou aponte VNSTUDIO_CLI para ela."))?;
        Ok(SaveKeyRun {
            code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A saída do `vnstudio github-token` como token: só vale com código 0 e texto não vazio.
fn parse_token_output(code: Option<i32>, stdout: &[u8]) -> Option<String> {
    if code != Some(0) {
        return None;
    }
    let token = String::from_utf8_lossy(stdout).trim().to_string();
    if token.is_empty() {
        None
    } else {
        Some(token)
    }
}

/// Token de leitura do GitHub para plugins `github:` de repositórios privados (spec 09 §3.1, #237). Pede à CLI
/// embutida (`vnstudio github-token`), que lê `VNSTUDIO_GITHUB_TOKEN` ou o chaveiro do sistema. Sem token, sem
/// chaveiro ou sem CLI, devolve `None` (só repositórios públicos funcionam) e nunca falha a instalação.
#[tauri::command]
pub async fn github_token_read(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let resources = app
        .path()
        .resource_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let engine = embedded::locate_engine(&resources, cfg!(windows));
    tauri::async_runtime::spawn_blocking(move || -> Option<String> {
        let out = cli_command(engine.as_ref())
            .arg("github-token")
            .output()
            .ok()?;
        parse_token_output(out.status.code(), &out.stdout)
    })
    .await
    .map_err(|e| e.to_string())
}

/// `<Documentos>/VN Studio Builds/<project_id>/<versão>/` (BS §9.1).
#[tauri::command]
pub fn export_default_out_dir(
    app: tauri::AppHandle,
    project_id: String,
    version: String,
) -> Result<String, String> {
    // Linux sem pasta Documentos do XDG: a pasta pessoal (#395)
    let docs = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?;
    Ok(docs
        .join("VN Studio Builds")
        .join(project_id)
        .join(version)
        .to_string_lossy()
        .replace('\\', "/"))
}

#[tauri::command]
pub fn export_path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// "Mostrar na pasta": seleciona o arquivo no gerenciador de arquivos do sistema.
#[tauri::command]
pub fn export_reveal(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("{path}: arquivo não encontrado"));
    }
    #[cfg(target_os = "windows")]
    let status = Command::new("explorer")
        .arg(format!("/select,{}", target.display()))
        .status();
    #[cfg(target_os = "macos")]
    let status = Command::new("open").arg("-R").arg(target).status();
    #[cfg(all(unix, not(target_os = "macos")))]
    let status = Command::new("xdg-open")
        .arg(target.parent().unwrap_or(target))
        .status();
    // O explorer devolve 1 mesmo quando abre; só falha ao iniciar conta como erro.
    status.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_do_github_so_vale_com_codigo_zero_e_texto() {
        assert_eq!(
            parse_token_output(Some(0), b"ghp_abc\n"),
            Some("ghp_abc".into())
        );
        assert_eq!(parse_token_output(Some(0), b"  \n"), None);
        assert_eq!(parse_token_output(Some(1), b"ghp_abc"), None);
        assert_eq!(parse_token_output(None, b"ghp_abc"), None);
    }

    #[test]
    fn so_aceita_os_subcomandos_da_chave_de_saves() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(save_key_args_ok(&v(&["export", "/p", "--out", "/k.vnkey"])));
        assert!(save_key_args_ok(&v(&["status", "/p", "--json"])));
        assert!(!save_key_args_ok(&v(&["export"])));
        assert!(!save_key_args_ok(&v(&["build", "/p"])));
    }

    #[test]
    fn so_aceita_os_subcomandos_dos_perfis_de_assinatura() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(sign_profile_args_ok(&v(&["list", "--json"])));
        assert!(sign_profile_args_ok(&v(&[
            "set",
            "loja",
            "--platform",
            "windows"
        ])));
        assert!(sign_profile_args_ok(&v(&["remove", "loja"])));
        assert!(!sign_profile_args_ok(&v(&["remove"])));
        assert!(!sign_profile_args_ok(&v(&["show", "loja"])));
    }

    #[test]
    fn argumentos_do_build_sem_prefixo_verbatim() {
        let req = BuildRequest {
            project_root: r"\\?\C:\jogos\verao".into(),
            platforms: vec!["windows".into()],
            out_dir: r"\\?\C:\saida".into(),
            edition: "censored".into(),
            new_save_key: false,
            pck_templates: None,
        };
        let args = build_args(&req, Path::new("/tmp/r.json"));
        assert_eq!(args[1], r"C:\jogos\verao");
        assert_eq!(args[5], r"C:\saida");
    }

    #[test]
    fn argumentos_do_build() {
        let req = BuildRequest {
            project_root: "/jogos/verao".into(),
            platforms: vec!["windows".into(), "web".into()],
            out_dir: "/saida".into(),
            edition: "censored".into(),
            new_save_key: true,
            pck_templates: None,
        };
        let args = build_args(&req, Path::new("/tmp/r.json"));
        assert_eq!(
            args,
            [
                "build",
                "/jogos/verao",
                "--platform",
                "windows,web",
                "--out",
                "/saida",
                "--edition",
                "censored",
                "--result-json",
                "/tmp/r.json",
                "--new-save-key"
            ]
        );
    }
}
