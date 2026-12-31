//! Processo nativo do Studio (spec 09 §1): arquivos, Godot embutido e Git chegam em tarefas próprias.
//! Por enquanto abre a janela principal, atende o teste de fumaça da CI e dá ao Project Manager
//! acesso aos arquivos do projeto (`project_fs`, M6-01) e serve o painel do Preview pelo protocolo
//! `vnpreview` (`vnpreview`, M6-10) e roda o build do assistente de exportação (`export_native`, M7-06).

mod embedded;
mod export_native;
mod git;
mod plugin_http;
mod preview_window;
mod project_fs;
mod sheet_io;
mod smoke;
mod vnpreview;

use std::{
    env,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    thread,
};

use tauri::Manager;

/// A interface chama este comando quando o React monta (`src/native.ts`).
#[tauri::command]
fn app_ready(app: tauri::AppHandle) {
    smoke::on_app_ready(&app);
}

/// Pasta do export Web do runtime para o Preview, embutido no Studio (spec 09 §1). Em desenvolvimento,
/// `VNSTUDIO_PREVIEW_RUNTIME` aponta outra pasta. Pasta ausente só faz o `/runtime/…` dar 404: o painel
/// cai no dublê. O instalador embute a pasta (`scripts/stage-preview-runtime.mjs`, M6-14).
fn preview_runtime_dir(app: &tauri::AppHandle) -> PathBuf {
    if let Some(dir) = env::var_os("VNSTUDIO_PREVIEW_RUNTIME") {
        return PathBuf::from(dir);
    }
    app.path()
        .resource_dir()
        .map(|dir| embedded::simplify_path(&dir).join("runtime-preview"))
        .unwrap_or_else(|_| PathBuf::from("runtime-preview"))
}

/// O export Web do runtime está embutido? Sem ele, o painel usa o dublê do runtime.
#[tauri::command]
fn preview_runtime_available(app: tauri::AppHandle) -> bool {
    preview_runtime_dir(&app).join("index.html").is_file()
}

/// O Studio troca o mapa do `vnpreview` ao abrir um projeto (PP §1.1).
#[tauri::command]
fn preview_open_project(
    app: tauri::AppHandle,
    roots: tauri::State<'_, vnpreview::SharedRoots>,
    root: String,
) -> Result<(), String> {
    let project = Path::new(&root);
    if !project.join("project.json").is_file() {
        return Err(format!("{root} não é a pasta de um projeto"));
    }
    let map = vnpreview::Roots::for_project(&preview_runtime_dir(&app), project);
    vnpreview::set_roots(&roots, Some(map));
    Ok(())
}

/// Fecha o mapa: sem projeto aberto, o `vnpreview` dá 404 em tudo.
#[tauri::command]
fn preview_close_project(roots: tauri::State<'_, vnpreview::SharedRoots>) {
    vnpreview::set_roots(&roots, None);
}

fn resource_dir(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .resource_dir()
        .map(|dir| embedded::simplify_path(&dir))
        .unwrap_or_else(|_| PathBuf::from("."))
}

/// Empacota um plugin para o Preview, fora da thread da interface (PP §1.3).
#[tauri::command]
async fn preview_pack_plugin(
    app: tauri::AppHandle,
    root: String,
    name: String,
    namespace: String,
) -> Result<(), String> {
    let (godot, _) = preview_window::locate(&resource_dir(&app));
    tauri::async_runtime::spawn_blocking(move || {
        preview_window::pack_plugin(&godot, Path::new(&root), &name, &namespace)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// O Godot embutido e o `runtime-preview.pck` existem? Sem eles o botão "Abrir em janela" fica desligado.
#[tauri::command]
fn preview_window_available(app: tauri::AppHandle) -> bool {
    preview_window::available(&resource_dir(&app))
}

/// Abre o Preview em janela (PP §1.2) e devolve a porta e o token para o Studio se conectar.
#[tauri::command]
fn preview_window_open(
    app: tauri::AppHandle,
    state: tauri::State<'_, preview_window::WindowState>,
    options: preview_window::OpenOptions,
) -> Result<preview_window::OpenedWindow, String> {
    // A janela do Preview abre no monitor do Studio, dentro da área útil (F1.9).
    let work_area = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .map(|m| {
            let area = m.work_area();
            (
                area.position.x,
                area.position.y,
                area.size.width,
                area.size.height,
            )
        });
    preview_window::open(&state, &resource_dir(&app), &options, work_area)
}

#[tauri::command]
fn preview_window_running(state: tauri::State<'_, preview_window::WindowState>) -> bool {
    preview_window::is_running(&state)
}

#[tauri::command]
fn preview_window_close(state: tauri::State<'_, preview_window::WindowState>) {
    preview_window::kill(&state);
}

/// Roda `git <args>` na pasta do projeto (`src/history/git.ts`, M7-07).
#[tauri::command]
fn git_run(cwd: String, args: Vec<String>) -> Result<git::GitOutput, String> {
    git::run(Path::new(&cwd), &args)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    smoke::start_watchdog();
    let roots: vnpreview::SharedRoots = Arc::new(RwLock::new(None));
    let for_protocol = roots.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // O atualizador só existe nos builds com `plugins.updater` na configuração (`tauri.updater.conf.json`,
            // gerado pela CI de release com a chave pública); em desenvolvimento o app abre sem ele.
            if app.config().plugins.0.contains_key("updater") {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        .manage(roots)
        .manage(preview_window::WindowState::default())
        .register_asynchronous_uri_scheme_protocol("vnpreview", move |_ctx, request, responder| {
            // Leitura de arquivo fora da thread da interface.
            let roots = for_protocol.clone();
            thread::spawn(move || responder.respond(vnpreview::handle(&roots, &request)));
        })
        .invoke_handler(tauri::generate_handler![
            app_ready,
            preview_runtime_available,
            preview_open_project,
            preview_close_project,
            preview_window_available,
            preview_window_open,
            preview_window_running,
            preview_window_close,
            preview_pack_plugin,
            export_native::export_run_build,
            export_native::export_default_out_dir,
            export_native::export_path_exists,
            export_native::export_reveal,
            export_native::save_key_run,
            export_native::github_token_read,
            export_native::sign_profile_run,
            plugin_http::plugin_http_get,
            project_fs::pm_read_text,
            project_fs::pm_write_text,
            project_fs::pm_exists,
            project_fs::pm_create_dir,
            project_fs::pm_read_dir,
            project_fs::pm_remove_file,
            project_fs::pm_remove_empty_dir,
            project_fs::pm_copy_file,
            sheet_io::sheet_read_bytes,
            sheet_io::sheet_write_bytes,
            git_run
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Visual Novel Studio")
        .run(|app, event| {
            // Fechar o Studio encerra o runtime do Preview (PP §1.2, passo 5).
            if let tauri::RunEvent::Exit = event {
                preview_window::kill(&app.state::<preview_window::WindowState>());
            }
        });
}
