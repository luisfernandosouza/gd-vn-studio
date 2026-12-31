# Studio

Editor de visual novels: Tauri 2 + React + TypeScript (ADD §2.1, [spec 09 §1](../docs/specs/09-repositories-and-code-layout.md)).

| Pasta | Conteúdo |
|---|---|
| `src/` | Interface (React): Project Manager, configurações, documento (M6-02), editor de cenas (M6-05), gerenciador de capítulos e cenas (M6-04), Editor de telas (M7-01), histórico (M7-07), assistente de exportação (M7-06) |
| `src-tauri/` | Processo nativo (Rust): arquivos, Godot embutido, Git (`git.rs`) |
| `preview/` | Painel do Preview: protocolo `vnpreview`, cliente JSON-RPC, recarga incremental e barra com o modo stream ([Preview Protocol §1.1](../docs/specs/07-preview-protocol.md), M6-10) |
| `scripts/` | Scripts do build (ícones gerados) |

Os schemas e os presets não são copiados à mão para cá: o build do Studio os lê de `docs/specs/schemas/` e `docs/specs/presets/` (spec 09 §1 e §1.2).

## Bibliotecas

Só as aceitas no [README das specs](../docs/specs/README.md) (2026-11-14): React Flow, Zustand + Immer, Ajv, CodeMirror/Monaco. O esqueleto já usa Zustand + Immer para o estado (`src/state/`); as outras entram com as tarefas que precisam delas.

## Atualização do Studio

`src/updater/` avisa de uma versão nova ao abrir: faixa no topo com **Atualizar agora** e **Depois**. Nada é baixado nem instalado até o autor aceitar; "Depois" fecha o aviso e o Studio pergunta de novo na próxima abertura. Sem rede ou sem atualizador (desenvolvimento), nada aparece.

- O app consulta `releases/download/studio-updater/latest.json` (Release fixa, atualizada a cada `studio-v*` estável; `releases/latest` pode ser a de outro componente). O `latest.json` e os pacotes são assinados; o app só instala o que bate com a chave pública embutida.
- O plugin `updater` do Tauri só é registrado quando a configuração tem `plugins.updater` (`lib.rs`). A CI de release gera `tauri.updater.conf.json` (fora do Git) com a chave pública da variável `TAURI_UPDATER_PUBKEY` e assina com o secret `TAURI_SIGNING_PRIVATE_KEY` (e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, se a chave tem senha). Para criar o par de chaves: `npx tauri signer generate -w ~/.tauri/vnstudio.key`.
- Windows usa o instalador NSIS (`-setup.exe`), Linux o AppImage e macOS o `.app.tar.gz`; o `.deb` e o `.rpm` continuam sendo atualizados pelo gerenciador de pacotes.

## Project Manager (M6-01)

`src/project-manager/` cria, abre e atualiza projetos (Data Model §2 e §12, spec 09 §3.4, Req §2):

- **Novo projeto** grava a estrutura do Data Model §2, um arquivo por entidade: `project.json`, `variables.json`, `assets.json`, `plugins.json`, `plugin-lock.json`, `theme.json` (preset `classic`), um capítulo e uma cena inicial com UUIDv7, as pastas vazias e o `.gitignore` do Studio. O teste `validator.test.ts` roda `docs/specs/tools/validate.py` (também com `--export`) no projeto gerado em cada idioma do produto; na CI, a falta do Python com `jsonschema` é erro.
- **Abrir** confere `format_version`: mesmo MAJOR abre (MINOR mais novo abre com aviso), MAJOR mais novo não abre, MAJOR mais velho mostra o plano de migração.
- **Migrar** encadeia os migradores de `migrate.ts` (lista vazia no formato 1), mostra o diff, guarda uma cópia em `.vnstudio/backups/` e exige confirmação explícita quando a migração apaga dados.
- **`.gitignore`**: o bloco `# Visual Novel Studio` é criado e mantido ao criar e ao abrir, sem mexer nas linhas do autor.

O disco é acessado só pela interface `ProjectFs`: no app, os comandos `pm_*` de `src-tauri/src/project_fs.rs` (gravação atômica); nos testes, `MemoryFs`. O seletor de pasta usa `tauri-plugin-dialog`.

## Configurações do projeto (M7-10)

`src/settings/` edita tudo o que `project.json` aceita (Data Model §2), sem JSON: título, versão, autores, idiomas, resolução base e tamanhos de janela, modo de tela, FPS, velocidade do texto, salvamento automático, `reproducible_rng`, formato de números, capítulo inicial e ordem, seleção de cenas, grupos de exclusividade, finais, modo stream (`content_filter`), galeria, eventos `story.*`, exportação e versão do runtime. A tela edita uma cópia; **Salvar** confere os valores (`model.ts`) e grava `project.json` de forma atômica. O teste `validator.test.ts` roda `validate.py` num projeto com todas as opções preenchidas.

A seção de acessibilidade mostra o contraste de `theme.colors.text` sobre `theme.colors.panel` e avisa abaixo de 4,5:1 (Req §12). O painel costuma ser translúcido, então a conta usa o pior caso entre cena toda preta e toda branca atrás dele.

## Histórico, recuperação e Git opcional (M7-07)

`src/history/` implementa o Req §8:

- **Histórico** (`points.ts`): `.vnstudio/history/` guarda cada arquivo JSON do projeto uma vez por hash SHA-256 (`objects/`) e cada ponto como um manifesto `arquivo → hash` (`points/`), gravado por último e de forma atômica. Pontos automáticos nascem a cada sessão, antes de uma migração e depois de uma recuperação (outros gatilhos, como instalação de plugin e build, chamam `tryCreateAutoPoint`); pontos nomeados são do autor. Um automático idêntico ao último não é criado.
- **Restaurar** guarda o estado atual (`before-restore`), regrava os arquivos do ponto pelo diário do autosave e cria **outro ponto** (`restore`); nada é apagado.
- **Retenção** (`applyRetention`): nomeados, de build e de restauração ficam para sempre; os automáticos ficam 30 dias e depois só o mais recente de cada semana. Os objetos sem ponto são recolhidos. O espaço usado aparece no painel.
- **Desfazer e refazer** (`document/DocumentBar.tsx`, `history-keys.ts`): uma barra acima de todos os editores mostra Desfazer e Refazer com o nome da ação ("Desfazer: Mover nó"). Ctrl+Z / ⌘Z desfaz e Ctrl+Shift+Z, ⌘⇧Z ou Ctrl+Y refazem em qualquer editor e em qualquer foco, inclusive campos de texto; os campos JSON (`data-native-undo`) ficam com o desfazer do próprio texto. Os nomes das ações ainda vêm dos comandos, em português.
- **Estado da gravação** (`SaveIndicator`, na mesma barra): "Tudo salvo", "Salvando…" e, se a gravação falhar, o motivo com "Tentar de novo" (o autosave também tenta sozinho a cada 2 s).
- **Erros isolados** (`ui/ErrorBoundary.tsx`): cada editor, o painel Problemas e o Preview ficam dentro de um `ErrorBoundary`; um erro de renderização mostra "Recarregar este editor" e "Copiar detalhes" e o resto do app continua. Na raiz, "Recarregar o Studio" grava o pendente antes de recarregar a interface.
- **Fechar a janela** (`document/close-guard.ts`): o pedido de fechar espera a gravação do que estiver pendente (até 10 s); se a gravação falhar ou demorar, o Studio pergunta antes de sair. A atualização automática também grava antes de instalar.
- **Recuperação**: o autosave grava o lote no diário `.vnstudio/journal.json` antes de tocar nos arquivos; ao reabrir, `loadLogicalDocument` refaz o lote (`recovered`) e o Studio cria um ponto `recovery`.
- **Git** (`git.ts`): só aparece se a pasta estiver num repositório. O ponto nomeado vira commit; **Enviar** faz commit e push; **Receber** faz `fetch` e `merge --no-commit`, e cada arquivo em conflito é uma entidade (cena, personagem…), mostrada pelo nome, em que o autor escolhe "manter a minha" ou "manter a recebida". O Git é o do sistema, chamado pelo comando `git_run` (subcomandos permitidos só os do histórico).

## Validação contínua (M6-03)

`src/validation/` roda o Content Validator em TypeScript (o de `cli/src/validate/`, o mesmo do `vnstudio validate`, com paridade com `validate.py`) sobre o **documento em memória**, sem esperar a gravação: o plano de gravação do autosave gera os arquivos numa pasta virtual (`files.ts`), mais o que o documento não guarda (`plugin-lock.json` e as pastas de plugins `path:`, `external.ts`), os schemas e os presets do Studio (`specs.ts`). Cada edição agenda uma nova rodada (300 ms depois da última; digitar vira uma só) e o painel **Problemas** (`ProblemsPanel`) se atualiza sozinho.

- **Mensagem** (Req §6): a frase do validador com o "onde" trocado por títulos e nomes ("o passo 3 da cena “Praia”"); o texto técnico fica em "Detalhes". As frases estão só em português (`cli/src/validate/messages.ts`); a interface do painel segue o idioma do Studio.
- **Ir até lá** (`locate.ts`): o "onde" do validador vira um `RevealTarget` (`src/navigation/reveal.ts`: cena e passo, capítulo, personagem, tela e elemento, cenário e objeto, variável, asset, plugin, tradução, tema, projeto). Cada editor observa `useReveal` e abre o alvo que é dele; `reveal` e `clear` são o contrato. Hoje `project`/`theme` abrem as Configurações e `scene` abre o editor de cenas (M6-05) na cena e no passo; os demais editores entram nas tarefas M6-04, M6-06 a M6-09.
- **Plugins** (SDK §10.4.1): o `guard` do documento recusa a edição de um plugin que cria erro novo (`VNError VALIDATION_FAILED`); edições do Studio nunca são recusadas.

## Editor de cenas (M6-05)

`src/scene-editor/` edita o corpo das cenas (Data Model §8.2) sobre o documento do M6-02, em duas vistas do mesmo dado:

- **Roteiro**: a lista plana de nós na ordem do array, com a fala e o personagem editáveis na linha, e menus para inserir, mover e remover passos de qualquer um dos 14 tipos (`line`, `choice`, `effects`, `branch`, `jump`, `background`, `interact`, `show`, `hide`, `audio`, `wait`, `emit`, `plugin`, `end`). Mover (↑ ↓) recorta o passo e o encaixa no lugar novo sem mudar as ligações dos outros passos: onde a ligação implícita mudaria, grava `next` explícito (`move.ts`, regra D3 do roadmap). Se o passo movido sai do fluxo, ou é destino de um desvio que passa a continuar em outro lugar, o Roteiro avisa.
- **Grafo** (React Flow): um cartão por nó, uma alça de saída por desvio (`next`, opções, hotspots e `exit`, casos e `else`, `goto`, `on_fail`, `outcomes` e `on_error` de plugin). Arrastar grava a posição em `editor`; puxar de uma alça a outro nó liga o desvio; Backspace desfaz a ligação. O fluxo sequencial (nó seguinte do array) não grava `next`.

Cada ação é um comando (`commands.ts`) que devolve JSON Patch; é um passo de undo (digitar numa fala junta as letras num passo só) e entra no salvamento contínuo. O inspetor (`inspector-spec.ts`) é declarativo: campos de cada tipo, listas e os campos comuns (`next`, `note`, `censor`). Referências são escolhidas por nome numa lista (personagem, asset, cenário, nó). Condições e efeitos aparecem como frases (M6-06, abaixo); só `area`, `payload`, `params` e `on_result.outcomes` ainda são JSON. Nesses campos, o texto que não grava (JSON inválido ou recusado pela validação) fica no campo com o motivo, sobrevive a trocar de passo (`json-drafts.ts`) e só some ao gravar ou em "Descartar meu texto"; o editor lista os passos com texto pendente.

O teste `acceptance.test.ts` é o aceite do M6-05: apaga as cinco cenas da demo, recria cada uma só com os comandos do editor e confere que cada cena compilada e o `content_hash` do bundle são iguais aos originais.

## Gerenciador de capítulos e cenas (M6-04)

`src/chapter-manager/` edita os metadados de agendamento sobre o documento do M6-02, sem JSON (Data Model §7 e §8.1, Req §3.2):

- **Capítulo**: título, cena de abertura (`entry_scene`), o que fazer quando nenhuma cena pode acontecer (`on_exhausted`, com a cena de reserva obrigatória em `scene`), próximos capítulos com prioridade e grupos de exclusividade ("Só uma destas cenas pode acontecer", com as cenas do grupo). `entry_scene` e `fallback_scene` só oferecem cenas do capítulo ou globais (R014); o id de grupo repetido no projeto é recusado (R015).
- **Cena**: as cinco predefinições do Req §3.2 (só quando outra cena chamar, evento único, evento importante, pode repetir, recheio de baixa prioridade) e o painel "Avançado" (`mode`, `priority`, `max_plays`/ilimitado, `cooldown`, `weight`, `order`, grupos e capítulo). A predefinição grava só os campos que define e preserva condições, grupos, peso e ordem. A prioridade aparece como Mínima / Baixa / Normal / Alta / Muito alta; valor fora da lista mostra o rótulo mais próximo e o número ("Normal (120)").
- Mover a cena de capítulo desfaz o vínculo de `entry_scene`/`fallback_scene` e tira a cena dos grupos do capítulo antigo.
- As condições de agendamento da cena, de conclusão do capítulo e de `next` usam o Condition Editor (M6-06), em frases; as de agendamento não oferecem variáveis `scene.*` (Data Model §8.1).

Cada ação é um comando (`commands.ts`) que devolve JSON Patch: um passo de undo e salvamento contínuo. O teste `acceptance.test.ts` é o aceite: esvazia o capítulo 1 da demo e o agendamento das suas cenas, remonta só com os comandos do gerenciador e confere que o bundle (e o `content_hash`) é igual ao original.

## Desenvolvimento

Precisa de Node 22 e Rust estável, mais as [dependências do Tauri](https://v2.tauri.app/start/prerequisites/) do sistema (no Linux, WebKitGTK 4.1).

O Studio é um pacote do workspace npm da raiz (M0-06): as dependências são instaladas uma vez, na raiz, e os tipos dos dados do projeto (`Scene`, `Variable`…) vêm de [`@vnstudio/plugin-schema`](../sdk/plugin-schema/README.md), gerados de `docs/specs/schemas/`.

```bash
npm ci                   # na raiz do repositório
cd studio
npm run tauri dev        # app com recarga da interface
npm run lint             # ESLint
npm run typecheck        # TypeScript
npm test                 # testes unitários (Vitest)
npm run tauri build      # build de release
```

### Auditoria de interface (F6.4 e F6.5)

`scripts/audit-ui.mjs` abre o Studio num Chromium (Playwright), sem Tauri, com um projeto em memória (`harness/`, não entra no app), e confere em cada aba e em cada menu/painel, nas cinco resoluções de referência (960×600, 1280×720, 1456×819 a 125%, 1920×1080, 2560×1440) e nos temas claro e escuro: rolagem horizontal da página e conteúdo fora da janela, contraste e atributos `aria` (axe-core, WCAG 2.1 A/AA), foco visível em toda parada da tabulação e `tabindex` positivo. Sai com erro se achar algo.

```bash
npm run dev &                       # servidor do harness, porta 1420
npm run audit:ui                    # todas as resoluções (alguns minutos)
npm run audit:ui -- --only 960x600 --shots /tmp/telas
```

O Playwright com Chromium precisa estar instalado (`PLAYWRIGHT_PATH` aponta o módulo, se não for o global).

### Instaladores (M8-03)

O instalador leva tudo para abrir e exportar **sem internet** (spec 09 §1, §1.2; README das specs, "Godot embutido no Studio", ~150–250 MB): o runtime do Preview e o Godot (`scripts/stage-preview-runtime.mjs`, M6-14) e, de `scripts/stage-installer.mjs`, o Node, a CLI `vnstudio` compilada com só as dependências de produção, o template do runtime e o addon do Runtime SDK, os schemas e os presets (copiados de `docs/specs/`) e os templates de exportação de release do Godot 4.7.2 (Windows, Linux, macOS e Web). O script recusa `tests/`, `docs/`, `spikes/`, `.md` e mídia fora dos presets. Tudo vai para `src-tauri/resources/` (fora do Git) e `src-tauri/tauri.installer.conf.json` o põe no instalador.

Na primeira exportação, `src-tauri/src/embedded.rs` copia os templates para a pasta de dados do Godot (`~/.local/share/godot/export_templates/`, `~/Library/Application Support/Godot/export_templates/` ou `%APPDATA%\Godot\export_templates\`) e o assistente roda o Node embutido com a CLI embutida e `--godot` apontando o Godot embutido. `VNSTUDIO_CLI` e `VNSTUDIO_GODOT` continuam valendo em desenvolvimento.

A workflow [`studio-installers.yml`](../.github/workflows/studio-installers.yml) gera o `.msi` e o `.exe` (Windows), o `.dmg` (macOS) e o `.deb`, o `.rpm` e o `.AppImage` (Linux). No Linux ela confere o conteúdo do `.deb` e exporta o projeto de teste numa rede sem acesso (`unshare --net`). A release (`studio-v*`, [`release.yml`](../.github/workflows/release.yml)) chama essa workflow e publica os arquivos. Assinatura de código dos instaladores (Windows e notarização no macOS) fica para quando houver certificados; sem ela o sistema mostra o aviso de aplicativo não verificado.

Os ícones do app ficam fora do Git, porque o repositório não guarda imagens fora das pastas da spec 09 §1.1. `npm run icons` gera um ícone provisório de cor sólida em `src-tauri/icons/`; o `tauri dev` e o `tauri build` já chamam o script.

## CI

A workflow [`studio.yml`](../.github/workflows/studio.yml) roda lint, typecheck e testes, e faz o build no Windows, no macOS e no Linux. Em cada sistema ela abre o app com `VNSTUDIO_SMOKE_TEST=1`: a janela abre, a interface monta e avisa o processo nativo (comando `app_ready`), e o app sai com 0. Se a interface não montar em 90 segundos, o app sai com erro (`src-tauri/src/smoke.rs`).

## Condition Editor e efeitos em frases (M6-06)

`LogicEditor.tsx` troca o JSON de `visible_if`, `enabled_if`, `conditions`, `effects` e `on_result.effects` por frases (Req §3.1; Data Model §5 e §6): variável (agrupada por escopo, com nomes curtos), comparação (texto por tipo) e valor (caixa de seleção, número com os limites da variável, lista do enum). Há grupos "Todas / Pelo menos uma / Não é verdade que", atalhos ("a cena X já aconteceu", "o capítulo X foi concluído", "um evento aconteceu desde a última seleção") e comparação com outra variável do mesmo tipo. Efeitos são frases ("Aumentar Dinheiro em 100"), com valores literais, variáveis, cálculos aninhados, condicionais e `{result}` (só em `on_result`). `logic.ts` é o modelo puro (catálogo de variáveis, operadores por tipo, transformações imutáveis); o que o editor grava continua sendo o JSON do schema, e cada alteração é um passo de undo. Variáveis desconhecidas (ex.: de plugin) aparecem como estão, sem perder a referência.

O teste `logic.test.ts` é o aceite do M6-06: toda variável, operador, operação e expressão de condições e efeitos da demo é reconhecida pelo editor.

## Editor de telas (M7-01)

`src/menu-editor/` edita `ui/*.json`, `sets/*.json` e os estilos de `theme.json` sobre o documento do M6-02 (UI Spec §9, Req §11), sem JSON:

- **Painéis** (`ScreensPanel.tsx`, `LibraryPanel.tsx`, `LayersPanel.tsx`, `Canvas.tsx`, `Inspector.tsx`): telas ou biblioteca em cima das camadas, área de edição e propriedades da seleção. A página não rola; a área de edição se ajusta à janela.
- **Camadas** (`layers.ts`): linhas do painel, lugar de cada arraste, ordem de desenho e o campo `editor` (UI Spec §3.4). Sem React.
- **Telas do jogo** (`preset-screens.ts`): monta as telas do preset com os textos no idioma do projeto; "Personalizar" as copia para `ui/`.
- **Layout** (`layout.ts`, `measure.ts`, `theme-style.ts`): as mesmas contas do runtime, numa função pura que recebe as medidas de texto e imagem. `runtime-parity.test.ts` compara com as posições tiradas do Godot (`fixtures/runtime-rects.json`), com folga de 2 px. Ao mudar o layout no runtime ou as telas do gabarito, gere de novo com `scripts/runtime-rects.gd` (o uso está no começo do arquivo).
- **Área de edição** (`Canvas.tsx`, `ElementView.tsx`, `Backdrop.tsx`) na resolução base, com prévia em 16:9, 16:10, 21:9, 4:3 e retrato, área segura, zoom (`use-view.ts`), alças e encaixe com guias (`snap.ts`). Elementos `anchor: edge` mantêm a distância até a borda.
- **Edição direta**: `gesture.ts` diz para onde o arraste leva (raiz ou lugar num grupo), `edit.ts` transforma o gesto em campos do arquivo e tem os comandos de vários itens, `screen-actions.ts` tem copiar, colar, duplicar, excluir e ordem. Nenhum deles depende do React.
- **Biblioteca** (`library.ts`: categorias e busca) e **modelos de tela** (`templates.ts`: clássico, barra inferior, menu diegético). **Biblioteca de estilos** (`StyleLibrary.tsx`): aplica com um clique, cria a partir de outro e ajusta cores, forma e hover do estado escolhido (normal, hover, pressionado, desabilitado, foco).
- **Construtor de ações em frases** (`actions.ts`, `ActionBuilder.tsx`): "Ao clicar: abrir a tela “settings”". Em hotspot de cenário só aparecem as ações cosméticas (U004).
- **Cenários** (`set-target.ts`, `SetInspector.tsx`): o set vira uma tela que só existe na memória, os comandos de tela rodam sobre ela e o resultado volta para `sets/<id>.json`, só com os campos que mudaram.
- **Testar no jogo** (`preview/test-screen.ts`): grava, abre o Preview e mostra a tela com `preview.show_screen`.
- **Prévia ao vivo**: mouse, teclado e gamepad (D-pad, A, B), no idioma escolhido; Enter abre a tela de destino, Esc volta.
- **Checagens** (`checks.ts`): contraste do texto do estilo (4,5:1), elemento fora da tela em alguma proporção (U007), sem texto nem dica (U008), foco inalcançável e fora da área segura.

Cada ação é um comando de `model.ts` (JSON Patch, um passo de undo). O teste `acceptance.test.ts` é o aceite do M7-01: apaga `ui/title.json` e `sets/beach_title.json` da demo, recria os dois só com os comandos do editor e confere o mesmo `content_hash` do bundle. `compat.test.ts` personaliza e organiza todas as telas da demo e de um projeto novo e confere que o validador não acusa nada a mais.

## Assistente de exportação e relatório de build (M7-06)

`src/export/` implementa o [Req §7.1 e §7.2](../docs/specs/04-studio-authoring-requirements.md). `ExportWizard` tem seis etapas: **Validação** (regras de exportação; "Ir até lá" leva ao problema), **Informações** (versão, que cobre a R021, nome do executável, ícone PNG quadrado de 512 px ou mais, empresa), **Plataformas** (a tabela do §7.1 e, se o projeto tem conteúdo censurado, a edição: completa, só a censurada ou as duas em `completa/` e `censurada/`), **Proteção** (`save_tamper` e, em "Avançado", a criptografia do PCK), **Arquivos de exportação** e **Gerar**. Cada passo grava em `project.json` por `applyProjectSettings`, com um passo de undo.

- **Para e pede a chave.** Com `build.protection.save_key_id` e a chave fora deste computador, a etapa Proteção bloqueia (B017) em vez de gerar outra; gerar uma chave nova exige marcar a confirmação (`--new-save-key`). Depois do primeiro build de release o assistente grava o `save_key_id` do manifesto em `project.json` (BS §8.1).
- **Relatório.** `BuildReport` mostra, por plataforma, sucesso ou falha, tamanho, duração, "Mostrar na pasta", as versões usadas (Studio, runtime, Godot, plugins) e os avisos; códigos `B0xx` viram as frases do BS §13 e o log completo fica em "Detalhes".
- **Motor.** O build roda `vnstudio build --result-json` (comandos `export_*` em `src-tauri/src/export_native.rs`; a CLI vem de `VNSTUDIO_CLI`, do motor embutido no instalador ou do PATH). Atrás da porta `ExportIo` (`io.ts`) para teste.
- **Limites conhecidos.** Os templates do Godot que o Studio instala são os da versão fixada pelo runtime; com um build de outra versão do Godot a CLI devolve B001. A validação do assistente trata P002, P020 e U001 de plugins sem manifesto na memória como aviso; o build confere de verdade. O `.vnkey` se importa pelo botão "Importar chave de saves" da etapa Proteção, que usa o mesmo motor da CLI (`vnstudio save-key import`).
- **Histórico antes do build.** Antes de cada build o assistente cria um ponto automático no histórico (BS §9.3) e anota nele o `build_id` gerado; se o ponto não puder ser criado, o log do build diz o motivo e o build segue.

## E2E do app empacotado (F7.1, #333)

`e2e/app.e2e.mjs` abre o binário de verdade (`target/release/vn-studio`) pelo `tauri-driver` (WebDriver) e percorre: gerenciador de projetos, abrir um projeto recente (cópia da demo), abas dos editores, editar uma fala no editor de cenas (confere que o texto chegou ao disco), paleta Ctrl+K e a doca. `e2e/webdriver.mjs` é um cliente W3C mínimo, sem dependências.

Local (Linux): `sudo apt install webkit2gtk-driver xvfb && cargo install tauri-driver --locked`, `npx tauri build --no-bundle`, e então `xvfb-run -a bash -c 'tauri-driver & sleep 2; npm run test:e2e'` (o driver e o app precisam do mesmo display). Na CI, `.github/workflows/studio-e2e.yml` roda no Linux em todo PR; o Windows (com o Edge Driver da versão do WebView2) só roda a mão, por `workflow_dispatch`, porque a sessão do msedgedriver ainda não conclui (#333).
