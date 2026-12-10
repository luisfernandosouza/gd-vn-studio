# Roadmap de conclusão do Studio

- **Situação:** aprovado pelo Luis em 10/12/2026 (decisão D0). Fase 1 em andamento.
- **Base:** `main` em 2026-12-10 (commit `a822480`), Studio 1.0.1, auditoria de UX/UI do editor de cena de 2026-12-10, specs `specs-v1.0.0`, backlog da v1.1 (issues #230 a #248) e reteste da 1.0.1 no Windows.
- **Documento mestre:** "GD VN Studio — Documento mestre de conclusão do editor" (Claude Doc do projeto). Este arquivo é a versão de trabalho do roadmap; o estado de cada módulo fica em [PROJECT_STATUS.md](PROJECT_STATUS.md).

O objetivo é o **Studio 1.1.0**: um roteirista que não programa recria a demo inteira só pelo Studio, sem ver ID, JSON ou erro falso, sem perder trabalho e com o fluxo da história visível.

## Como ler

- **Prioridade:** P0 bloqueia o uso ou corrompe dados; P1 é necessário para a 1.1.0; P2 é melhoria importante; P3 é evolução futura.
- **Complexidade:** baixa = até 1 dia; média = 2 a 5 dias; alta = mais de 5 dias, para uma pessoa no código atual, com testes e revisão. As faixas por fase somam as tarefas e servem para comparar tamanho, não para prometer prazo.
- **Paralelo:** "sim" quando a tarefa não disputa arquivos com as outras da fase.
- **Status:** `Pendente`, `Em andamento`, `Concluída (#PR)`. Só muda para concluída no PR que entrega a tarefa, com o aceite verificado (ver "Regras").

## Ordem das fases

```text
Fase 1 Confiabilidade ──► Studio 1.0.2
  └► Fase 2 Fundações ──► 1.1.0-beta.1
       └► Fase 3 Editor de cena essencial ──► 1.1.0-beta.2
            ├► Fase 4 Módulos fora da cena ─┐
            └► Fase 5 Produtividade (P2, não bloqueia a 1.1.0)
                                            └► Fase 6 Estabilidade ──► Fase 7 Testes ──► Studio 1.1.0
```

## Fase 1 — Confiabilidade e correções (Studio 1.0.2) · 8 a 15 dias

| ID | Tarefa | Prio | Compl. | Depende de | Paralelo | Status |
|---|---|---|---|---|---|---|
| F1.1 | Gravar pendências ao fechar a janela e ao sair (`onCloseRequested` → `store.flush()`) | P0 | baixa | — | sim | Concluída (#261) |
| F1.2 | `ErrorBoundary` por editor e na raiz, com "Recarregar este editor" e "Copiar detalhes" | P0 | baixa | — | sim | Concluída (#262) |
| F1.3 | Contadores do resumo lidos do documento (antes vinham de `current.entities`) | P0 | baixa | — | sim | Concluída (#263) |
| F1.4 | Fim da cena: um só campo "Depois", sem gravar `"scene"` como texto, cena pedida e filtrada pelo capítulo | P0 | baixa | — | sim | Concluída (#264) |
| F1.5 | Mover passo preservando o fluxo (regra D3) | P0 | média | D3 | sim | Concluída (#265) |
| F1.6 | JSON inválido nunca descartado em silêncio (paliativo até F3.12) | P1 | baixa | — | sim | Concluída (#266) |
| F1.7 | Desfazer e refazer globais em qualquer foco, com rótulo no botão | P0 | baixa | — | não | Concluída (#267) |
| F1.8 | Indicador de salvamento com "Tentar de novo" | P0 | baixa | — | sim | Concluída (#268) |
| F1.9 | Barra de título da janela do Preview fora da tela: reproduzir e corrigir tamanho e posição | P1 | baixa a média | — | sim | Concluída (#269); falta conferir no Windows |
| F1.10 | Fechar #230, #231, #232, #234, #235; publicar a 1.0.2 (PRs 258, 259 e esta fase) | P0 | baixa | F1.1–F1.8 | — | Em andamento: issues fechadas, versão 1.0.2 no código; falta a tag `studio-v1.0.2` |

**Aceite:** editar e fechar em menos de 1 s mantém a edição (20/20); erro forçado num editor não derruba o app; mover qualquer passo da demo não muda o grafo de arestas sem aviso; o inspetor não grava `then: "scene"`.

## Fase 2 — Fundações compartilhadas · 12 a 22 dias

| ID | Tarefa | Prio | Compl. | Depende de | Paralelo | Status |
|---|---|---|---|---|---|---|
| F2.1 | Serviço de mídia local (imagens e áudio do projeto visíveis no Studio) + `AssetThumb` com cache | P0 | média | D4 | sim | Pendente |
| F2.2 | Ler manifestos de plugins instalados (`catalog:`, `github:`, `.vnplugin`) para validação contínua, variáveis e atividades (#238) | P0 | média | — | sim | Pendente |
| F2.3 | Shell do app: barra superior, abas dos editores, Início, menu, idioma só nas Preferências | P1 | média | F1.7, F1.8, D1, D2 | não | Pendente |
| F2.4 | Componentes base: `SplitPane`, `Panel`, `Menu`, `ContextMenu`, `IconButton`, `Notice`, `EntityPicker` | P1 | média | — | sim | Pendente |
| F2.5 | Doca com Preview e Problemas, acessível de qualquer editor | P1 | média | F2.3 | não | Pendente |

**Aceite:** a demo com o plugin de pesca instalado mostra 0 erros; toda imagem da demo aparece em miniatura; qualquer editor abre em 1 clique; o Preview continua rodando ao trocar de editor.

## Fase 3 — Editor de cena essencial · 25 a 45 dias

| ID | Tarefa | Prio | Compl. | Depende de | Paralelo | Status |
|---|---|---|---|---|---|---|
| F3.1 | Layout de 3 colunas em tela cheia; Grafo com altura total, `fitView` por cena, `minZoom` 0,1 | P1 | média | F2.3, F2.4 | não | Pendente |
| F3.2 | Painel direito em abas: Passo, Disponibilidade (com "Abrir Preview"), Problemas da cena | P1 | baixa | F3.1, F2.5 | sim | Pendente |
| F3.3 | Rótulos traduzidos em enums, alças e selos; "Depois" em frases | P1 | baixa | — | sim | Pendente |
| F3.4 | Seletores por nome: asset e cenário com miniatura, expressão, final, atividade, evento, cursor, variável | P1 | média | F2.1, F2.2, F2.4 | sim | Pendente |
| F3.5 | Passo inicial editável e selo "Início" | P1 | baixa | — | sim | Pendente |
| F3.6 | Resumos de todos os tipos; Escolha e Desvio nascem válidos | P1 | baixa | F3.3 | sim | Pendente |
| F3.7 | Erros do editor em linguagem simples e fecháveis | P1 | baixa | F2.4 | sim | Pendente |
| F3.8 | Inserção: "+" entre linhas e menu agrupado com busca | P1 | média | F2.4 | não | Pendente |
| F3.9 | Roteiro guiado pelo fluxo (ramos recuados, separadores, "vindo de…", inalcançáveis) | P1 | alta | F3.5, F3.6, F1.5 | não | Pendente |
| F3.10 | Teclado no Roteiro: Enter cria fala, Tab troca personagem, setas, Alt+↑/↓, Delete; linhas focáveis | P1 | média | F3.9 | não | Pendente |
| F3.11 | Coluna de cenas por capítulo, busca, Renomear, Duplicar (`duplicateScene`), Apagar, Mover | P1 | média | F2.4 | sim | Pendente |
| F3.12 | Nó de plugin por formulário (`params_schema`, desfechos com rótulos, `suggested_effects`, aviso de pular) | P1 | alta | F2.2, F3.4 | sim | Pendente |
| F3.13 | Versão censurada em pergunta, opção, rótulo de hotspot e legenda | P1 | baixa | — | sim | Pendente |
| F3.14 | Condições compactas; sugerir `enabled_if`/`on_fail` para efeito que pode falhar | P2 | média | F2.4 | sim | Pendente |

**Aceite:** em 1456×819 o centro ocupa mais de 60% da largura; nenhum ID ou valor cru na demo; nas 5 cenas a ordem do Roteiro é a ordem jogada; 10 falas só com o teclado; o passo de pesca configurado sem JSON.

## Fase 4 — Módulos fora da cena e requisitos documentados · 20 a 35 dias

| ID | Tarefa | Prio | Compl. | Depende de | Paralelo | Status |
|---|---|---|---|---|---|---|
| F4.1 | Asset Manager: miniatura e ouvir, apagar com usos, substituir arquivo, renomear ID em todo o projeto | P1 | média | F2.1 | sim | Pendente |
| F4.2 | Apagar capítulo | P1 | baixa | — | sim | Pendente |
| F4.3 | Montar o host de extensões de editor (SDK §10) no app | P1 | alta | F2.2, D5 | sim | Pendente |
| F4.4 | Formulário de `config_schema` no Plugin Manager | P1 | média | F2.2, F3.12 | sim | Pendente |
| F4.5 | Pontos de histórico antes de build e de instalação de plugin (#240) | P1 | baixa | — | sim | Pendente |
| F4.6 | Menu Editor com imagens reais no canvas; textos fixos pelo i18n | P1 | média | F2.1 | sim | Pendente |
| F4.7 | Testar desta cena e deste passo (`preview.start { scene, node }`), F5 | P1 | média | F2.5 | sim | Pendente |
| F4.8 | "Tornar esta cena disponível" (Req §4) | P2 | média | F3.2 | sim | Pendente |
| F4.9 | W020 e aproximação de W005 (#239) | P2 | média | — | sim | Pendente |
| F4.10 | Token do GitHub lido do chaveiro (#237) | P2 | baixa | — | sim | Pendente |
| F4.11 | Renomear arquivo da entidade quando título ou capítulo muda (D6) | P2 | média | D6 | sim | Pendente |

## Fase 5 — Produtividade · 20 a 35 dias (P2), mais 8 a 15 dias com os P3

| ID | Tarefa | Prio | Compl. | Depende de | Status |
|---|---|---|---|---|---|
| F5.1 | Multi-seleção; copiar, colar, duplicar e apagar em um passo de undo; modo stream em lote | P2 | alta | F3.9 | Pendente |
| F5.2 | Busca na cena e no projeto com "Ir até lá" | P2 | média | F2.3 | Pendente |
| F5.3 | Grafo cria e apaga passos; botão Organizar | P2 | média | F3.8 | Pendente |
| F5.4 | Cor e ícone por tipo de passo | P2 | baixa | F3.8 | Pendente |
| F5.5 | Mini-palco | P2 | alta | F2.1, F3.9 | Pendente |
| F5.6 | Área clicável desenhada sobre o cenário | P2 | alta | F2.1 | Pendente |
| F5.7 | Rodapé de status | P2 | baixa | F2.3 | Pendente |
| F5.8 | Interpolação como pastilha e inserção com `{` | P2 | média | F3.4 | Pendente |
| F5.9 | Paleta de comandos (Ctrl+K) | P3 | média | F2.3 | Pendente |
| F5.10 | Painel do histórico de undo | P3 | baixa | F1.7 | Pendente |
| F5.11 | Anotações visíveis e filtro | P3 | baixa | — | Pendente |
| F5.12 | Blocos nomeados no Roteiro (muda a spec) | P3 | alta | spec | Pendente |

## Fase 6 — Estabilidade, desempenho e acessibilidade · 10 a 18 dias

| ID | Tarefa | Prio | Compl. | Depende de | Status |
|---|---|---|---|---|---|
| F6.1 | Projeto sintético (200 cenas, 10 mil falas, 300 assets) e metas: ≤ 16 ms por tecla (p95) numa cena de 500 passos, validação ≤ 500 ms, abrir ≤ 3 s | P1 | média | — | Pendente |
| F6.2 | Otimizações que F6.1 indicar | P1 | média a alta | F6.1 | Pendente |
| F6.3 | Bytes binários pela ponte no lugar de `number[]` | P2 | baixa | F2.1 | Pendente |
| F6.4 | Acessibilidade do Studio: foco visível, tabulação, `aria`, contraste ≥ 4,5:1 | P1 | média | Fase 3 | Pendente |
| F6.5 | Resoluções: 960×600, 1280×720, 1456×819 a 125%, 1920×1080, 2560×1440 | P1 | baixa | Fase 3 | Pendente |
| F6.6 | Log de erros em arquivo com "Copiar detalhes" | P2 | baixa | F1.2 | Pendente |

## Fase 7 — Testes e finalização (Studio 1.1.0) · 10 a 18 dias

| ID | Tarefa | Prio | Compl. | Depende de | Status |
|---|---|---|---|---|---|
| F7.1 | E2E do app empacotado (WebDriver, `tauri-driver`) no Windows e no Linux | P1 | alta | Fases 1–4 | Pendente |
| F7.2 | Roteiro de teste manual de aceite no Windows | P1 | média | F7.1 | Pendente |
| F7.3 | Documentação: manual do autor (#241), READMEs (#245), ADD v0.2 (#246), seção de interface na spec 04 | P1 | média | Fases 1–6 | Pendente |
| F7.4 | Release 1.1.0; macOS e Linux em máquina real (#247) se houver acesso | P1 | baixa | F7.2, F7.3 | Pendente |

Itens da v1.1 fora do editor que continuam no backlog: #242 (CI de exemplo, P2), #243 (macOS Intel e Linux ARM, P3), #244 (instalador menor, P3), #248 (demo vitrine, P3).

## Dependências que forçam sequência

- **F2.1 (mídia)** → F3.4, F4.1, F4.6, F5.5, F5.6.
- **F2.2 (manifestos)** → F3.4, F3.12, F4.3, F4.4.
- **F2.3 e F2.4 (shell e componentes)** → F3.1, F3.8, F5.2, F2.5 → F4.7.
- **F1.5 + F3.5 + F3.6** → F3.9 → F3.10 → F5.1.

Sem dependência, podem começar a qualquer momento: F1.1 a F1.4, F1.8, F3.3, F3.13, F4.2, F4.5, F4.9, F4.10, F6.1.

## Decisões pendentes

| # | Decisão | Recomendação | Antes de |
|---|---|---|---|
| D0 | Aprovar este roadmap | Aprovado em 10/12/2026: começar pela Fase 1 | Qualquer implementação |
| D1 | Onde documentar a interface do Studio | Nova seção §15 na spec 04 | F2.3 |
| D2 | O que abre ao carregar um projeto | Início; última cena depois, como preferência | F2.3 |
| D3 | Regra de "mover passo" | Gravar `next` explícito onde a ligação implícita mudaria, com aviso | F1.5 |
| D4 | Como a mídia chega à interface | Protocolo de assets do Tauri com escopo só na pasta do projeto | F2.1 |
| D5 | Extensões de editor na 1.1.0 | Montar na Fase 4 | F4.3 |
| D6 | Nome do arquivo da cena e do capítulo | Renomear ao mudar título ou capítulo, como a spec 04 §2 diz | F4.11 |
| D7 | Máquina de referência de desempenho | PC do Luis, com controle na CI | F6.1 |
| D8 | Versões intermediárias | 1.0.2 já; `1.1.0-beta.N` ao fim das Fases 2, 3 e 4 | F1.10 |
| D9 | Uma issue por tarefa | Criar por fase, no início de cada uma | Início de cada fase |
| D10 | Arquivos `PROJECT_*.md` | Só este e o `PROJECT_STATUS.md`; arquitetura no ADD v0.2, requisitos na spec 04 | Merge deste arquivo |

## Regras

1. Um PR por tarefa; o título cita o ID e a issue.
2. Ação nova entra como `Command` com teste de ida e volta antes de ganhar botão.
3. Sem refatoração fora da tarefa; só o shell (F2.3) move código de navegação.
4. Nenhuma mudança no JSON salvo sem decisão registrada e sem passar no aceite do M6-05.
5. PR que muda a tela leva capturas antes e depois em 1456×819 e o teste de cobertura de i18n verde.
6. Merge automático com CI verde e a tarefa conferida com a spec e a issue (regra do projeto).
7. O status de uma tarefa muda para concluída só no PR que a entrega, com o aceite verificado; o `PROJECT_STATUS.md` é atualizado no mesmo PR.
