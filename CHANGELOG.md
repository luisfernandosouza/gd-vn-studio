# Changelog

Cada componente tem SemVer próprio e uma tag com prefixo (spec 09 §1). Este arquivo registra a primeira versão de cada um; o do plugin de pesca fica em [`plugins/fishing/vn_plugins/fishing/CHANGELOG.md`](plugins/fishing/vn_plugins/fishing/CHANGELOG.md). Fica na raiz de propósito: os `.md` não entram nos artefatos distribuídos (spec 09 §1.2).

## Próxima

### Schemas no GitHub Pages (issue #236)
- Os schemas passam a ser publicados no GitHub Pages do repositório, em vez de `schemas.vnstudio.dev` (que não resolve). O `$id` e o `$schema` agora são `https://luisfernandosouza.github.io/gd-vn-studio/specs-v1.0.0/<nome>.schema.json`; o workflow `pages.yml` publica o caminho de cada tag `specs-v*`. Ação única do dono: Settings → Pages → Source: GitHub Actions.
- Projetos que ainda têm `$schema` com o domínio antigo continuam válidos: o validador resolve os schemas localmente.

### Studio: correções do reteste da 1.0.1 (Windows)
- Exportar o jogo: o prefixo `\\?\` dos caminhos do Windows é removido antes de chamar o Node (erro `EISDIR ... 'C:'`).
- Preview no painel: o export Web do runtime agora leva a página com a ponte `window.vnPreview` e a feature `vn_preview` (antes dava "conteúdo do jogo corrompido").
- Catálogo e pacotes de plugins: a CSP libera HTTPS para `raw.githubusercontent.com`, `api.github.com`, `github.com` e `objects.githubusercontent.com`.
- "Adicionar passo" entra antes do "Fim da cena".

### Editor SDK (`sdk-editor-v1.0.1`)
- Os tipos de `@vnstudio/plugin-schema` (pacote privado) agora vão embutidos no pacote (`dist/plugin-schema.d.ts`); quem instala o `@vnstudio/editor-sdk` não precisa mais de `skipLibCheck` (issue #235).

### Studio e CLI: chave de saves (`.vnkey`, issue #230)
- Formato do `.vnkey` especificado no Build System §8.1 (scrypt + AES-256-GCM) e `vnkey.schema.json` (23 schemas).
- `vnstudio save-key export|import|status` e, no Studio, Configurações do projeto → Chave de saves. O assistente de exportação passa a saber se a chave está no cofre e importa de verdade.

### Assinatura de código (issue #232)
- O perfil nomeado em `build.signing` é lido do cofre do sistema pela CLI e pelo assistente de exportação (variáveis `VNSTUDIO_SIGN_*` continuam valendo e sobrescrevem). `vnstudio sign-profile set|list|remove` gerencia os perfis. No macOS, com Apple ID, Team ID e senha de app no perfil, o jogo é notarizado e grampeado (BS §3.3).
- A workflow de instaladores do Studio assina o Windows e assina e notariza o macOS quando os secrets de certificado existem. O certificado e a conta Apple Developer são do autor do Studio.

### Preferências do Studio (issue #231)
- Tela de Preferências por máquina: idioma da interface, pasta dos templates com criptografia do PCK (passada ao build como `--pck-templates`), espaço do histórico do projeto aberto e perfis de assinatura de código.

### Release do Studio
- O template do Godot (`windows_release_x86_64.exe`) deixa de ser anexado às releases (issue #234).

## 1.0.1

### Studio (`studio-v1.0.1`)
- Correções do 1.0.0: CSP com `unsafe-eval` para o Ajv, telas de menus, stream e exportação na navegação, e Preview sem boot do jogo.
- Aviso de versão nova ao abrir, com "Atualizar agora" e "Depois": o Studio só baixa e instala quando o autor aceita. A release do Studio passa a gerar os pacotes assinados do atualizador e o `latest.json`.

## 1.0.0

### Specs (`specs-v1.0.0`)
- Os nove documentos (Data Model, Runtime, Plugin SDK, requisitos do Studio, Build System, Menus e interação, Preview Protocol, vetores de conformidade, repositórios e organização) saem de rascunho.
- 22 JSON Schemas com `$id` em `https://schemas.vnstudio.dev/specs-v1.0.0/`, presets `classic` nos nove idiomas, exemplos, vetores de conformidade e ferramentas de referência (`validate.py`, `compile_bundle.py`, `conformance.py`).

### Runtime (`runtime-v1.0.0`)
- Núcleo narrativo (condições, expressões, efeitos, seleção de cenas, RNG reprodutível), estado e saves, tela, áudio, interface (menus, galeria, configurações) e host de plugins.
- Bundle `.vnb` (Zstandard + AES-256-CBC) em release; modo Preview e pacote do Preview.
- Templates de exportação para Windows, Linux, macOS e Web.

### Runtime SDK (`sdk-runtime-v1.0.0`)
- Addon `vn_runtime_sdk` para plugins de minijogo: `VNRuntimePlugin`, contexto, atividades, testes com `VNTestHarness`.

### Editor SDK (`sdk-editor-v1.0.0`)
- `@vnstudio/editor-sdk`: extensões do editor em iframe isolado, com comandos, notificações e Preview.

### CLI (`cli-v1.0.0`)
- `vnstudio`: `validate`, `compile`, `stage`, `export`, `build` (manifesto e relatório do build) e `info`.
- `vnplugin`: `create`, `doctor`, `godot`, `link`, `validate`, `test`, `package`, `install`, `publish` e `revoke`.

### Studio (`studio-v1.0.0`)
- Project Manager, configurações do projeto, editor de cenas (roteiro e grafo), capítulos, personagens, Asset Manager, variáveis (com renomear em todo o projeto), Menu Editor, tradução por planilha, importação de roteiro, Plugin Manager, Preview real, histórico com recuperação e Git opcional, assistente de exportação.
- Textos do Studio e do jogo nos nove idiomas: en, pt-BR, de, es, fr, it, ja, zh-Hans e zh-Hant.
- Instaladores com o Godot e o runtime do Preview embutidos.

### Plugin `vnstudio.fishing` (`plugin-fishing-v1.0.0`)
- Primeiro plugin oficial, publicado em Release e no índice `catalog/official.json`; `integrity` `sha256-OH6sMAwJDD7MrbTsFYnl9RkcXdoATewueYnYt8CAYxk=`.
