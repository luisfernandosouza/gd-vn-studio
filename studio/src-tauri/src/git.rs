//! Git opcional do Studio (M7-07; Req §8). A interface (`src/history/git.ts`) pede um subcomando do `git`
//! do sistema, sempre dentro da pasta do projeto; o resultado volta com código, saída e erro. Só os
//! subcomandos que o histórico usa são aceitos, e nunca uma opção global (`-c`, `-C`, `--exec-path`…).

use serde::Serialize;
use std::path::Path;
use std::process::{Command, Stdio};

#[derive(Debug, Serialize)]
pub struct GitOutput {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

const ALLOWED: &[&str] = &[
    "rev-parse",
    "status",
    "add",
    "commit",
    "fetch",
    "push",
    "merge",
    "checkout",
    "rm",
    "diff",
    "show",
    "log",
];

/// O primeiro argumento precisa ser um subcomando da lista; o resto segue como veio.
pub fn check_args(args: &[String]) -> Result<(), String> {
    match args.first() {
        Some(sub) if ALLOWED.contains(&sub.as_str()) => Ok(()),
        Some(sub) => Err(format!("git {sub}: subcomando não permitido")),
        None => Err("git: faltou o subcomando".to_string()),
    }
}

pub fn run(cwd: &Path, args: &[String]) -> Result<GitOutput, String> {
    check_args(args)?;
    if !cwd.is_dir() {
        return Err(format!("{}: pasta não encontrada", cwd.display()));
    }
    let mut cmd = Command::new("git");
    cmd.args(args)
        .current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_PAGER", "cat")
        .env("LC_ALL", "C")
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd
        .output()
        .map_err(|e| format!("não consegui rodar o git: {e}"))?;
    Ok(GitOutput {
        code: out.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn aceita_so_subcomandos_da_lista() {
        assert!(check_args(&args(&["status", "--porcelain"])).is_ok());
        assert!(check_args(&args(&["merge", "--abort"])).is_ok());
        assert!(check_args(&args(&["-c", "core.sshCommand=x", "fetch"])).is_err());
        assert!(check_args(&args(&["config", "user.name", "x"])).is_err());
        assert!(check_args(&[]).is_err());
    }

    #[test]
    fn pasta_inexistente_e_erro() {
        assert!(run(Path::new("/nao/existe/vnstudio"), &args(&["status"])).is_err());
    }
}
