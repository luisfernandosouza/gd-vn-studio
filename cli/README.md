# CLI

As CLIs `vnstudio` (build e validação de projetos de jogo) e `vnplugin` (criar, testar e publicar plugins), em TypeScript e Node ([Build System](../docs/specs/05-build-system-specification.md), [Plugin SDK §13](../docs/specs/03-plugin-sdk-specification.md), [spec 09 §1](../docs/specs/09-repositories-and-code-layout.md)).

Tag `cli-v<versão>`, publicada no npm (`vnstudio`, `vnplugin`). Os schemas vêm de `docs/specs/schemas/` no build, sem cópia editada à mão: `docs/specs/tools/sync_generated_copies.py cli` gera `cli/schemas/`, fora do Git, para o pacote npm.

O pacote `@vnstudio/cli` faz parte do workspace npm da raiz (M0-06) e usa os tipos de [`@vnstudio/plugin-schema`](../sdk/plugin-schema/README.md) (`Scene`, `Variables`, `Variable`), gerados de `docs/specs/schemas/`. Há `vnstudio info <pasta>` (resumo das cenas e variáveis de um projeto), `vnstudio validate` (abaixo) e `--version`; os demais comandos do Build System e do Plugin SDK §13 chegam com as tarefas M3 e M5. O nome publicado no npm é decidido na tarefa de publicação.

`src/plugins/` (M5-05) tem a resolução de dependências de plugins: as quatro origens da [spec 09 §3.1](../docs/specs/09-repositories-and-code-layout.md) (`catalog:official` contra [`catalog/official.json`](../catalog/README.md), `github:` com o token de `VNSTUDIO_GITHUB_TOKEN` ou do chaveiro, pacote guardado e embutido), o Dependency Resolver que gera o `plugin-lock.json` (Plugin SDK §11.3), o cache em `~/.vnstudio/cache/plugins/` e a etapa de dependências do build (Build System §3.2: B002, B003, B015 e P013). Os comandos `vnplugin install` e `vnstudio build` que a usam chegam com M5-11 e M5-12.

```bash
npm ci                                       # na raiz do repositório
npm run build -w @vnstudio/cli               # gera cli/dist/
node cli/dist/bin/vnstudio.js info docs/specs/examples/demo-project
npm test -w @vnstudio/cli                    # Vitest
```

## Compilador do bundle (`src/bundle/`, M5-02)

Porte em TypeScript de `docs/specs/tools/compile_bundle.py` ([Build System §5.1](../docs/specs/05-build-system-specification.md)): gera a forma canônica do RT §2 (`bundle.json` com o `content_hash`, `locales/<idioma>.json`, `plugins.json` e `licenses.json`), com os defaults resolvidos, o preset aplicado, a galeria resolvida, a edição censurada e o `plugins.json` a partir do lock. Para o mesmo projeto, os bytes são os mesmos da referência.

| Módulo | O que faz | Node? |
|---|---|---|
| `jcs.ts` | JSON canônico (RFC 8785) | não |
| `hash.ts` | SHA-256, HMAC-SHA256, `sha256-<base64>`, assinatura de saves (BS §8.3) | não |
| `compile.ts` | compilação, uma função por entidade (cena, capítulo, tela, asset…) | não |
| `incremental.ts` | `planReload`/`applyPatch`: patches do `preview.reload` (Preview Protocol §3) | não |
| `load.ts`, `write.ts` | leitura do projeto e gravação do bundle | sim |
| `vnb.ts` | formato `.vnb` (M5-03): Zstandard nível 19 + AES-256-CBC, `CONTENT_HASHES`, leitura de conferência (G001/G002) | sim (`node:zlib`, `node:crypto`) |

Os módulos puros servem também ao Studio (WebView). O compilador não valida: quem chama roda o validador antes (M5-01) e para em erro, como a referência.

```ts
import { compileProject, loadProject, writeBundle } from './bundle/index.js';
writeBundle('out', compileProject(loadProject('docs/specs/examples/demo-project', { pluginDirs: ['docs/specs/examples/fishing-plugin'] })));
```

Os testes conferem os 7 vetores de `conformance/canonical.json`, os 8 de `conformance/compile/cases.json`, a equivalência incremental em cada vetor e a igualdade byte a byte com `compile_bundle.py` (exemplo das specs nas duas edições e os 8 vetores; precisa de `python3`, sem `jsonschema`).

## Build Staging (`src/build/`, M5-06)

`vnstudio stage <projeto> --out <pasta> [--plugin <pasta>...] [--offline] [--edition ...]` monta o Build Staging do [Build System §4](../docs/specs/05-build-system-specification.md) e para aí (`vnstudio build`, a M5-11, junta stage e export). Além do projeto Godot, o staging traz o `export_presets.cfg` (BS §7), um preset por plataforma de `build.platforms` (ou `--platform`). Sem `--plugin`, os plugins vêm do `plugin-lock.json` pela etapa de dependências (M5-05); com ele, das pastas dadas (desenvolvimento e testes).

| Módulo | O que faz |
|---|---|
| `godot-project.ts` | `project.godot` do zero: nome, versão, cena principal, ícone/splash, resolução, esticamento, ações `vn_*` e renderizador do template, traduções vazias, filtro linear (BS §4.3) |
| `build-config.ts` | `build_config.gd` com as constantes de `VNBuildConfig` (BS §4.4) |
| `staging.ts` | `stageBuild`: template do runtime e do SDK, `vn_content/` (bundle, idiomas, plugins, licenças, assets, `build.json`), `vn_plugins/<namespace>/` só com `plugin.json`, `LICENSE` e `runtime/` (BS §4.5), `build_id`, B005, B014, B018 |

Escolhas onde a spec é omissa: o bundle entra na forma canônica em JSON (o runtime de debug a lê, RT §2.1) porque o staging ainda não usa o `writeVnbBundle` da M5-03 (a ligação, com as chaves da M5-10, vem com o build de release), então o tipo `release` é recusado por enquanto; `CONTENT_HASHES` já traz o hash do JSON canônico de cada `.vnb`; sem `autoload/*`, porque o runtime não tem scripts de autoload (a cena `boot.tscn` monta os módulos); sem splash, `boot_splash/show_image=false` com a cor `colors.background` do tema, ou preto se o tema não a define; todos os assets de `assets.json` são copiados (a seleção só dos usados é a M5-07). A workflow [`cli-staging.yml`](../.github/workflows/cli-staging.yml) monta o staging de um projeto de teste das fixtures (a demo é privada) e roda nele o `--vn-selfcheck` do Godot 4.7.2 (BS §12, M5-08: bundle, caminhos de asset, plugins e um novo jogo até o primeiro ponto de seleção).

### Formato `.vnb` (M5-03)

`writeVnbBundle(pasta, compilado, { key })` grava `narrative.vnb`, `locales/<idioma>.vnb`, `plugins.vnb` e `licenses.vnb` ([BS §5.2](../docs/specs/05-build-system-specification.md)) e devolve o `CONTENT_HASHES` do `build_config.gd` (BS §4.4). `key` é a `CONTENT_KEY` do build (`generateContentKey()`, 32 bytes novos a cada build); com `key: null` os arquivos saem sem cifra (build de debug, BS §11.1). `decodeVnb` faz as mesmas conferências do `VNBundleLoader` do runtime. A ida e volta com o Godot roda na CI (`vnb-roundtrip.yml`, `scripts/vnb_roundtrip.mjs`).

### Idiomas e edição censurada no build (M5-04)

- `project.json → build.locales` limita os idiomas do build ([BS §5.3](../docs/specs/05-build-system-specification.md)): só esses `locales/<idioma>.json` são gerados e `bundle.project.locales` traz a mesma lista (na ordem de `project.locales`), então o `content_hash` muda com ela. Sem o campo entram todos. O `compile_bundle.py` faz o mesmo.
- `--edition censored` (BS §5.4) tira os originais: [`stage.ts`](src/bundle/stage.ts) (`assetFilesFor`, `stageAssets`) não copia o arquivo de um asset com `censored.hide`, e o de um com `censored.replace_with` nem é referenciado, pois o bundle aponta para a substituta.
- `vnstudio compile [--edition standard|censored] [--stage] <projeto> <saída> [<plugin>...]` valida, compila e, com `--stage`, copia os assets. É o equivalente em TypeScript do `compile_bundle.py`; o `vnstudio build` completo é o M5-11.

## Validador de conteúdo (M5-01)

`vnstudio validate [--export] [--json] <projeto> [<plugin>...]` aplica as regras do Content Validator (Data Model §11, UI Spec §11, spec 09 §5): todos os códigos S, R, T, P, W e U. `--export` liga as regras de exportação (R021, P013; W013 e U009 viram erro). Sai com 1 se houver erro.

O código fica em [`src/validate/`](src/validate/) e é um porte fiel de [`docs/specs/tools/validate.py`](../docs/specs/tools/validate.py), a implementação de referência (Req §14). Cada diagnóstico traz `code`, `where`, `detail` (o texto técnico, igual ao do Python) e `message`, uma frase em linguagem simples (Req §6, [`messages.ts`](src/validate/messages.ts)). A API (`validateProject`) é a que o Studio vai usar na validação contínua (M6-03).

Para dar o mesmo resultado que o Python, o leitor de JSON separa `2` (int) de `2.0` (float), e a verdade, o `repr()` e a ordem seguem as do Python ([`py.ts`](src/validate/py.ts)). Os schemas vêm de `docs/specs/schemas/` (ou de `cli/schemas/` no pacote; `VNSTUDIO_SPECS` aponta outra pasta) e são conferidos com o Ajv (JSON Schema 2020-12, sem conferir `format`, como o `jsonschema` do Python), com mensagens em português.

**Paridade com `validate.py`.** [`scripts/validate_parity.py`](scripts/validate_parity.py) monta os 143 casos de `test_validate.py` mais o exemplo limpo e grava o que o Python acusa; [`parity.test.ts`](src/validate/parity.test.ts) roda o validador TypeScript nas mesmas pastas e exige os mesmos diagnósticos (para S000 e P004, que vêm da biblioteca de JSON Schema, compara código e local). Precisa de Python com `jsonschema`; sem ele o teste é pulado localmente. Na CI roda sempre, na workflow [`cli-validate.yml`](../.github/workflows/cli-validate.yml).

```bash
pip install 'jsonschema>=4.18'
npm test -w @vnstudio/cli                    # inclui os 144 casos de paridade
node cli/dist/bin/vnstudio.js validate docs/specs/examples/demo-project docs/specs/examples/fishing-plugin
```

Pendência fora desta pasta: o pacote npm precisa de `cli/presets/` (W021 e W024 leem os presets); hoje `sync_generated_copies.py cli` só gera `cli/schemas/`. No monorepo o validador lê `docs/specs/presets/`.

`vnstudio export <staging> [--platform windows,linux,macos,web] [--out <pasta>] [--delivery <pasta>] [--godot <caminho>]` ([Build System §7](../docs/specs/05-build-system-specification.md)) roda o import do Godot (guardando o cache de import, §6.3) e `godot --headless --export-release` por plataforma, e monta as entregas `<nome>-<versão>-windows.zip`, `-linux.tar.gz`, `-macos.zip` e `-web.zip` (sufixo `-debug` em staging de debug). Precisa do Godot 4.7.2 e dos templates de exportação oficiais instalados. Falha em uma plataforma (B001, B007) não impede as outras; sai com 0, 3 se alguma falhou ou o import falhou, 2 por uso errado. O workflow `cli-export.yml` exporta as quatro plataformas de um projeto de teste.

## `vnstudio build` (`src/build/build.ts`, `manifest.ts`, `signing.ts`, `icons.ts`, M5-11)

O comando inteiro do [Build System §3](../docs/specs/05-build-system-specification.md): valida (`--export`), confere o espaço em disco (B013), resolve os plugins do lock (B002, B003, B015), compila o bundle, monta o staging, roda o `--vn-selfcheck` (só em `--debug`, BS §12), exporta cada plataforma, assina e entrega, e grava `build-manifest.json` (validado contra `build-manifest.schema.json` antes de gravar) e `build-report.txt` na pasta de saída (`<Documentos>/VN Studio Builds/<project_id>/<versão>/`, ou `--out`).

```bash
vnstudio build ../gd-vn-studio-demo --platform linux,web [--out <pasta>] [--debug] [--keep-staging] [--offline] [--json] [--new-save-key] [--edition standard|censored] [--godot <exe>]
```

`--json` imprime o manifesto em stdout e manda o resto para stderr. Códigos de saída (BS §11): `0` tudo gerado; `1` validação ou asset ilegível (B005); `2` pré-requisito ou dependência ausente (B001, B002, B003, B004, B012, B013, B014, B017) ou uso errado; `3` falha de import, verificação ou export (B006, B007); `4` erro interno. Falha de uma plataforma não impede as outras: o manifesto lista só as entregas geradas e os avisos trazem o que faltou.

Escolhas onde a spec é omissa:

- **Ícones.** Do PNG de `build.icon` o staging gera `export_icons/icon.ico` (16 a 256 px, PNG dentro do `.ico`) e `icon.icns` (`ic07` a `ic10`, até o tamanho da origem) sem dependências, e o preset de Windows e macOS aponta para eles. Assim o Windows não depende do `rcedit` para o ícone. PNG de 8 bits sem entrelaçamento; outro formato vira aviso e o Godot usa o ícone do `project.godot`.
- **Assinatura.** Perfis em variáveis de ambiente (BS §11): `VNSTUDIO_SIGN_WINDOWS_CERT` (`.pfx`), `_PASSWORD` e `_TIMESTAMP_URL` (usa `osslsigncode`); `VNSTUDIO_SIGN_MACOS_IDENTITY` (usa `codesign` e `ditto`, só em um Mac). Sem perfil ou sem a ferramenta, a plataforma sai sem assinatura, com o aviso **B010** e `signed: false`. O cofre do sistema é do Studio. Linux e Web não têm assinatura de código no v1.
- **Selfcheck em release.** O runtime de release não inclui o `--vn-selfcheck`; o build de release registra um aviso e o de `--debug` roda a verificação (falha: B006, código 3).
- **Resultado para o Studio.** `--result-json <arquivo>` grava o resultado completo (`BuildResultJson`, `src/build/result.ts`): código de saída, o erro que parou o build, o manifesto e, por plataforma, sucesso ou falha (`B001`/`B007`), tamanho, duração, assinatura, avisos e o fim do log do Godot. O manifesto só lista as entregas geradas; o assistente de exportação (Req §7.2) precisa do resto.
- **Pasta de saída.** Gerar de novo a mesma versão sobrescreve só as entregas e o manifesto da pasta; a confirmação do §9.1 é do assistente do Studio, a CLI não pergunta.

## CLI `vnplugin` (`src/vnplugin/`, M5-12)

Os comandos do [Plugin SDK §13.1](../docs/specs/03-plugin-sdk-specification.md), menos `publish` e `revoke` (M5-13).

| Comando | O que faz |
|---|---|
| `create <nome> [--id publisher.nome] [--namespace ns] [--targets runtime,editor] [--embedded <projeto>]` | Gera o projeto de desenvolvimento do SDK §2.4 (`project.godot`, `sandbox/`, `.vnplugin/godot.json`, `.gitignore`, o addon `vn_runtime_sdk/`, `vn_plugins/<ns>/` com manifesto, README, LICENSE, CHANGELOG, uma atividade e um teste). Com `--embedded`, cria em `plugins/<nome>/` do projeto de VN e registra o plugin em `plugins.json` e no lock (`embedded: true`) |
| `doctor [--fix]` | Versões do CLI, Node, Godot fixado (4.7.2) e Runtime SDK; `--fix` restaura `addons/vn_runtime_sdk/` e `.vnplugin/godot.json` |
| `godot install` / `godot open` | Baixa o editor oficial (SHA-512 da Release conferido) para `~/.vnstudio/godot/<versão>/` / abre o projeto nele |
| `link <projeto-de-VN>` | Grava o vínculo em `.vnstudio/plugin-lock.local.json` do projeto (`link: true`, `trust: local`, sem `integrity`) e o projeto em `.vnplugin/local.json` |
| `validate [--project <pasta>] [--json]` | Schema do manifesto, entrypoints, P011, P012, W007, W009 e a faixa de Godot. Com `--project`, valida o plugin dentro do projeto de VN |
| `test [--filter <texto>] [--runtime\|--editor]` | Godot headless com `--fixed-fps 60` rodando o `VNPluginTestRunner`; e `npm test` em `editor/` quando há `tests/editor/` |
| `package [--out <pasta>]` | Valida e grava `<id>-<versão>.vnplugin` reprodutível, mostrando o `integrity` |
| `install <fonte> [--project <pasta>] [--id <id>] [--version <faixa>]` | `<id>` do catálogo oficial, `github:<owner>/<repo>` (com `--id`), `path:<pasta>` ou um `.vnplugin` (copiado para `vendor/plugins/`); atualiza `plugins.json` e o lock, e desfaz `plugins.json` se o lock não fecha |

O Godot vem de `--godot`, de `VNSTUDIO_GODOT`, do instalado por `godot install` ou do `godot` no PATH. O addon do SDK vem de `--sdk`, de `VNSTUDIO_SDK`, do monorepo ou de uma cópia `sdk-addon/` do pacote.

O `validate` sem projeto usa dois códigos que só a CLI emite por enquanto: `W026` (`compatibility.godot` não inclui o Godot fixado, SDK §2.4) e `W027` (`editor/dist/` ainda não compilado, mas há `editor/src/`).
