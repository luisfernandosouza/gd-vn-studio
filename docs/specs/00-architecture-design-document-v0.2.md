# Visual Novel Studio — Documento de Arquitetura (v0.2)

- **Versão:** 0.2
- **Status:** vigente. Substitui o [v0.1](00-architecture-design-document-v0.1.md), que fica como registro histórico.
- **Objetivo:** reunir num só lugar a arquitetura **como ela está hoje**, incorporando os desvios e as decisões de novembro de 2026 que estavam espalhados no [README das specs](README.md). O detalhe de cada contrato está nas specs 01 a 09; este documento diz o que mudou em relação ao ADD v0.1 e para onde olhar.

Em caso de divergência, valem as specs numeradas (01 a 09) e os schemas; depois, este documento; por último, o v0.1.

---

## 1. Visão geral

Sem mudança em relação ao v0.1 §1: o Visual Novel Studio é uma plataforma para criar visual novels com narrativa dinâmica (variáveis, seleção de cenas por prioridade e condições) e minijogos por plugins, sem exigir programação de quem escreve a história. Há duas partes: o **Studio** (editor desktop) e o **Runtime** (o jogo, em Godot).

## 2. Arquitetura tecnológica

### 2.1. Tecnologias

| Componente | Tecnologia | Mudança desde a v0.1 |
|---|---|---|
| Aplicação desktop | Tauri | — |
| Interface | React + TypeScript | Bibliotecas aceitas em 2026-11-14: React Flow, Zustand + Immer, Ajv, CodeMirror/Monaco |
| Runtime do jogo | Godot **4.7.2** + GDScript | Versão fixada (BS §2.1). **Só GDScript** (C# fora: o Godot 4 com C# não exporta para Web) |
| Godot no Studio | **Embutido** (sidecar do Tauri) | Roteirista e artista nunca instalam nem abrem o Godot; os templates de exportação são geridos pelo Studio na mesma versão |
| Dados | JSON + JSON Schema | Schemas publicados no GitHub Pages (`$id`, decisão D13 de 2026-11-22) |
| Pacotes de plugin | ZIP `.vnplugin` | — |
| Build do jogo | Godot headless | Orquestrado pelo `vnstudio build` (mesmo motor no assistente e na CLI, BS §11) |
| Distribuição de plugins | GitHub Releases + catálogo JSON | Só o índice oficial no monorepo no v1 (decisão D11) |

### 2.2. Camadas

As quatro camadas do v0.1 continuam (Studio, Runtime, Plugin SDK, Build System). O que mudou:

- **Preview é um interpretador só, o próprio Runtime** (§3).
- **Monorepo** em vez de cinco repositórios (§9).
- **Plugins** têm `id` global e `namespace` curto separados (§5).

## 3. Editor externo e Preview

O editor é uma aplicação desktop independente do editor do Godot. O Studio guarda o projeto em arquivos JSON (Data Model §2), com histórico de versões próprio, sem exigir Git (Req §8); Git é opcional.

**Preview (resolve a pendência do v0.1 §3.3).** Os dois previews do v0.1 são **o mesmo Runtime Godot**; não existe interpretador próprio do Studio. No painel do Studio é o export Web do runtime, ligado por uma ponte JavaScript; na janela é o binário nativo embutido, ligado por WebSocket com token. Os dois falam o mesmo JSON-RPC ([spec 07](07-preview-protocol.md); decisão de 2026-11-15, encerrada em 2026-11-16 depois do teste no macOS). O painel usa o template oficial do runtime (decisão de 2026-11-23).

## 4. Sistema narrativo

- **Seleção de cenas:** *Priority-based Scene Selection*, agora especificada: algoritmo, desempate, repetição e comportamento sem cena elegível estão em [Runtime §4](02-narrative-runtime-specification.md) e no Data Model §8 (o v0.1 §4.2 deixava isso em aberto).
- **Variáveis:** *Hybrid Variable Management* com **referências sempre qualificadas** (`global.player_money`), inclusive nas permissões de plugins; o Studio pode exibir o nome curto, mas grava o ID completo.
- **`chapter.completed` virou `sys.chapters.<id>.completed`**, porque variáveis `chapter.*` deixam de existir ao sair do capítulo.
- **Inventário fora do modelo de variáveis:** listas e conjuntos ficam para a v1.1 ou para um plugin de inventário.
- **IDs mistos:** cenas, capítulos, personagens, nós e opções usam UUID v7 gerado pelo Studio e nunca exibido; variáveis, `key` de personagem, expressões, grupos, finais, outcomes, assets, eventos e plugins mantêm nomes legíveis (DM §3).
- **Modo stream (versão censurada):** só a apresentação muda, nunca a história; decidido em 2026-11-15 (veja "Decisões de 2026-11-15: modo stream" no [README](README.md)).

## 5. Sistema de plugins

- Tipos (editor, runtime, completo) e `.vnplugin`: sem mudança de conceito.
- **`id` global e `namespace` curto** separados (`vnstudio.fishing` / `fishing`). O ADD v0.1 não distinguia.
- **O plugin devolve o resultado e a cena mapeia.** O plugin de pesca não pede mais `variables.read/write`, `transactions` nem `variable_permissions`; as moedas viram `suggested_effects` e efeito da cena (SDK §4.4). Variáveis de plugin aparecem como "do plugin X" e são somente leitura para o projeto.
- O repositório de um plugin de runtime é um projeto Godot; o plugin vive em `vn_plugins/<namespace>/`, mesmo caminho `res://` no desenvolvimento, no preview e no jogo (SDK §2.4).
- **Nada de GDExtension em plugins no v1**, para manter a distribuição revisável por código-fonte.
- Segurança: plugins GDScript rodam dentro do processo do Godot e **não são código isolado**; a proteção é política (revisão, permissões declaradas, lock com hash). Sandbox de plugins não confiáveis (WASM ou Lua) fica para a v2.

## 6. Comunicação plugin ↔ Runtime

O princípio do v0.1 §6 se mantém: **plugins executam gameplay; o Narrative Engine controla a história.** Os contratos detalhados (Narrative API, transações, eventos, handles de atividade) estão no [Plugin SDK](03-plugin-sdk-specification.md) e no [Runtime](02-narrative-runtime-specification.md).

## 7. Build System

- Pipeline e **Plugin Lock** do v0.1 §7 continuam: o build usa cópia temporária (Build Staging) e as versões fixadas do `plugin-lock.json`.
- **Plataformas do v1:** Windows, Linux, macOS e **Web** (exportação sem threads). **Android fica fora do v1** (decisão de 2026-11-14); o v0.1 §7.5 citava Android.
- **PCK embutido** no executável (Windows e Linux; dentro do `.app` no macOS; no Web, separado por exigência da plataforma).
- **Bundle narrativo `.vnb`** nos builds de release: JSON canônico comprimido (Zstandard) e cifrado (AES-256-CBC), com `content_hash` no cabeçalho; o Preview continua com JSON.
- **Detecção de modificação:** o runtime confere o `content_hash` de cada `.vnb`; saves e perfil levam assinatura HMAC (`integrity`) com política `ignore`, `flag` (padrão) ou `reject`. É ofuscação, não segurança: a chave viaja com o jogo (BS §1, princípio 6).
- **Chave de saves** guardada no cofre do sistema, com impressão digital em `project.json → build.protection.save_key_id` (B017 quando falta).
- Criptografia do PCK é opção avançada, desligada por padrão, com templates personalizados (BS §8.4).
- **Só os assets usados entram no jogo** (B008); `always_include` cobre os usados só por plugins.
- Manifesto de build com versões e hashes de tudo (BS §9); histórico de versões ganha um ponto automático antes de cada build (BS §9.3).
- CLI `vnstudio build` para CI (BS §11); veja o [guia da CI](../guias/ci-do-autor.md).

## 8. Segurança

Sem mudança de política em relação ao v0.1 §8, com os acréscimos de §5 e §7 acima. Plugins de editor falam com o Studio por uma ponte controlada, sem acesso irrestrito aos comandos do Tauri (SDK §10).

## 9. Repositórios

**Monorepo `gd-vn-studio`** com tags por componente (`studio-v*`, `runtime-v*`, `sdk-runtime-v*`, `sdk-editor-v*`, `cli-v*`), no lugar dos cinco repositórios do v0.1 §12 ([spec 09 §1](09-repositories-and-code-layout.md)). A arte, a música e os sons de jogo ficam **fora** dele: o jogo de exemplo vive em `gd-vn-studio-demo`.

## 10. Compatibilidade e versionamento

Versões controladas separadamente (Studio, Editor SDK, Runtime SDK, Godot, plugins), com SemVer. A faixa `runtime.godot` do projeto é uma **restrição**; a versão exata vem do runtime do Studio (B014). Versão do runtime fixada por projeto fica para a v2.

## 11. Plugin de referência

O Fishing Minigame (`vnstudio.fishing`) é o plugin oficial de referência, publicado nas Releases do repositório e usado pela demo.

## 12. Pendências do v0.1 §13

A maior parte das pendências do v0.1 foi respondida nas specs 01 a 09; o [README das specs](README.md) mostra onde cada uma foi tratada. O que continua aberto de propósito:

- Sandbox de plugins de runtime não confiáveis (v2).
- Marketplace completo e colaboração em tempo real (evolução futura).
- Listas e conjuntos como tipo de variável (v1.1 ou plugin).
- Serviço do Studio que compila templates com criptografia por projeto (proposta para a v2).
- Versão do runtime fixada por projeto (v2).

## 13. Princípios arquiteturais

Os 12 princípios do v0.1 §15 continuam valendo sem alteração. Para a consulta rápida: o editor não depende do editor do Godot; o runtime funciona sem o Studio; o SDK é independente do Studio; plugins só tocam a narrativa por APIs controladas; o Narrative Engine e o Scene Scheduler são as autoridades; builds usam versões fixadas; código de terceiros não é seguro só por estar empacotado.

## Histórico

| Versão | Data | O que mudou |
|---|---|---|
| 0.1 | 2026-11 | Documento inicial de arquitetura |
| 0.2 | 2026-12-15 | Incorpora os desvios e as decisões de 2026-11-12 a 2026-11-23 do README das specs (issue #246) |
