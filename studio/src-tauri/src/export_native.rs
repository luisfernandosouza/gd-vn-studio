//! Comandos nativos do assistente de exportação (M7-06; Req §7.1): rodam `vnstudio build` (o mesmo motor da
//! CLI, BS §1 princípio 5), mostram o andamento e abrem a pasta da entrega.
//!
//! A CLI vem de `VNSTUDIO_CLI` (caminho do `vnstudio` ou do `vnstudio.js`, que roda no Node) ou do `vnstudio` no PATH.

use serde::{Deserialize, Serialize};
use std::{
    env,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tauri::{Emitter, Manager};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildRequest {
    pub project_root: String,
    pub platforms: Vec<String>,
    pub out_dir: String,
    pub edition: String,
    pub new_save_key: bool,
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
        req.project_root.clone(),
        "--platform".to_string(),
        req.platforms.join(","),
        "--out".to_string(),
        req.out_dir.clone(),
        "--edition".to_string(),
        req.edition.clone(),
        "--result-json".to_string(),
        result.to_string_lossy().into_owned(),
    ];
    if req.new_save_key {
        args.push("--new-save-key".to_string());
    }
    args
}

fn cli_command() -> Command {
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
        None => Command::new("vnstudio"),
    }
}

#[tauri::command]
pub async fn export_run_build(
    app: tauri::AppHandle,
    request: BuildRequest,
) -> Result<CliRun, String> {
    let result = env::temp_dir().join(format!("vnstudio-build-{}.json", std::process::id()));
    let _ = std::fs::remove_file(&result);
    let args = build_args(&request, &result);
    let handle = app.clone();
    let code = tauri::async_runtime::spawn_blocking(move || -> Result<i32, String> {
        let mut child = cli_command()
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

/// `<Documentos>/VN Studio Builds/<project_id>/<versão>/` (BS §9.1).
#[tauri::command]
pub fn export_default_out_dir(
    app: tauri::AppHandle,
    project_id: String,
    version: String,
) -> Result<String, String> {
    let docs = app.path().document_dir().map_err(|e| e.to_string())?;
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
    fn argumentos_do_build() {
        let req = BuildRequest {
            project_root: "/jogos/verao".into(),
            platforms: vec!["windows".into(), "web".into()],
            out_dir: "/saida".into(),
            edition: "censored".into(),
            new_save_key: true,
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
