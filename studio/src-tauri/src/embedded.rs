//! O que o instalador embute para exportar sem internet (M8-03; spec 09 §1, §1.2): o Node e a CLI compilada,
//! os schemas e presets, o Godot e os templates de exportação. `scripts/stage-installer.mjs` monta tudo em
//! `resources/` e `tauri.installer.conf.json` leva para o instalador. Sem esses recursos (desenvolvimento), o
//! assistente continua usando `VNSTUDIO_CLI` ou o `vnstudio` do PATH.

use std::{
    env,
    ffi::OsString,
    fs, io,
    path::{Path, PathBuf},
};

/// Tira o prefixo `\\?\` (caminho "verbatim" do Windows, que o `canonicalize` do Rust e o `resource_dir` do Tauri
/// devolvem) de um caminho em texto: `\\?\C:\a` vira `C:\a` e `\\?\UNC\srv\x` vira `\\srv\x`. O Node não entende o
/// prefixo (`EISDIR ... 'C:'`). Texto sem o prefixo volta igual, em qualquer sistema.
pub fn strip_verbatim(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    match path.strip_prefix(r"\\?\") {
        Some(rest) => rest.to_string(),
        None => path.to_string(),
    }
}

/// [`strip_verbatim`] para um [`Path`].
pub fn simplify_path(path: &Path) -> PathBuf {
    PathBuf::from(strip_verbatim(&path.to_string_lossy()))
}

/// A CLI e as peças que ela precisa, tudo dentro da pasta de recursos do instalador.
#[derive(Debug, PartialEq, Eq)]
pub struct Engine {
    pub node: PathBuf,
    pub cli: PathBuf,
    pub godot: Option<PathBuf>,
    pub specs: Option<PathBuf>,
}

/// O Godot do Preview (`godot/godot[.exe]`); no Windows, o de console (`godot_console.exe`) quando existe, para a
/// CLI capturar o log do export. O Preview usa o binário comum (`preview_window::locate`).
fn godot_binary(resource_dir: &Path, windows: bool) -> Option<PathBuf> {
    let dir = resource_dir.join("godot");
    let candidates: &[&str] = if windows {
        &["godot_console.exe", "godot.exe"]
    } else {
        &["godot"]
    };
    candidates.iter().map(|n| dir.join(n)).find(|p| p.is_file())
}

/// Acha o motor embutido. Só existe se o Node e a CLI estão lá.
pub fn locate_engine(resource_dir: &Path, windows: bool) -> Option<Engine> {
    let resource_dir = simplify_path(resource_dir);
    let resource_dir = resource_dir.as_path();
    let node = resource_dir
        .join("node")
        .join(if windows { "node.exe" } else { "node" });
    let cli = resource_dir
        .join("engine")
        .join("cli")
        .join("dist")
        .join("bin")
        .join("vnstudio.js");
    if !node.is_file() || !cli.is_file() {
        return None;
    }
    let specs = resource_dir.join("specs");
    Some(Engine {
        node,
        cli,
        godot: godot_binary(resource_dir, windows),
        specs: specs.join("schemas").is_dir().then_some(specs),
    })
}

/// Pasta onde o Godot procura os templates de exportação (`export_templates/<versão>/`) em cada sistema.
pub fn godot_templates_root(os: &str, var: impl Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    match os {
        "windows" => {
            var("APPDATA").map(|a| PathBuf::from(a).join("Godot").join("export_templates"))
        }
        "macos" => var("HOME").map(|h| {
            PathBuf::from(h)
                .join("Library")
                .join("Application Support")
                .join("Godot")
                .join("export_templates")
        }),
        _ => var("XDG_DATA_HOME")
            .filter(|x| !x.is_empty())
            .map(PathBuf::from)
            .or_else(|| var("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))
            .map(|d| d.join("godot").join("export_templates")),
    }
}

#[allow(clippy::redundant_closure)]
pub fn current_templates_root() -> Option<PathBuf> {
    godot_templates_root(env::consts::OS, |k| env::var_os(k))
}

fn copy_dir(src: &Path, dst: &Path) -> io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let target = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Instala os templates embutidos (`<recursos>/export-templates/<versão>/`) na pasta de dados do Godot, sem
/// internet. Uma versão que já tem `version.txt` no destino não é tocada; a cópia é feita ao lado e renomeada,
/// para uma queda no meio não deixar a pasta pela metade. Devolve as versões instaladas agora.
pub fn install_templates(embedded: &Path, dest_root: &Path) -> io::Result<Vec<String>> {
    let mut installed = Vec::new();
    if !embedded.is_dir() {
        return Ok(installed);
    }
    for entry in fs::read_dir(embedded)? {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let version = entry.file_name().to_string_lossy().into_owned();
        let dest = dest_root.join(&version);
        if dest.join("version.txt").is_file() {
            continue;
        }
        fs::create_dir_all(dest_root)?;
        let partial = dest_root.join(format!("{version}.partial"));
        let _ = fs::remove_dir_all(&partial);
        copy_dir(&entry.path(), &partial)?;
        let _ = fs::remove_dir_all(&dest);
        fs::rename(&partial, &dest)?;
        installed.push(version);
    }
    Ok(installed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tira_o_prefixo_verbatim_do_windows() {
        assert_eq!(
            strip_verbatim(r"\\?\C:\Program Files\VN Studio"),
            r"C:\Program Files\VN Studio"
        );
        assert_eq!(strip_verbatim(r"\\?\UNC\srv\share\x"), r"\\srv\share\x");
        assert_eq!(strip_verbatim(r"C:\jogos"), r"C:\jogos");
        assert_eq!(strip_verbatim("/home/a"), "/home/a");
    }

    fn temp(name: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!("vnstudio-embedded-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn touch(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, b"x").unwrap();
    }

    #[test]
    fn sem_node_ou_cli_nao_ha_motor_embutido() {
        let dir = temp("vazio");
        assert_eq!(locate_engine(&dir, false), None);
        touch(&dir.join("node").join("node"));
        assert_eq!(locate_engine(&dir, false), None);
    }

    #[test]
    fn acha_node_cli_godot_e_specs() {
        let dir = temp("motor");
        touch(&dir.join("node").join("node"));
        touch(&dir.join("engine/cli/dist/bin/vnstudio.js"));
        touch(&dir.join("godot").join("godot"));
        touch(&dir.join("specs/schemas/common.schema.json"));
        let e = locate_engine(&dir, false).unwrap();
        assert_eq!(e.node, dir.join("node").join("node"));
        assert_eq!(e.cli, dir.join("engine/cli/dist/bin/vnstudio.js"));
        assert_eq!(e.godot, Some(dir.join("godot").join("godot")));
        assert_eq!(e.specs, Some(dir.join("specs")));
    }

    #[test]
    fn no_windows_prefere_o_godot_de_console() {
        let dir = temp("win");
        touch(&dir.join("node").join("node.exe"));
        touch(&dir.join("engine/cli/dist/bin/vnstudio.js"));
        touch(&dir.join("godot").join("godot.exe"));
        assert_eq!(
            locate_engine(&dir, true).unwrap().godot,
            Some(dir.join("godot").join("godot.exe"))
        );
        touch(&dir.join("godot").join("godot_console.exe"));
        assert_eq!(
            locate_engine(&dir, true).unwrap().godot,
            Some(dir.join("godot").join("godot_console.exe"))
        );
    }

    #[test]
    fn pasta_de_templates_de_cada_sistema() {
        let var = |k: &str| match k {
            "HOME" => Some(OsString::from("/home/ana")),
            "APPDATA" => Some(OsString::from("C:/Users/ana/AppData/Roaming")),
            _ => None,
        };
        assert_eq!(
            godot_templates_root("linux", var),
            Some(PathBuf::from(
                "/home/ana/.local/share/godot/export_templates"
            ))
        );
        assert_eq!(
            godot_templates_root("macos", var),
            Some(PathBuf::from(
                "/home/ana/Library/Application Support/Godot/export_templates"
            ))
        );
        assert_eq!(
            godot_templates_root("windows", var),
            Some(PathBuf::from(
                "C:/Users/ana/AppData/Roaming/Godot/export_templates"
            ))
        );
        let xdg = |k: &str| match k {
            "XDG_DATA_HOME" => Some(OsString::from("/dados")),
            _ => None,
        };
        assert_eq!(
            godot_templates_root("linux", xdg),
            Some(PathBuf::from("/dados/godot/export_templates"))
        );
    }

    #[test]
    fn instala_os_templates_uma_vez() {
        let emb = temp("tpl-src");
        let dest = temp("tpl-dst");
        touch(&emb.join("4.7.2.stable/version.txt"));
        touch(&emb.join("4.7.2.stable/linux_release.x86_64"));
        let first = install_templates(&emb, &dest).unwrap();
        assert_eq!(first, ["4.7.2.stable"]);
        assert!(dest.join("4.7.2.stable/linux_release.x86_64").is_file());
        assert!(!dest.join("4.7.2.stable.partial").exists());
        // Já instalado: não mexe de novo.
        assert!(install_templates(&emb, &dest).unwrap().is_empty());
    }

    #[test]
    fn sem_templates_embutidos_nao_faz_nada() {
        let dest = temp("tpl-none");
        assert!(install_templates(&dest.join("nao-existe"), &dest)
            .unwrap()
            .is_empty());
    }
}
