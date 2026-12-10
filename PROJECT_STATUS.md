# Estado do projeto

- **Atualizado em:** 2026-12-10, sobre a `main` no commit `a822480` (depois dos PRs 257, 258 e 259).
- **Versões publicadas:** Studio 1.0.1; runtime, CLI, Runtime SDK e specs 1.0.0; Editor SDK 1.0.1 no código (tag `sdk-editor-v1.0.1` pendente); plugin `vnstudio.fishing` 1.0.0.
- **Verificação:** 426 testes do Studio passando (`npm test` em `studio/`); 35 checks verdes na `main`. O app empacotado só foi testado à mão no Windows (reteste da 1.0.1, 2026-12-09).
- **Plano:** [PROJECT_ROADMAP.md](PROJECT_ROADMAP.md).

Legenda: **Concluído** = funciona no caminho principal e tem teste; **Incompleto** = existe com lacunas listadas; **Ausente** = não existe; **Não integrado** = existe como código testado, mas o app não o usa. Fontes da evidência: `[código]` leitura da `main`, `[app]` app instalado, `[teste]` teste rodando.

## Componentes

| Componente | Estado | Observação |
|---|---|---|
| Specs e schemas | Concluído | 23 schemas, vetores e ferramentas; schemas no GitHub Pages (falta ligar o Pages em Settings) |
| Runtime | Concluído | Sem lacuna normativa conhecida; CI por módulo |
| CLI | Concluído | `validate`, `compile`, `stage`, `export`, `build`, `save-key`, `sign-profile`, `vnplugin` |
| Runtime SDK | Concluído | — |
| Editor SDK | Concluído como biblioteca | O Studio não monta o host de extensões (ver Plugin Manager) |
| Plugin `vnstudio.fishing` | Concluído | Publicado no catálogo oficial |
| Studio | Incompleto | Detalhe por módulo abaixo |

## Módulos do Studio

| Módulo | Pasta | Estado | O que falta | Tarefa |
|---|---|---|---|---|
| Janela e navegação | `App.tsx`, `project-manager/OpenProject.tsx` | Incompleto | Resumo com 12 botões em vez de barra do app; contadores lidos do documento (F1.3) `[teste]`; erros isolados por editor (F1.2) `[teste]` | F2.3 |
| Documento, undo e autosave | `document/` | Concluído | Fechar a janela grava o pendente antes de sair (F1.1); desfazer e refazer globais, com o nome da ação (F1.7); estado da gravação com "Tentar de novo" (F1.8) `[teste]`. Os nomes das ações ainda não são traduzidos | — |
| Histórico e Git | `history/` | Incompleto | Pontos antes de build e de instalação de plugin | F4.5 |
| Validação contínua | `validation/` | Incompleto | Não lê manifestos de plugins de catálogo, GitHub e `.vnplugin`; erros falsos da pesca na demo `[app]` `[código]` | F2.2 |
| Editor de cenas | `scene-editor/` | Incompleto | Layout, Roteiro pelo fluxo, seletores por nome, passo inicial, plugin em JSON, versão censurada parcial, teclado | Fases 1 e 3 |
| Capítulos e cenas | `chapter-manager/` | Incompleto | Apagar capítulo; duplicar cena | F4.2, F3.11 |
| Personagens | `characters/` | Concluído | Miniaturas das expressões (depende da mídia) | F2.1 |
| Variáveis | `variables/` | Incompleto | Variáveis de plugins de catálogo fora das listas | F2.2 |
| Asset Manager | `assets/` | Incompleto | Sem miniatura nem áudio `[app]`; sem apagar, substituir e renomear ID | F2.1, F4.1 |
| Menu Editor | `menu-editor/` | Incompleto | Canvas mostra imagens como texto; três textos fixos em português | F4.6 |
| Tradução | `translation/` | Concluído | — | — |
| Importar roteiro | `script-import/` | Concluído | — | — |
| Plugin Manager | `plugin-manager/` | Incompleto | Formulário de `config_schema`; token do GitHub (#237) | F4.4, F4.10 |
| Extensões de editor | `extensions/` | Não integrado | Host testado, nunca montado no app | F4.3 |
| Disponibilidade | `availability/` | Incompleto | Depende do Preview sem botão para abri-lo; falta "Tornar esta cena disponível" | F3.2, F4.8 |
| Preview | `preview/`, `src-tauri/src/preview_window.rs` | Incompleto | Sem "começar daqui" | F4.7 |
| Exportação | `export/` | Concluído | — | — |
| Modo stream | `stream-mode/` | Incompleto | Selos fixos em português; versão censurada só na fala | F3.3, F3.13 |
| Galeria | `gallery/` | Concluído | — | — |
| Preferências | `preferences/` | Concluído | Idioma ainda repetido no topo de toda tela | F2.3 |
| Atualizador | `updater/` | Concluído | — | — |
| i18n | `i18n/` | Incompleto | 4 textos fixos (editor de cenas e canvas do Menu Editor) | F3.3, F4.6 |

## Achados do reteste da 1.0.1 ainda pendentes

| Achado | Causa | Tarefa |
|---|---|---|
| Imagens sem miniatura no Asset Manager | Não há componente de miniatura nem protocolo de mídia habilitado `[código]` | F2.1, F4.1 |
| Barra de título do Preview em janela fora da tela | No modo Preview o runtime não aplica as configurações de tela, e o Godot abria a janela em 1920×1080 (`project.godot`). Corrigido na F1.9 (tamanho e posição pela área útil do monitor); falta conferir no Windows | F1.9 |
| 4 erros de pesca falsos no validador da demo | Validação contínua sem o manifesto do plugin de catálogo `[código]` | F2.2 |

Os defeitos da 1.0.1 corrigidos pelos PRs 258 e 259 (exportação no Windows, Preview no painel, CSP do catálogo, "Adicionar passo", apagar cena) estão na `main`, mas só chegam ao autor na 1.0.2 (F1.10).

## Backlog v1.1 (issues #230 a #248)

| Issue | Estado no código | Estado no GitHub |
|---|---|---|
| #230 chave de saves | Concluído (PR 251) | Aberta, deve ser fechada |
| #231 Preferências | Concluído (PR 253) | Aberta, deve ser fechada |
| #232 assinatura de código | Concluído no código (PR 252); certificado e conta Apple dependem de compra | Aberta, deve ser fechada ou reduzida ao que depende de compra |
| #233 traduzir telas | Concluído (PRs 254 a 256), menos 4 textos | Fechada |
| #234 `.exe` nas Releases | Workflow corrigido (PR 249); falta apagar os arquivos das Releases antigas (ação do Luis) | Aberta |
| #235 plugin-schema | Concluído (PR 250); falta a tag `sdk-editor-v1.0.1` (ação do Luis) | Aberta |
| #236 domínio dos schemas | Concluído (PR 257); falta ligar o Pages (ação do Luis) | Fechada |
| #237 a #248 | Não iniciadas | Abertas; mapeadas no roadmap (F4.10, F2.2, F4.9, F4.5, F7.3, #242, #243, #244, F7.3, F7.3, F7.4, #248) |

## Documentação

| Documento | Estado |
|---|---|
| Specs 01 a 09 | Atualizadas |
| ADD v0.1 (`docs/specs/00-…`) | Desatualizado; v0.2 pendente (#246) |
| `README.md` raiz | Desatualizado ("só as especificações têm conteúdo") |
| `studio/README.md` | Desatualizado em pontos (importar `.vnkey`, idioma das mensagens do validador) |
| `cli/README.md`, `runtime/README.md` | Desatualizados em pontos (#245) |
| Guias de uso | Incompletos; manual do autor pendente (#241) |

## Como atualizar este arquivo

- Uma linha só muda para **Concluído** no PR que entrega a tarefa, e só com o aceite verificado: teste automatizado citado no PR ou reteste manual registrado.
- Cada mudança de estado cita a tarefa do roadmap ou a issue.
- Ao fim de cada fase, atualize a data, as versões e a verificação no topo.
