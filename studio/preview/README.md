# Painel do Preview

Ponte entre o Studio e o runtime exportado para Web, que roda neste painel do webview ([Preview Protocol §1.1](../../docs/specs/07-preview-protocol.md)). A ponte usa `vnPreview.send` / `vnPreview.onmessage`, com o mesmo JSON-RPC da janela nativa.

O painel (M6-10) fala com o runtime pelo protocolo JSON-RPC da spec 07. Com o runtime embutido no Studio (M6-14, abaixo), o painel fala com o Godot real; o dublê em [`double/`](double/) fica para os testes e para o Studio rodado sem o runtime embutido (`npm run dev`).

## Dublê do runtime (`double/`, M0-09)

Um runtime falso em TypeScript que fala o JSON-RPC da spec 07, para os testes e para desenvolver o Preview, o painel "por que não apareceu" e o Editor de telas sem o runtime Web.

```ts
import { FakePreviewRuntime, demoStory, installFakeBridge } from '../preview/double';

// Como o painel: instala window.vnPreview com send/onmessage.
const { bridge, runtime } = installFakeBridge(window);
bridge.onmessage = (text) => console.log(JSON.parse(text));
bridge.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'session.hello', params: { protocol: '1.0' } }));

// Como a janela: token obrigatório, fechamento 4401 em onclose.
const win = new FakePreviewRuntime({ story: demoStory(), transport: 'window', token, platform: 'windows' });
```

| Arquivo | Conteúdo |
|---|---|
| `FakePreviewRuntime.ts` | O dublê: estados (§2), `hello` e autenticação (§1.1, §1.2), todos os métodos do §3, erros do §6, notificações com `seq`/`phase` na ordem do §4.2, `GameState` (§5), `storage.write` no painel com `user_data: "project"` (§1.4), recarga incremental e completa |
| `logic.ts` | Variáveis com as validações de escrita do RT §6.2, condições, expressões e efeitos: o mínimo para andar pelas cenas |
| `story.ts` | `demoStory()`: o projeto de exemplo das specs, com as cenas lidas de `docs/specs/examples/demo-project` e as avaliações do Scheduler gravadas; `DEMO` tem os ids |
| `bridge.ts` | `installFakeBridge(window)`: a ponte `vnPreview` do painel ligada ao dublê |
| `schema.ts` | Validação com o Ajv contra `docs/specs/schemas/preview-protocol.schema.json` (só testes e Node) |
| `recordings/` | Notificações gravadas (`log`, `plugin.*`, `error`, `storage.delete`, `session.closing`), repetidas com `runtime.replay()` |
| `testing.ts` | Cliente mínimo para os testes |

**Validação na CI.** Os testes (`npm test`, workflow `studio.yml`) criam o dublê com `validator: loadProtocolSchema()`: cada mensagem que ele monta é validada antes de sair, contra a forma geral do schema e, nas respostas, contra `$defs/<Método>_result`; uma mensagem inválida lança. Depois de cada teste, tudo o que saiu é validado de novo e os `seq` são conferidos. O Ajv compila com `new Function`, que a CSP do Studio não permite, então no app o dublê roda sem validação.

**O que o dublê não faz.** Não roda o Scheduler: em cada ponto de seleção usa a próxima avaliação gravada do capítulo (`DoubleChapter.selections`) e, quando elas acabam, sai do capítulo. Não valida `params` e `payload` de atividades contra os schemas do plugin, não sorteia (`random_int` devolve o mínimo), não agrupa notificações (`batch`, opcional no §4.1) e não desenha nada. Em `preview.step`, uma fala esperando o jogador conta como avançada; escolha, interação e atividade esperam `preview.input`. Num `interact`, `advance` usa a saída (`exit`), que não tem id. Em `LOADED`, `preview.get_state` responde `preview: "PAUSED"`, porque o schema só aceita `RUNNING` ou `PAUSED`.

## Painel do Preview (M6-10)

| Arquivo | Conteúdo |
|---|---|
| `urls.ts` | Origem do `vnpreview` por sistema (`vnpreview://localhost` no macOS e no Linux, `http://vnpreview.localhost` no Windows) e as URLs dos três prefixos (`/runtime/`, `/project/assets/`, `/project/preview/narrative/`) |
| `client.ts` | Cliente JSON-RPC 2.0 sobre a ponte `vnPreview` (`send` / `onmessage`), com os 16 métodos do §3 tipados pelo schema, `PreviewRpcError` com o `data.code` do §6 e conferência de `seq`. Mensagem malformada da página é ignorada e registrada |
| `transport.ts` | `IframeTransport` (página do runtime num iframe, `postMessage` `to-runtime` / `from-runtime`, só aceita a janela do iframe) e `doubleTransport` (dublê do M0-09) |
| `session.ts` | `PreviewSession`: `hello`, bundle em `.vnstudio/preview/narrative/`, `load`, recarga incremental a cada edição, todos os métodos, modo stream, log e `storage.*` |
| `project-input.ts` | Lê o projeto pelo `ProjectFs` para a entrada do compilador do bundle (mesmo resultado que `loadProject` da CLI). O modelo do M6-02 o substitui |
| `bundle-files.ts`, `user-files.ts` | Grava o bundle canônico (JCS) e aplica `storage.write` / `storage.delete` só dentro de `.vnstudio/preview/user/` |
| `PreviewPanel.tsx`, `store.ts` | Barra (iniciar, parar, pausar, passo, **Modo stream**, recarregar do disco) e a sessão ativa para os editores chamarem `update` |

**Recarga a cada edição.** `session.update(input)` recompila entidade por entidade (`planReload`, M5-02) e manda em `preview.reload` só as trocas que mudaram (`patch`). Vão por recarga completa (`bundle_url` + `changed`): mudança em `/project`, `/variables`, `/aliases`, nos idiomas ou em `plugins.json`; patch recusado com `BUNDLE_INVALID`; e uma a cada 50 incrementais, para conferir memória e disco (PP §3). Edições que chegam juntas se enfileiram e só a última vale.

**Protocolo `vnpreview` (lado nativo).** `src-tauri/src/vnpreview.rs` serve só o projeto aberto, pelo mapa fixo de três prefixos; qualquer outro caminho dá 404, e segmentos com `..`, separadores, `:` ou NUL, ou links que saem da pasta, são recusados. `.wasm` sai com `application/wasm`. O Studio troca o mapa ao abrir e fechar o projeto (`preview_open_project`, `preview_close_project`).

## Preview em janela e modo desenvolvedor (M6-11)

O mesmo `PreviewSession` fala com o runtime nativo ([PP §1.2](../../docs/specs/07-preview-protocol.md), [Plugin SDK §12.3](../../docs/specs/03-plugin-sdk-specification.md)). A diferença está no transporte e nos caminhos.

| Arquivo | Conteúdo |
|---|---|
| `src-tauri/src/preview_window.rs` | Escolhe uma porta livre em `127.0.0.1`, gera o token (32 bytes, hex) e abre o Godot embutido com `--main-pack runtime-preview.pck -- --vn-preview-port --vn-preview-token`, mais `--vn-user-dir <projeto>/.vnstudio/preview/user` com "Manter saves do Preview" e `--remote-debug tcp://127.0.0.1:<porta>` no modo desenvolvedor (padrão 6007, antes do `--`). A janela abre com `--resolution` e `--position` (antes do `--`): a resolução do jogo (`settings.resolution`, padrão 1920×1080), reduzida sem distorcer até caber em 80% da área útil do monitor do Studio, e centralizada nela; sem isso o Godot abria em 1920×1080 e, num monitor do mesmo tamanho, a barra de título ficava fora da tela (F1.9). Um processo por vez; fechar o Preview ou o Studio o encerra. Em desenvolvimento, `VNSTUDIO_GODOT` e `VNSTUDIO_PREVIEW_PCK` apontam o binário e o pacote |
| `window-transport.ts` | WebSocket em `127.0.0.1:<porta>`, um quadro por mensagem; tenta de novo enquanto o runtime sobe (até 15 s, para se o processo morreu); entrega o fechamento (`4401` token, `4409` outra conexão) em `onclose` |
| `preferences.ts` | Modo desenvolvedor, porta do depurador e "Manter saves do Preview" (`localStorage`) |
| `urls.ts` (`windowUrls`) | `bundle_path` e `assets_base` como caminhos absolutos do sistema, sem `vnpreview://` |

Na janela, o `hello` leva o `token`, o `load` usa `bundle_path` (não `bundle_url`) e os saves vão direto para `--vn-user-dir`, então não há `user_files` nem `storage.*`. Com o modo desenvolvedor ligado, "Abrir Preview" abre a janela, e o status mostra a porta do depurador; sem Godot embutido (Studio de desenvolvimento sem o passo da M6-14) o botão fica desligado e o painel continua no dublê.

## Preview real no Studio (M6-14)

O instalador embute o runtime do Preview ([spec 09 §1](../../docs/specs/09-repositories-and-code-layout.md), [PP §1.1, §1.2](../../docs/specs/07-preview-protocol.md)): o export Web (painel), o `runtime-preview.pck` e o Godot (janela). Os três vêm da release do runtime (M4-09) e não dependem de baixar nada.

| Arquivo | Conteúdo |
|---|---|
| `scripts/stage-preview-runtime.mjs` | Copia o export Web, o `.pck` e o Godot para `src-tauri/resources/runtime-preview/` e `src-tauri/resources/godot/` (fora do Git), confere os arquivos do export e recusa caminhos que nunca entram num artefato (spec 09 §1.2) |
| `src-tauri/tauri.preview.conf.json` | Acrescenta essas duas pastas aos recursos do instalador: `npx tauri build --config src-tauri/tauri.preview.conf.json` |
| `integration/real-runtime.integration.ts` | Teste com o Godot de verdade (`npm run test:preview-real`) |

```bash
# na raiz do repositório, com o Godot 4.7.2 instalado
python docs/specs/tools/sync_generated_copies.py runtime
godot --headless --path runtime --import
godot --headless --path runtime --export-release "Web" ../build/runtime-web/index.html
godot --headless --path runtime --export-pack "Preview (pck)" ../build/runtime-preview/runtime-preview.pck
cd studio && npm run preview:stage -- --web ../build/runtime-web --pck ../build/runtime-preview/runtime-preview.pck --godot "$(which godot)"
```

Em desenvolvimento, `VNSTUDIO_PREVIEW_RUNTIME` aponta a pasta do export Web, e `VNSTUDIO_GODOT` e `VNSTUDIO_PREVIEW_PCK` o binário e o pacote, sem copiar nada. Sem o runtime embutido o painel continua no dublê (`preview_runtime_available`), e o botão "Abrir em janela" fica desligado (`preview_window_available`).

**Teste de integração.** Com `VNSTUDIO_GODOT` e `VNSTUDIO_PREVIEW_PCK`, `npm run test:preview-real` abre o Godot com o `.pck` pelos mesmos argumentos do Studio e conversa com o `PreviewSession` pelo `WindowTransport`: `hello` com token, `load` do bundle da demo, recarga incremental de uma fala (p95 abaixo de 100 ms), `--remote-debug` conectando no depurador, modo stream e `preview.explain_selection` no formato que o painel de disponibilidade lê. A workflow `studio-preview-real.yml` roda isso a cada mudança no Studio ou no runtime.
