//! Download de plugins pelo lado nativo (#387). O `fetch` da janela é bloqueado por CORS: a URL de Release
//! (`github.com/<repo>/releases/download/...`) responde 302 sem `Access-Control-Allow-Origin`, então no app
//! empacotado (origem `tauri://localhost` ou `http://tauri.localhost`) a instalação do catálogo sempre falhava.
//! Aqui o GET sai do processo Rust, sem CORS. Só hosts do GitHub, só HTTPS, e a mesma regra vale a cada redirecionamento.

use std::{collections::HashMap, time::Duration};

/// Hosts que a instalação de plugins usa (os mesmos do `connect-src` do `tauri.conf.json`).
const ALLOWED_HOSTS: [&str; 5] = [
    "github.com",
    "api.github.com",
    "raw.githubusercontent.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];

const MAX_REDIRECTS: usize = 10;

pub fn url_allowed(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.host_str().is_some_and(|h| ALLOWED_HOSTS.contains(&h))
}

/// Resposta: 2 bytes com o status HTTP (big-endian) e depois o corpo cru, sem passar por JSON.
pub fn frame(status: u16, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len() + 2);
    out.extend_from_slice(&status.to_be_bytes());
    out.extend_from_slice(body);
    out
}

async fn get(url: &str, headers: &HashMap<String, String>) -> Result<Vec<u8>, String> {
    let parsed = reqwest::Url::parse(url).map_err(|e| format!("{url}: {e}"))?;
    if !url_allowed(&parsed) {
        return Err(format!("{url}: só HTTPS nos servidores do GitHub"));
    }
    // Mesmo provedor de criptografia do atualizador; ele só instala se ninguém instalou ainda.
    #[allow(deprecated)]
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("vn-studio/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= MAX_REDIRECTS {
                attempt.error("redirecionamentos demais")
            } else if url_allowed(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("redirecionamento para fora do GitHub")
            }
        }))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client.get(parsed);
    for (k, v) in headers {
        req = req.header(k, v);
    }
    let res = req
        .send()
        .await
        .map_err(|e| format!("sem resposta de {url}: {e}"))?;
    let status = res.status().as_u16();
    let body = res.bytes().await.map_err(|e| format!("{url}: {e}"))?;
    Ok(frame(status, &body))
}

/// GET de uma URL do GitHub. O front monta `{ status, body }` com o quadro de `frame`.
#[tauri::command]
pub async fn plugin_http_get(
    url: String,
    headers: HashMap<String, String>,
) -> Result<tauri::ipc::Response, String> {
    get(&url, &headers).await.map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(u: &str) -> bool {
        url_allowed(&reqwest::Url::parse(u).unwrap())
    }

    #[test]
    fn aceita_so_https_nos_hosts_do_github() {
        assert!(allowed(
            "https://github.com/o/r/releases/download/v1/p.vnplugin"
        ));
        assert!(allowed(
            "https://release-assets.githubusercontent.com/x?y=1"
        ));
        assert!(allowed("https://api.github.com/repos/o/r/releases/tags/v1"));
        assert!(!allowed("http://github.com/o/r"));
        assert!(!allowed("https://evil.example/github.com"));
        assert!(!allowed("https://github.com.evil.example/x"));
        assert!(!allowed("https://github.com:8443/x"));
        assert!(!allowed("file:///etc/passwd"));
    }

    #[test]
    fn quadro_traz_o_status_e_o_corpo() {
        assert_eq!(frame(302, b"ab"), vec![0x01, 0x2e, b'a', b'b']);
        assert_eq!(frame(200, &[]), vec![0x00, 0xc8]);
    }

    /// Rede de verdade: `cargo test -- --ignored`. A URL de Release redireciona sem CORS e o download funciona.
    #[test]
    #[ignore]
    fn baixa_uma_release_do_github() {
        let out = tauri::async_runtime::block_on(get(
            "https://github.com/luisfernandosouza/gd-vn-studio/releases/latest",
            &HashMap::new(),
        ))
        .unwrap();
        assert_eq!(&out[..2], &[0x00, 0xc8]);
    }
}
