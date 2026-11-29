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

#[tauri::command]
pub fn sheet_read_bytes(path: String) -> Result<Vec<u8>, String> {
    read_bytes(Path::new(&path))
}

#[tauri::command]
pub fn sheet_write_bytes(path: String, contents: Vec<u8>) -> Result<(), String> {
    write_bytes(Path::new(&path), &contents)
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
    fn arquivo_ausente_da_erro_com_o_caminho() {
        let err = read_bytes(Path::new("/nao/existe.xlsx")).unwrap_err();
        assert!(err.contains("existe.xlsx"));
    }
}
