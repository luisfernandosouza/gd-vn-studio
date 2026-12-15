//! Bytes de planilhas de tradução (M7-08; Req §9). O XLSX é binário, e `project_fs` só lida com texto:
//! a interface (`src/translation/io.ts`) escolhe o caminho pelo diálogo nativo e usa estes dois comandos.

use std::fs;
use std::path::Path;

fn message(path: &Path, err: std::io::Error) -> String {
    format!("{}: {}", path.display(), err)
}

pub fn read_bytes(path: &Path) -> Result<Vec<u8>, String> {
    fs::read(path).map_err(|e| message(path, e))
}

pub fn write_bytes(path: &Path, contents: &[u8]) -> Result<(), String> {
    fs::write(path, contents).map_err(|e| message(path, e))
}

/// Cabeçalho com o caminho do arquivo na gravação: o corpo da requisição são só os bytes (F6.3, #329).
pub const PATH_HEADER: &str = "x-vn-path";

/// Decodifica `%XX` (o caminho vai em `encodeURIComponent`, porque cabeçalho HTTP só carrega ASCII).
pub fn percent_decode(text: &str) -> Result<String, String> {
    percent_encoding::percent_decode_str(text)
        .decode_utf8()
        .map(|c| c.into_owned())
        .map_err(|_| "caminho não é UTF-8".to_string())
}

/// Lê o arquivo e devolve os bytes crus ao front (sem passar por JSON: um XLSX de alguns MB não vira lista de números).
#[tauri::command]
pub fn sheet_read_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    read_bytes(Path::new(&path)).map(tauri::ipc::Response::new)
}

/// Grava os bytes crus do corpo da requisição no caminho do cabeçalho `x-vn-path`.
#[tauri::command]
pub fn sheet_write_bytes(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(contents) = request.body() else {
        return Err("sheet_write_bytes espera os bytes crus no corpo".to_string());
    };
    let header = request
        .headers()
        .get(PATH_HEADER)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| format!("falta o cabeçalho {PATH_HEADER}"))?;
    let path = percent_decode(header)?;
    write_bytes(Path::new(&path), contents)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grava_e_le_de_volta_bytes_nao_utf8() {
        let dir = std::env::temp_dir().join(format!("vnstudio-sheet-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("planilha.xlsx");
        let bytes = vec![0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0xfe];
        write_bytes(&file, &bytes).unwrap();
        assert_eq!(read_bytes(&file).unwrap(), bytes);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn ida_e_volta_de_varios_megabytes() {
        let dir = std::env::temp_dir().join(format!("vnstudio-sheet-big-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("grande.xlsx");
        let bytes: Vec<u8> = (0..6_000_000u32)
            .map(|i| (i.wrapping_mul(2654435761) >> 24) as u8)
            .collect();
        write_bytes(&file, &bytes).unwrap();
        assert_eq!(read_bytes(&file).unwrap(), bytes);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn caminho_do_cabecalho_decodifica_acentos_e_espacos() {
        assert_eq!(
            percent_decode("C%3A%5CUsu%C3%A1rio%5Cmeu%20projeto%5Cplanilha.xlsx").unwrap(),
            "C:\\Usuário\\meu projeto\\planilha.xlsx"
        );
        assert_eq!(percent_decode("/home/a%2Fb").unwrap(), "/home/a/b");
        assert!(percent_decode("%ff").is_err());
    }

    #[test]
    fn arquivo_ausente_da_erro_com_o_caminho() {
        let err = read_bytes(Path::new("/nao/existe.xlsx")).unwrap_err();
        assert!(err.contains("existe.xlsx"));
    }

    /// Pelo IPC de verdade (F6.3, #329): os bytes cruzam como corpo cru, nos dois sentidos, sem virar JSON.
    #[cfg(feature = "ipc-test")]
    #[test]
    fn ipc_ida_e_volta_com_corpo_cru() {
        use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
        use tauri::test::{mock_builder, mock_context, noop_assets, INVOKE_KEY};
        use tauri::webview::InvokeRequest;
        use tauri::WebviewWindowBuilder;

        let app = mock_builder()
            .invoke_handler(tauri::generate_handler![
                sheet_read_bytes,
                sheet_write_bytes
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        let window = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        let dir = std::env::temp_dir().join(format!("vnstudio-sheet-ipc-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("pasta com espaço e acento ç").join("p.xlsx");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        let bytes: Vec<u8> = (0..3_000_000u32)
            .map(|i| (i.wrapping_mul(2654435761) >> 24) as u8)
            .collect();

        let request =
            |cmd: &str, body: InvokeBody, headers: tauri::http::HeaderMap| InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body,
                headers,
                invoke_key: INVOKE_KEY.to_string(),
            };
        let mut headers = tauri::http::HeaderMap::new();
        let encoded: String = file
            .to_string_lossy()
            .bytes()
            .map(|b| {
                if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                    (b as char).to_string()
                } else {
                    format!("%{b:02X}")
                }
            })
            .collect();
        headers.insert(PATH_HEADER, encoded.parse().unwrap());
        tauri::test::get_ipc_response(
            &window,
            request("sheet_write_bytes", InvokeBody::Raw(bytes.clone()), headers),
        )
        .unwrap();
        assert_eq!(fs::read(&file).unwrap(), bytes);

        let body = InvokeBody::Json(serde_json::json!({ "path": file.to_string_lossy() }));
        let back = tauri::test::get_ipc_response(
            &window,
            request("sheet_read_bytes", body, Default::default()),
        )
        .unwrap();
        match back {
            InvokeResponseBody::Raw(raw) => assert_eq!(raw, bytes),
            InvokeResponseBody::Json(_) => {
                panic!("a leitura voltou como JSON, não como bytes crus")
            }
        }
        fs::remove_dir_all(&dir).unwrap();
    }
}
