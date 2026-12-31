# Requisitos de autoria do Studio — v1.0.0

- **Status:** v1.0.0 (publicada na tag `specs-v1.0.0`)
- **Base:** ADD v0.1 §3 e §13.2; Data Model, Runtime Spec e Plugin SDK Spec
- **Origem:** análise da jornada de um roteirista ou artista sem conhecimento de programação, do download ao jogo exportado

Este documento define o que o Studio DEVE oferecer para que uma pessoa que não programa crie uma visual novel inteira sem ver JSON, IDs, códigos de erro, Git ou o Godot. Ele não desenha telas; define comportamentos e os dados que as telas usam. As palavras **DEVE**, **DEVERIA** e **PODE** seguem a RFC 2119.

---

## 1. Princípios

1. **O autor vê títulos, nunca IDs.** Toda referência (cena, personagem, variável, asset) é escolhida numa lista pelo nome exibido.
2. **Frases, não expressões.** Condições, efeitos e agendamento aparecem como frases em português ("Dinheiro é pelo menos 50").
3. **Todo erro tem conserto à vista.** Mensagem em linguagem simples e um botão que leva ao ponto exato.
4. **Nada se perde.** Salvamento contínuo, histórico de versões e recuperação após travamento, sem exigir Git.

## 2. IDs e nomes

- O Studio gera o UUIDv7 de cenas, capítulos, personagens, nós e opções no momento da criação (Data Model §3). O autor edita só `title`/`name`.
- Ao criar um personagem, o Studio gera a `key` a partir do nome (sem acento, minúsculas, `_` no lugar de espaço; sufixo numérico se já existir) e a mostra uma vez, editável enquanto nenhuma variável do personagem for usada. Depois disso fica fixa; trocar o nome não a altera.
- Chaves de variável seguem a mesma regra: geradas do nome na criação, fixas depois do primeiro uso. Renomear uma variável já usada é um comando explícito ("Renomear em todo o projeto") que atualiza todas as referências num único passo de undo e grava a chave antiga em `renamed_from`, para que saves de jogadores continuem valendo (Data Model §12). Se o projeto já teve um build de release, o diálogo avisa: "Jogadores que já têm saves não perdem nada, mas plugins de terceiros que citam o nome antigo precisam ser atualizados". O mesmo vale para a `key` de personagem e para IDs de asset.
- Nomes de arquivo de cenas, capítulos e personagens são derivados do título; o Studio os renomeia quando o título muda.

## 3. Condition Editor e agendamento

### 3.1. Condições como frases

Cada folha de condição é uma linha com três campos: **variável** (lista agrupada por escopo, com nomes curtos), **comparação** (texto adaptado ao tipo) e **valor** (campo adequado ao tipo: caixa de seleção, número com os limites da variável, lista do enum).

| Operador | Texto exibido (integer/number) | Texto exibido (boolean) | Texto exibido (string/enum) |
|---|---|---|---|
| `equals` | é igual a | é verdadeiro / é falso | é |
| `not_equals` | é diferente de | — | não é |
| `greater_than` | é maior que | — | — |
| `greater_than_or_equal` | é pelo menos | — | — |
| `less_than` | é menor que | — | — |
| `less_than_or_equal` | é no máximo | — | — |
| `in` / `not_in` | é um destes / não é nenhum destes | — | é um destes / não é nenhum destes |
| `contains` | — | — | contém (só string) |
| `is_default` | está no valor inicial | está no valor inicial | está no valor inicial |

Grupos aparecem como blocos "**Todas** estas são verdadeiras" (`all`), "**Pelo menos uma** é verdadeira" (`any`) e "**Não** é verdade que" (`not`). Ao comparar com outra variável, o seletor só oferece variáveis do mesmo tipo. Atalhos prontos: "a cena X já aconteceu" (`sys.scenes.<uuid>.plays > 0`), "o capítulo X foi concluído", "o minigame X terminou desde a última cena" (`event_since_last_selection`).

### 3.2. Predefinições de agendamento

O autor escolhe uma predefinição; os campos de `scheduling` ficam num painel "Avançado".

| Predefinição | `mode` | `max_plays` | `cooldown` | `priority` | Uso |
|---|---|---|---|---|---|
| Só quando outra cena chamar | `manual` | — | — | — | Sequências roteirizadas |
| Evento único | `scheduled` | 1 | 0 | 100 | Padrão |
| Evento importante | `scheduled` | 1 | 0 | 500 | Passa na frente dos comuns |
| Pode repetir | `scheduled` | `null` | 2 | 50 | Rotinas, dias tranquilos |
| Recheio de baixa prioridade | `scheduled` | `null` | 0 | 10 | Só toca se nada mais estiver disponível |

A prioridade é exibida como "Mínima / Baixa / Normal / Alta / Muito alta" (10 / 50 / 100 / 500 / 900), com valor numérico livre no painel Avançado; um valor fora da lista aparece como o rótulo mais próximo seguido do número ("Normal (120)"). Grupos de exclusividade aparecem como "Só uma destas cenas pode acontecer" com a lista das cenas do grupo.

## 4. "Por que esta cena não apareceu?"

- Em qualquer cena, o Studio DEVE oferecer o painel **Disponibilidade**, que mostra para o estado atual do preview se a cena pode ser escolhida e, se não, o motivo em frase: "Habilidade de pesca precisa ser pelo menos 10, mas está em 3", "Já tocou 1 de 1 vez", "Outra cena do grupo *Evento noturno* já aconteceu", "*O mestre pescador* tem prioridade maior".
- Os dados vêm de `preview.explain_selection` e da notificação `scheduler.evaluated` (Runtime Spec §11), produzidos pelo runtime nos dois modos do Preview, painel e janela.
- A linha do tempo do preview DEVERIA listar cada ponto de seleção com a cena escolhida e as candidatas descartadas, clicáveis.
- Botão "Tornar esta cena disponível" ajusta as variáveis do preview para satisfazer as condições, quando possível, e reinicia daquele ponto.

## 5. Plugins

- **Instalação em um diálogo** (Plugin SDK §4.1): pedido em frases, uma caixa por item, e o ajuste do `access` das variáveis feito no mesmo diálogo.
- **Formulários** gerados de `params_schema` e `config_schema` usam `title`, `description` e `plugin_locales`; outcomes usam `outcome_labels`. Campos com `format` `vn-variable`, `vn-asset`, `vn-scene` ou `vn-character` viram seletores pelo nome (Plugin SDK §4.4), nunca campos de texto com IDs.
- **Resultado do minigame**: o inspetor do nó plugin mostra "Para onde ir" (um seletor de passo por outcome) e "O que muda na história", com os `suggested_effects` do manifesto como frases. O autor escolhe a variável; efeitos livres ficam no painel Avançado. Se a atividade pode ser pulada, o inspetor avisa: "Se o jogador pular, a história vai para *{rótulo do default_outcome}* e nada disto muda".
- **Efeitos que podem falhar.** Quando um efeito pode violar uma restrição com `reject` (ex.: tirar dinheiro), o Studio sugere a condição correspondente em `enabled_if` da opção ou um destino "Se não der certo" (`on_fail`) no passo de efeitos.
- **Edições de plugins** passam pelo undo/redo e nunca mudam permissões, configuração de outros plugins nem dados de exportação (Plugin SDK §10.4.1).
- **Plugins locais** (`trust: local`) mostram aviso claro antes de executar: "Este plugin não foi revisado pela equipe. Ele pode fazer qualquer coisa no jogo."
- **Variáveis de plugin aparecem como "do plugin".** Em todo lugar onde o autor vê variáveis (Variable Manager, seletor do Condition Editor, interpolação de texto, painel Disponibilidade, preview), as variáveis `plugin.<ns>.*` ficam num grupo próprio com o nome e o ícone do plugin, e cada uma leva o selo "do plugin *Fishing Minigame*". O nome exibido vem de `name` (traduzido por `plugin_locales`, `variable/<key>/name`) e a descrição aparece ao passar o mouse, com a frase "Esta variável é controlada pelo plugin *Fishing Minigame* e muda quando o minijogo roda". A definição é somente leitura; o autor não renomeia, não apaga e não escolhe essas variáveis como alvo de efeitos (o seletor de efeitos não as lista). Nas frases de condição o selo também aparece: "*Peixes pescados* (do plugin *Fishing Minigame*) é pelo menos 10".
- **Variáveis do projeto que um plugin acessa** mostram o selo inverso no Variable Manager: "*Fishing Minigame* pode ler" ou "pode alterar", com link para o diálogo de permissões.
- **Plugin removido.** Ao remover um plugin cujas variáveis são usadas, o Studio lista os usos antes de confirmar; depois, a mensagem de R005 diz "*{onde}* usa *Peixes pescados*, que era do plugin *Fishing Minigame*, removido do projeto".
- **Plugin vinculado em desenvolvimento** (Plugin SDK §12.3) aparece no Plugin Manager com o selo "Em desenvolvimento" e o caminho da pasta.

## 6. Mensagens de erro

Todo código do Content Validator (Data Model §11) DEVE ter uma mensagem modelo em linguagem simples, por idioma do Studio, com os parâmetros preenchidos por títulos e nomes curtos, e uma ação "Ir até lá".

| Código | Mensagem modelo (pt-BR) |
|---|---|
| R004 | A imagem ou som *{asset}* usado em *{onde}* não está mais no projeto. |
| R005 | *{onde}* usa a variável *{variável}*, que não existe ou não vale aqui. |
| R006 | *{onde}* aponta para uma cena que foi apagada. |
| R009 | Um passo em *{cena}* leva a outro passo que foi apagado. |
| R012 | O final *{final}* não está na lista de finais do jogo. |
| T001 | *{variável}* guarda {tipo}, mas recebeu *{valor}*. |
| P008 | O plugin *{plugin}* pode alterar *{variável}*, mas a variável não aceita alterações de plugins. |
| W001 | Este passo nunca é alcançado. |
| W005 | O capítulo *{capítulo}* pode ficar sem nenhuma cena disponível. |
| W007 | O plugin *{plugin}* não deu nome legível a *{campo}*. |
| W008 | O plugin *{plugin}* não foi testado para *{plataforma}*. O jogo pode funcionar mal nessa plataforma. |
| P013 | O plugin *{plugin}* está ligado a uma pasta de desenvolvimento. Peça ao desenvolvedor o arquivo .vnplugin antes de exportar. |
| R014 | *{onde}* leva a uma cena de outro capítulo. Para mudar de capítulo, termine este capítulo e escolha o próximo. |
| R015 | O grupo *{grupo}* existe no jogo inteiro e também no capítulo *{capítulo}*. Use nomes diferentes. |
| W010 | A cena de reserva do capítulo *{capítulo}* não muda nada que faça o capítulo terminar. O jogo pode ficar repetindo essa cena. |
| W013 | Este passo está incompleto: *{motivo}*. |
| R019 | O texto de *{onde}* mostra *{variável}*, que não existe ou não vale aqui. O jogador veria o texto quebrado. |
| R020 | *{onde}* anuncia um acontecimento que não é da história (*{evento}*). Só acontecimentos da história podem ser anunciados pelas cenas. |
| T006 | *{variável}* guarda {tipo}, mas recebe aqui um valor de outro tipo. |
| U001 | *{onde}* usa *{alvo}*, que não existe mais nesta tela ou cenário. |
| U003 | O botão *{elemento}* do menu inicial depende de *{variável}*, que só existe durante uma partida. Use uma variável de perfil ou de finais. |
| U004 | O objeto *{hotspot}* do cenário faz *{ação}*, mas objetos do cenário só podem mudar a aparência do cenário e tocar sons. Para mudar a história, use um passo "Clicar no cenário" na cena. |
| U006 | O menu inicial não tem botão de "Novo jogo". O jogador não conseguiria começar. |
| W026 | O jogo nunca chega no capítulo *{capítulo}*: nenhum outro capítulo segue para ele. |
| W027 | A cena *{cena}* nunca toca: ela só toca quando outra cena chamar, e nenhuma chama. |
| W028 | A cena de abertura *{cena}* sempre encerra o jogo, então o resto do capítulo *{capítulo}* nunca toca. |
| W029 | O capítulo *{capítulo}* termina logo depois da abertura: a condição de fim dele está vazia, e uma condição vazia vale sempre. |
| W030 | O passo {n} da cena *{cena}* é uma fala sem texto (ou tem opção sem texto): a caixa (ou o botão) aparece vazia no jogo. |
| S000 num passo | O passo {n} da cena *{cena}* está incompleto: *{o que escolher}*. |
| W017 | *{variável}* guarda números inteiros; o resultado da conta será cortado (ex.: 3,7 vira 3). Use "arredondar" para deixar claro. |

W026, W028 e W029 oferecem o conserto num clique quando ele não troca uma escolha do autor. Os demais códigos seguem o mesmo padrão. O texto técnico original fica disponível em "Detalhes".

## 7. Exportação

### 7.1. Assistente

Clicar em **Exportar** abre um assistente que:

1. Mostra o resultado da validação; erros bloqueiam com as mensagens do §6.
2. Pede o que faltar em `project.json` (`version`, R021) e em `build`: nome do executável, ícone (PNG ≥ 512×512), empresa, plataformas.
3. Verifica pré-requisitos por plataforma e explica o que falta, sem jargão:

| Plataforma | Pré-requisitos | Observação para o autor |
|---|---|---|
| Windows | Nenhum | Sem assinatura, o Windows mostra "Editor desconhecido"; o assistente explica como continuar ou como configurar um certificado |
| Linux | Nenhum | — |
| macOS | Nenhum para gerar; Mac + conta Apple Developer para assinar e notarizar | Sem notarização, o jogador precisa liberar o app nas configurações |
| Web | Nenhum | Viável porque o runtime só usa GDScript |

4. Mostra a etapa **Proteção**: o que fazer com saves modificados (`build.protection.save_tamper`) e, em "Avançado", a criptografia do PCK (Build System §8). Se o projeto já teve build de release (`build.protection.save_key_id` preenchido, o que vale para qualquer pessoa da equipe porque está no Git) e a chave de saves não está neste computador, o assistente **para** e pede para importar a chave (Build System §8.1), em vez de gerar outra.
5. Baixa os templates de exportação da versão fixada do Godot, se necessário, com verificação de hash.
6. Executa o build ([Build System](05-build-system-specification.md) §3) e mostra o relatório.

Credenciais de assinatura ficam no cofre do sistema operacional; `build.signing` guarda só o nome do perfil.

**Preferências do Studio (por máquina).** Uma tela fora de qualquer projeto, que não grava nada no `project.json` nem no Git, reúne: o idioma da interface (§9.1); a pasta dos templates de exportação compilados com a chave do PCK, que o build recebe como `--pck-templates` quando o projeto liga `build.protection.encrypt_pck` (Build System §8.4); o espaço que o histórico do projeto aberto ocupa (§8); e os perfis de assinatura de código, com criar e remover (Build System §3.3). A exportação e importação da chave de saves ficam nas configurações do projeto, porque a chave é de cada projeto (Build System §8.1).

### 7.2. Relatório de build

O Build Reporter DEVE produzir, para cada plataforma: sucesso ou falha, tamanho final, duração, local do arquivo (botão "Mostrar na pasta"), versões usadas (Studio, runtime, Godot, plugins do lock) e avisos. Falhas do Godot são traduzidas para as mensagens do §6 quando a causa é conhecida; o log completo fica em "Detalhes".

## 8. Histórico, backup e colaboração

- **Salvamento contínuo:** toda edição é gravada em disco em até 2 s. Não existe botão "Salvar".
- **Arquivo mudado por outro programa** (Git, sincronização, outro editor) entre a última leitura e a gravação: o Studio não sobrescreve. Ele mostra quais arquivos mudaram, pergunta qual versão fica e guarda a outra em `.vnstudio/conflicts/`. Diferença só de formatação ou de fim de linha não conta.
- **Recuperação:** após travamento, o Studio reabre o projeto no último estado gravado e oferece o histórico.
- **Histórico de versões** dentro do Studio: pontos automáticos (a cada sessão e antes de migrações, instalações de plugin e builds) e pontos nomeados pelo autor ("Versão enviada para revisão"). Restaurar cria um novo ponto; nada é apagado pelo autor.
- **Onde fica:** `.vnstudio/history/`, fora do Git, com armazenamento por conteúdo (cada arquivo guardado uma vez por hash), então pontos seguidos custam pouco. Retenção: pontos nomeados e pontos de build ficam para sempre; os automáticos ficam 30 dias, e depois só um por semana. O espaço usado aparece nas preferências do projeto.
- **Git opcional:** se o projeto estiver num repositório Git, os pontos nomeados viram commits e o Studio oferece "Enviar" e "Receber" com resolução de conflitos por entidade (cena, personagem). Quem não usa Git nunca vê Git.
- Colaboração em tempo real continua fora do v1 (Data Model §13).

## 9. Tradução com tradutor externo

- **Exportar para tradução** gera uma planilha (XLSX ou CSV UTF-8) por idioma com as colunas: `chave`, `contexto` (capítulo › cena › personagem), `texto original`, `tradução`, `status`, `source_hash`. As linhas seguem a ordem de leitura das cenas e incluem os textos fora das cenas (títulos de capítulo, finais, créditos) e os textos de plugins (Data Model §9).
- O `status` da planilha pode ser `rascunho`, `revisada` ou `desatualizada`. Os dois primeiros vêm de `status` no arquivo de tradução; `desatualizada` é calculado na hora pelo `source_hash` e nunca é gravado.
- **Importar tradução** lê a mesma planilha, grava em `locales/<lang>/`, ignora linhas cujo `source_hash` não bate com o texto atual (marcando-as como desatualizadas), confere se as marcas de texto (Data Model §9.1) estão equilibradas e mostra um resumo: novas, alteradas, desatualizadas, órfãs, com marcação inválida.
- A chave contém UUIDs (Data Model §3); a coluna `contexto` é o que o tradutor lê.

### 9.1. Idiomas do produto

Decisão de 2026-11-14. Há dois conjuntos de idiomas, independentes:

- **Idiomas do jogo:** de 1 a *n*, escolhidos pelo autor em cada projeto (`default_locale` e as traduções em `locales/`). Qualquer tag BCP 47 vale, inclusive idiomas que o Studio não tem na própria interface (coreano, russo, árabe, tupi…). O Studio não limita nem sugere uma lista: o autor acrescenta um idioma no projeto e passa a ter a coluna dele na planilha de tradução (§9).
- **Idiomas do produto:** a lista fixa da tabela abaixo. Vale só para os textos que **o produto** escreve (a interface do Studio, as mensagens do validador e os textos prontos do runtime), e não restringe os idiomas do jogo.

| Onde | Idioma principal | Idiomas secundários no v1 |
|---|---|---|
| Interface do Studio, mensagens do validador (§6), assistentes e documentação de uso | inglês (`en`) | `pt-BR`, `es`, `fr`, `it`, `de`, `ja`, `zh-Hans`, `zh-Hant` |
| Textos prontos do runtime no jogo exportado: telas do preset (botões "New game", "Load"…), caixas de confirmação, mensagens ao jogador (`runtime/message/*`, BS §13.1), nomes das configurações | inglês (`en`) | os mesmos |
| Plugins oficiais (`vnstudio.*`) | inglês (`default_locale: en`) | os mesmos, em `plugin_locales` |

- O inglês é a fonte: todo texto do produto nasce em inglês, e falta de tradução cai no inglês. Uma string só entra numa versão quando existe em inglês.
- Os idiomas secundários do produto são arquivos de tradução, no mesmo formato de `locales/` (Data Model §9). Acrescentar um idioma ao produto é só acrescentar um arquivo, sem mudar código. A **interface do Studio** em idiomas da direita para a esquerda fica fora do v1, porque exige espelhar os layouts do editor.
- **Jogo em idioma da direita para a esquerda.** O texto do jogo (falas, opções, botões) em árabe ou hebraico é desenhado na direção certa pelo motor de texto do Godot. O que não é automático no v1 é espelhar as telas: o autor posiciona os elementos no Editor de telas para esse idioma, ou usa o mesmo layout.
- O Studio abre no idioma do sistema, se estiver na lista; senão em inglês. O jogador escolhe o idioma do jogo em Configurações (`locale`); o jogo começa no idioma do sistema, se o build o tiver, senão em `default_locale`.
- Textos prontos do runtime vêm traduzidos para os idiomas do jogo que estiverem na lista acima. Para os demais idiomas do jogo, a planilha de tradução (§9) inclui as chaves `runtime/…` com o texto em inglês como fonte, e o autor as traduz como o resto. Chave `runtime/…` sem tradução cai no inglês, e o validador avisa (W021).
- Números seguem a tabela por idioma do Runtime Spec §12.1. Um idioma do jogo fora da tabela usa o formato do inglês, a menos que o projeto declare o formato dele em `settings.number_formats`.
- Fontes: o tema declara fontes de reserva por sistema de escrita (UI Spec §7.2). Idioma do jogo cujo alfabeto nenhuma fonte cobre gera o aviso W020.
- As specs deste repositório continuam em português; os identificadores e o código, em inglês.

## 10. Importar roteiro

Roteiristas costumam escrever antes em Word ou Google Docs. **Importar roteiro** aceita texto simples (colado ou `.txt`/`.docx`) neste formato e gera uma cena:

```text
# Encontro na praia
[cenário: praia de dia]
[música: ondas]
[mostrar: Alice feliz centro]
Alice: Oi! Você é novo por aqui?
O vento sopra do mar.
? Vamos pescar!
? Só quero conversar.
```

- `# título` inicia uma cena; linhas `Nome: fala` viram `line` com `speaker` (personagem criado se não existir, com confirmação); linhas sem nome viram narração.
- `[cenário: …]`, `[música: …]`, `[mostrar: …]`, `[esconder: …]` viram nós `background`, `audio`, `show`, `hide`, procurando assets e expressões pelo nome; o que não for encontrado vira um nó com `unresolved: { reason }` ("Cenário 'praia de dia' não encontrado"), que o validador mostra como aviso W013 e bloqueia na exportação.
- Linhas `? texto` consecutivas viram um nó `choice` com opções sem `goto` (seguem o passo seguinte até o autor ligá-las no editor), o que é válido no schema.
- Formato Fountain PODE ser aceito numa versão futura.

## 11. Aparência do jogo

O **Editor de telas** edita `theme.json`, as telas de `ui/` e os cenários de `sets/` (Data Model §10.3), com preview ao vivo de cada tela: título, caixa de diálogo com uma fala de exemplo, escolhas, pausa, salvar/carregar, configurações, galeria, créditos e HUD. A artista parte de um preset, arrasta botões para onde quiser, troca imagens arrastando arquivos, cria estilos de botão e torna objetos do cenário clicáveis. O comportamento completo está na UI Spec ([06-ui-menus-and-interaction-specification.md](06-ui-menus-and-interaction-specification.md)) §9. A galeria é opcional (§11.1); a de finais usa `project.json → endings`.

### 11.1. Galeria (opcional)

Decisão de 2026-11-16: a galeria só existe se o autor quiser (Data Model §10.5). O Studio oferece, sem código:

- **Configurações do projeto → Galeria.** Um interruptor "Este jogo tem galeria", desligado num projeto novo, e três caixas: "Finais", "Imagens" e "Músicas". Ligar grava `project.json → gallery` com as seções marcadas; desligar apaga o campo. Ao ligar, o Studio sugere marcar os cenários mostrados nas cenas que terminam com um final e as músicas já usadas nas cenas. O que o jogador já viu aparece desbloqueado mesmo que a galeria chegue numa atualização, porque o runtime registra as imagens e músicas vistas com ou sem galeria (Data Model §10.5).
- **Asset Manager.** Em imagens, cenários e músicas, a caixa "Mostrar na galeria" (`gallery: true`), visível só quando a seção daquele tipo está ligada, e a ordem por arrastar (`gallery_order`). O asset ganha um selo, e o filtro "Na galeria" lista o que já entrou.
- **Editor de telas.** A tela "Galeria" só aparece na lista quando a galeria está ligada, e o preview mostra só as abas das seções ligadas, com um interruptor "Ver como se tudo estivesse desbloqueado" (`simulate.gallery_unlock_all`, Preview Protocol §3).
- **Validador.** Os avisos U011, U013 e U014 aparecem com um botão que resolve o caso: ligar a seção, desmarcar o asset ou ligar a galeria.

### 11.2. Modo stream (versão censurada)

Decisão de 2026-11-15: o modo stream mostra a mesma cena com outra apresentação, e só a apresentação muda (Data Model §10.4). O Studio oferece, sem código:

- **Asset Manager.** Em cada imagem, sprite ou som, o campo "Versão censurada": arrastar a substituta ou marcar "Esconder no modo stream". O asset ganha um selo, e a substituta é importada com o mesmo tipo e tamanho de tela. Marcar uma vez vale para todas as cenas, telas, galeria e minijogos.
- **Editor de cenas.** Cada fala, pergunta, opção, legenda de som e rótulo de ponto clicável (hotspot e saída) tem "Adicionar versão censurada", que abre um segundo campo de texto logo abaixo do original. Passos que põem algo na tela ou no som (fala, cenário, mostrar personagem, tocar áudio, pausa) podem ser marcados "Só sem censura" ou "Só com censura", um a um ou vários de uma vez; o passo ganha uma faixa colorida no roteiro e no grafo. Os outros tipos de passo, inclusive esconder personagem e parar áudio, nem mostram a opção, para o autor não precisar conhecer a regra R023. Para esconder uma personagem só no modo stream, o Studio sugere marcar o passo que a mostra.
- **Painel "Modo stream".** Lista tudo que está marcado (assets, falas, passos), com atalho para cada um, e um interruptor "Ver como modo stream" que troca o roteiro, as miniaturas e o Editor de telas para a versão censurada. O botão "Modo stream" da barra do Preview liga e desliga o modo no jogo em execução (`preview.set_setting`, Preview Protocol §3), e o Editor de telas finge o modo com `simulate.content_filter`.
- **Validador.** Os avisos W024 e W025 (voz sem versão censurada numa fala censurada) levam ao asset ou à fala; R022 numa tela aponta a ação que depende do modo.
- **Tradução.** A planilha (§9) traz as versões censuradas como linhas próprias, logo abaixo do original, com a coluna "versão censurada" marcada.
- **Exportação.** O assistente (§7.1) pergunta a edição: "Completa (o jogador escolhe)" ou "Só a versão censurada" (Build System §5.4), e pode gerar as duas de uma vez.

### 11.3. Créditos de assets de terceiros

Decisão de 2026-11-22: o crédito de arte, música ou som feito por outra pessoa fica no próprio asset (`credit`, Data Model §10.1), e não num texto digitado na tela de créditos.

- **Ao importar**, o Asset Manager pergunta "De onde veio?": "Fiz eu / minha equipe" (sem crédito) ou "De outra pessoa ou pacote", que abre os campos Autor, Licença, Link, "Texto que a licença pede" e "Arquivo da licença". Ao importar uma pasta inteira, a resposta vale para todos os arquivos dela, e um `ReadMe.txt`, `LICENSE`, `OFL.txt` ou `CREDITS` na pasta é oferecido como arquivo da licença (`license_file`). Uma fonte importada de um pacote OFL já vem com o `OFL.txt` como arquivo da licença.
- **No Asset Manager**, um asset com crédito ganha um selo, e o filtro "De terceiros" lista todos, para o autor conferir antes de publicar.
- **Na tela de créditos**, o Editor de telas e o Preview mostram a `licenses_list` com o aviso do motor e os créditos dos assets usados no jogo, a partir do `licenses.json` que o Studio grava junto com o bundle do Preview. Um asset sem uso não aparece, como no build (Build System §4.5).
- **Validador.** U009 avisa quando a tela de créditos não mostra as licenças, e na exportação vira erro, porque o aviso do motor é obrigatório.

## 12. Acessibilidade

Decisão de 2026-11-14: o v1 garante este mínimo no jogo exportado, sem trabalho do autor.

| Recurso | Onde fica | Observação |
|---|---|---|
| Tamanho do texto ajustável (80% a 200%) | `PlayerSettings.text_scale` | O tema define o tamanho base; a caixa de diálogo cresce ou rola |
| Velocidade do texto e texto instantâneo | `PlayerSettings.text_speed` (0 = instantâneo) | Já existia |
| Desligar animações (transições, tremidas, `[speed]`) | `PlayerSettings.reduce_motion` | Transições viram corte seco; `[pause]` continua valendo |
| Legendas de voz e de sons com significado | `PlayerSettings.subtitles` | Falas com `voice` já têm texto; `audio` de `sfx` ganha `caption` opcional |
| Menus e escolhas só por teclado ou gamepad | Runtime, ações `vn_*` (Plugin SDK §5.7) | Foco visível em todos os botões; o tema define `colors.focus` |
| Alto contraste na caixa de diálogo | `PlayerSettings.high_contrast` | Fundo opaco e cor de texto de contraste ≥ 4,5:1 |

O Editor de telas avisa quando a cor do texto sobre o painel tem contraste abaixo de 4,5:1. Leitor de tela fica fora do v1.

## 13. Fora de escopo do v1

Edição colaborativa em tempo real; editor de animações e câmera (vem por plugin); importação de Fountain; leitor de tela; telas com código próprio (o que as ações da UI Spec §4 não cobrem exige um plugin); voltar falas (rollback) no jogo.

## 14. Validador

O Studio implementa as regras do Content Validator (Data Model §11) em TypeScript. `tools/validate.py` é a implementação de referência: os dois DEVEM dar o mesmo resultado nos casos de `tools/test_validate.py`.

## 15. Interface do Studio

Esta seção descreve a organização da interface que sustenta os requisitos acima (decisão D1 do roadmap). Ela diz **o que o autor encontra e onde**, não o desenho visual. Nomes de botões vêm da tradução do Studio nos 9 idiomas; aqui aparecem em português.

### 15.1. Casca do aplicativo

- **Barra superior:** nome do projeto, Desfazer e Refazer (com o nome da ação), a lista de histórico e o menu do aplicativo. O idioma da interface só aparece nas Preferências.
- **Abas dos editores:** Início, Configurações do projeto, Capítulos, Editor de cenas, Personagens, Variáveis, Asset Manager, Editor de telas, Plugins, Histórico, Tradução, Modo stream e Exportar. Setas, Home e End movem entre as abas. "Ir até lá" (§6) abre o editor certo e seleciona o ponto.
- **Doca inferior:** Problemas (com a contagem de erros e avisos), Preview e Extensões. A doca vale para qualquer editor, e trocar de aba não desmonta o Preview, que continua rodando.
- **Rodapé de status:** à direita da doca, a seleção atual do Editor de cenas ("Cena “X” · passo N de M (tipo)") e o estado da gravação ("Tudo salvo", "Salvando…" ou o erro com "Tentar de novo").

### 15.2. Editor de cenas

O editor tem três colunas. Em uma janela de 1456×819 o centro ocupa mais de 60% da largura.

| Coluna | Conteúdo |
|---|---|
| Esquerda | Cenas agrupadas por capítulo, mais "Cenas sem capítulo"; busca; ver no capítulo, renomear, duplicar, mover para capítulo, deixar sem capítulo e apagar |
| Centro | **Roteiro** ou **Grafo** do mesmo conteúdo, com a busca de texto (nesta cena ou no projeto), "Testar desta cena" e "Testar deste passo" |
| Direita | Abas **Passo** (inspetor), **Disponibilidade** (com "Abrir Preview") e **Problemas da cena** (com a contagem) |

**Roteiro.** Os passos aparecem na ordem em que a história é jogada, não na do arquivo; passos que ninguém alcança ficam sob um aviso próprio. Cada tipo de passo tem cor e ícone, e o nome do tipo continua escrito. A fala se edita na própria linha, e o cursor nela a seleciona; o passo inserido já nasce selecionado, com o cursor no texto. Teclado: Enter cria uma fala, Tab troca a personagem, ↑/↓ navegam, Alt+↑/↓ movem, Delete apaga, Ctrl+C/X/V/D copiam, recortam, colam e duplicam. Ctrl/Cmd+clique e Shift+clique selecionam vários passos; copiar, colar, duplicar, apagar e marcar para o modo stream valem para a seleção e cada ação é **um** passo de desfazer. Ao colar em outra cena, ligações para passos que não existem lá são descartadas e o autor é avisado. Mover um passo avisa o que muda no fluxo (§1 princípio 4: nada se perde, tudo se desfaz).

**Grafo.** Cada passo é um cartão; arrastar o cartão guarda a posição, puxar de uma alça a outro cartão liga o desvio, Backspace apaga a ligação ou o passo selecionado, e **Organizar** apaga as posições para o layout automático valer de novo. As alças mostram os nomes do autor (por exemplo, os desfechos de um minijogo com o rótulo do plugin).

**Inspetor (aba Passo).** Referências são sempre listas pelo nome: personagem, expressão (as da personagem), asset (com miniatura ou botão de ouvir), cena, final e evento (os declarados em `project.json`), cursor, variável e atividade de plugin (agrupada por plugin). Texto que o schema só aceita num formato fica no campo com o aviso até valer, e nunca vai para o documento inválido. O destino de uma opção, área clicável, caso ou saída ("Ir para") oferece os passos desta cena, as outras cenas que ela pode pedir (R014) e "Criar uma cena nova"; para outra cena, o Studio mantém o passo "Fim da cena" com `then.scene` que o formato exige, reaproveita-o e o retira quando só servia àquela ligação. A cena criada assim fica no mesmo capítulo e só toca quando chamada. Um erro de edição nunca altera nada e diz isso ("nada foi alterado"), com os detalhes técnicos recolhidos.

**Passo de plugin.** Os parâmetros são um formulário gerado do `params_schema` (rótulo e dica de `title`/`description`, limites validados, formatos `vn-*` como seletores). "Para onde ir" tem um destino por desfecho com o rótulo de `outcome_labels`; o aviso de pular diz para onde a história vai e que os efeitos não acontecem; os `suggested_effects` aparecem como frases e o autor só escolhe a variável. Os textos vêm de `plugin_locales` no idioma da interface, depois no idioma-base do plugin, depois do próprio manifesto (Plugin SDK §4.4).

**Capítulos e cenas.** Quem cria capítulos e cenas em ordem tem uma história que toca inteira, sem abrir painel avançado: o capítulo novo entra depois do último (a não ser que o último já diga o que vem depois ou encerre o jogo), apagar um capítulo do meio liga o anterior ao seguinte, e a primeira cena de um projeto novo volta à seleção de cenas. O que mesmo assim nunca tocaria aparece em Problemas (W026 a W029, §6). Lista de condições vazia diz o que acontece naquele lugar, e grupo de condições vazio avisa que vale sempre.

**As duas abas são um sistema só.** Capítulos aparecem na ordem de `project.chapters` e cenas na de `scheduling.order` e, sem ele, na de criação, em toda lista do Studio. A cena e o capítulo escolhidos acompanham a troca de aba. Capítulos e cenas abre a cena no Editor em um clique, o Editor volta ao agendamento dela em um clique, e o menu da cena é o mesmo nos dois lugares.

**A árvore da história.** As duas abas têm a mesma árvore de capítulos e cenas: recolher, buscar por nome (a busca abre o que está recolhido), contagem de cenas e marcas de capítulo inicial, cena de abertura, cena manual, cena que repete e item que nunca toca (W026 e W027). Arrastar, ou Alt+↑ e Alt+↓, muda a ordem: a das cenas em `scheduling.order`, gravada só nas cenas que precisam dela, e a dos capítulos em `project.chapters`. Se os capítulos formam uma sequência simples (o primeiro é o `start_chapter`, cada um tem só o seguinte em `next`, sem condição, e nenhum usa `end_game`), `start_chapter` e `next` acompanham a nova ordem; senão, só a lista muda, e o Studio avisa. Soltar uma cena em outro capítulo segue as regras de mover.

**Agendamento simples primeiro.** Capítulos e cenas resume o capítulo em uma frase e mostra as cenas antes das regras do capítulo, que ficam recolhidas. Na cena ficam à vista a predefinição, as condições, os grupos e o capítulo; modo, prioridade, máximo, intervalo, peso e ordem ficam em "Avançado", aberto quando nenhuma predefinição descreve a cena. O nome de um grupo de exclusividade é livre: vai para `description`, e o `id` é gerado. Título de cena ou capítulo nunca fica vazio: apagado, volta ao anterior. A gravação apaga a pasta de `scenes/…` que ficar vazia.

**Roteiro, inspetor e teste.** O número de um passo é a posição dele no Roteiro, a mesma nas listas de destino, no Grafo, na busca, no rodapé e nos Problemas. Uma fala curta ocupa uma linha, e o campo cresce com o texto. Arrastar um passo pela alça recorta-o da corrente e o encaixa depois do passo escolhido, com `next` explícito ou não; opções e casos que levam a ele continuam levando, e o Studio avisa. Não se solta depois de um passo que encerra o caminho. O inspetor recolhe, e a escolha fica nesta máquina. Os campos de censura aparecem só quando o projeto usa o modo stream (qualquer marca), com "Ver como modo stream" ligado ou a pedido. "Testar desta cena" e "Testar deste passo" gravam, abrem o Preview se preciso e começam o jogo, com a imagem inteira à vista em qualquer altura do painel. Um passo sem o essencial (cenário sem imagem, salto sem destino, som, personagem, acontecimento ou minijogo por escolher) dá um problema só, que diz o que escolher.

**Mover e apagar cenas** funciona igual nas duas abas. Mover uma cena ligada a outras do capítulo mostra as ligações que quebrariam (R014) e oferece levar as cenas juntas, deixar a cena sem capítulo (quando isso resolve) ou desfazer as ligações. Apagar pede confirmação e lista as cenas que levam a ela, que passam a voltar à seleção de cenas, os papéis dela no capítulo e as condições que a citam; as traduções dela saem junto. Cada ação é um passo de desfazer.

### 15.3. Acessibilidade da interface

Abas, barras de ferramentas e listas usam os papéis e rótulos de acessibilidade padrão; a cor nunca é a única pista (o ícone e o nome do tipo continuam); todo editor é operável por teclado. Leitor de tela completo continua fora do v1 (§13).
