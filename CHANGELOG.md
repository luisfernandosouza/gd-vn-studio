# Changelog

Cada componente tem SemVer próprio e uma tag com prefixo (spec 09 §1). Este arquivo registra a primeira versão de cada um; o do plugin de pesca fica em [`plugins/fishing/vn_plugins/fishing/CHANGELOG.md`](plugins/fishing/vn_plugins/fishing/CHANGELOG.md). Fica na raiz de propósito: os `.md` não entram nos artefatos distribuídos (spec 09 §1.2).

## Próxima

### Studio 1.5.0
Reúne as entradas abaixo, até a da 1.4.0: o Editor de cenas e Capítulos e cenas revistos em cinco etapas. O formato dos projetos não mudou.

### Capítulos e cenas, etapa 5: escrever, arrastar e testar
- **"Testar desta cena" num clique**: o Studio grava, abre o Preview e começa. O jogo aparece inteiro, e cada painel de baixo lembra a sua altura.
- **Falas compactas**: uma fala curta ocupa uma linha, e o campo cresce com o texto. O inspetor recolhe.
- **Arraste os passos** pela alça para mudar a ordem, também nas cenas ligadas pelo Grafo. No Grafo, o cartão acompanha o mouse, e Delete também apaga.
- O número do passo é o mesmo no Roteiro, no Grafo, nas listas de destino e nos Problemas.
- As opções de censura só aparecem em projetos que usam o modo stream, ou quando você pedir. O passo de cenário mostra primeiro as imagens de cenário.
- Mensagens mais claras: um passo incompleto dá um aviso só, que diz o que escolher; fala ou opção sem texto avisa; o histórico usa os nomes da tela.

### Capítulos e cenas, etapa 4: a árvore da história
- **Uma árvore só, nas duas abas**: capítulos que recolhem, busca, contagem e o papel de cada cena à vista (abre o capítulo, só toca quando chamada, repete, nunca toca). A lista rola separada do roteiro.
- **Arraste cenas e capítulos** para mudar a ordem ou o capítulo, ou use Alt+↑ e Alt+↓. Numa história em sequência, o que toca acompanha a nova ordem dos capítulos. Com ramificações, só a lista muda, e o Studio avisa.
- Capítulos e cenas mostra primeiro as cenas e, em uma frase, como o capítulo abre, termina e o que vem depois. As regras do capítulo e os números do agendamento ficam em seções que abrem quando você quiser.
- O grupo "Só uma destas cenas pode acontecer" aceita qualquer nome. Título apagado volta ao anterior, em vez de ficar vazio.
- Apagar ou mover a última cena de uma pasta de `scenes/` apaga também a pasta vazia.

### Capítulos e cenas, etapa 3: escrever e ligar
- **Uma opção leva direto a outra cena**: em "Ir para", escolha a cena ou crie uma na hora, já com o texto da opção no título. O Studio cria e limpa sozinho o "Fim da cena" que faz a ligação. Vale também para áreas clicáveis, casos do Desvio e a saída.
- Pôr o cursor numa fala mostra essa fala no inspetor, e o passo inserido já fica selecionado e pronto para escrever.

### Capítulos e cenas, etapa 2: as duas abas como uma só
- Capítulos e cenas aparecem na mesma ordem em todas as telas: a dos capítulos do projeto e, dentro deles, a das cenas.
- **Abrir no Editor** (ou dois cliques na cena) e, no Editor, o nome do capítulo leva de volta ao ponto certo. A cena escolhida acompanha a troca de aba.
- O menu "⋯" e o botão direito têm as mesmas ações nas duas abas, com Renomear e Duplicar também em Capítulos e cenas.
- "Cenas globais" agora se chama "Cenas sem capítulo" em todas as telas.

### Capítulos e cenas, etapa 1: história que toca inteira
O formato dos projetos não mudou, e projetos existentes abrem iguais.
- Capítulo novo já vem depois do anterior, e a primeira cena de um projeto novo não encerra mais o jogo. Apagar um capítulo do meio liga o anterior ao seguinte.
- **Problemas** avisa o que o jogador nunca veria: capítulo sem caminho, cena que espera um chamado que não existe, abertura que sempre encerra o jogo e capítulo com condição de fim vazia. A maioria se conserta num clique.
- Mover uma cena ligada a outras mostra o que quebraria e oferece levar todas juntas. Apagar mostra quem é afetado e confirma.
- **Arquivo mudado por outro programa não é mais sobrescrito**: o Studio pergunta qual versão fica e guarda a outra em `.vnstudio/conflicts/`.
- "Ir até lá" abre o capítulo ou o agendamento da cena, e a busca de comandos (Ctrl+K) lista os capítulos.
- Os textos de condição vazia dizem o que acontece em cada lugar.

### Studio 1.4.0
Reúne as entradas abaixo, até a da 1.3.0: as três etapas do novo Editor de telas.

### Editor de telas, etapa 3: organizar
Projetos atuais abrem sem mudança. O formato ganhou um campo opcional, `editor`, com nome, cadeado, olho e grupo dos itens. **Depois de usar esses recursos, abra o projeto só no Studio novo:** o 1.3.0 e os anteriores acusam erro nesse campo.
- **Camadas**: painel sempre à vista com a ordem, o nome, o olho e o cadeado de cada item. Arraste para mudar a ordem ou para pôr e tirar de uma lista. Ctrl+G agrupa itens soltos.
- **Telas do jogo na lista**, com miniatura. **Personalizar** traz a tela para o projeto, e dá para voltar à padrão.
- **Biblioteca** em categorias, com busca e as imagens do projeto. Clique ou arraste até a tela.
- **Cenários na mesma área de edição**, com a tela apagada por cima.
- O que se chamava "Grupo" agora é "Lista"; "Grupo" é o de itens soltos.

Correções:
- No idioma do projeto, o texto escrito numa tela com o mesmo id de um elemento padrão era trocado, no jogo, pelo texto padrão.
- Os estilos `title_label` e `hud_button`, que vêm com o jogo, não são mais acusados como inexistentes.

### Editor de telas, etapa 2: editar com o mouse e o teclado
O formato dos projetos não mudou.
- Alças para redimensionar, medidas durante o gesto, guias de alinhamento e zoom.
- Itens de um grupo mudam de ordem, entram e saem dele por arraste.
- Seleção de vários itens, copiar e colar (também entre telas), duplicar, excluir e menu do botão direito.
- Texto escrito na própria tela, com duplo clique.
- Áreas clicáveis movidas e redimensionadas por arraste.
- As setas movem 1 px, ou 10 com Shift. O encaixe na grade passou de 48 para 8 px.

### Editor de telas, etapa 1: ver e editar sem obstáculos
A aba "Menu Editor" agora se chama **Editor de telas**. O formato dos projetos não mudou.
- A prévia mostra a tela como o jogo: fundo e cenário, fontes, estilos, tamanho das imagens e posição dentro dos grupos. A diferença para o Godot é de no máximo 2 px, conferida por teste.
- Três colunas fixas. A área de edição se ajusta à janela e a página não rola mais.
- À direita ficam só as propriedades do item selecionado, em seções e com nomes traduzidos. Posição e tamanho em pixels.
- **Testar no jogo** abre a tela em edição no Preview.
- Ctrl+Z volta a funcionar com um item em foco, e os botões de criar tela, cenário, camada e estilo liberam enquanto o nome é digitado.

### Studio 1.3.0
Reúne as entradas abaixo, até a da 1.2.0: o áudio no Studio, no Preview, no jogo e na exportação, e os campos de voz na fala e de som da fala no personagem.

### Áudio: o que se ouve é o que o autor montou (#445)
Runtime:
- O volume geral vale uma vez só. Antes 50% saía como 25%. **Jogos feitos com a versão anterior ficam mais altos com o mesmo ajuste.**
- Os fades duram o tempo pedido (duravam a metade), também no Preview do painel, onde o de entrada se perdia.
- A música de uma tela suspende a da história e, ao fechar, ela volta de onde parou. A música de tela não vai mais para o save nem desbloqueia a galeria.
- A galeria toca uma música por vez e para ao sair.
- Na pausa, música e ambiente ficam mais baixos e a voz e o efeito em laço esperam a volta.
- Um efeito avulso não tira mais do save o efeito em laço.
- A voz de uma fala interrompida libera o player. No Preview do painel ela para com a fala, e o modo automático a espera.
- Trocar o arquivo de um som durante o Preview troca o que está tocando.
- WAV sem pontos de laço repete sem emenda no Preview em janela e no jogo nativo. No navegador o Godot reinicia o som a cada volta e fica um intervalo de uns 20 ms.
- `voice.blip` do personagem, que já existia no formato do projeto, passa a tocar enquanto a fala é digitada.

Exportação:
- `tema.wav` convertido não toma mais o lugar do `tema.ogg` de outro asset.
- Sem `ffmpeg`, a música em WAV sai com o laço ligado; o campo `import` vale também para MP3 e efeitos.

Studio:
- A fala tem o campo Voz, e o personagem o campo Som da fala.
- A lista de sons mostra primeiro os do tipo do canal.
- Um passo de som que passa de tocar para parar perde os campos que só valem ao tocar (um deles dava erro escondido).
- Ouvir um som para o anterior, trocar o asset para o som, e uma falha aparece no botão. O protocolo local atende pedidos por trecho.

### Studio 1.2.0
Reúne as entradas abaixo, até a da 1.1.1: plugins completos (inclusive no Preview), a pesca no menu Minijogos e correções do Studio, do Preview, do runtime e da exportação.

### Indicador de avançar o diálogo
- O ▼ da caixa de diálogo é desenhado em vez de escrito. No Preview do painel e no jogo Web ele aparecia como um quadradinho com "25BC".

### Minijogo no modo livre
- O minijogo aparece por cima do menu e recebe a entrada; antes ficava escondido atrás da tela.
- Esc (`vn_menu`) volta a pausar e perguntar "Sair do minijogo?".
- O quadro de recordes da tela é atualizado quando o minijogo termina.

### Plugins no Preview (#426)
- O Studio empacota cada plugin ativo e confirmado num `.pck` e o Preview (painel e janela) o monta em `res://vn_plugins/`. "Recarregar do disco" troca o código alterado.
- `preview.load` e `preview.reload_plugins` ganham `plugin_packs`.
### Plugins: robustez e documentação (#428)
- `plugin.json` com tipos errados vira falha registrada no runtime.
- O comando `create` do guia do dev volta a funcionar e é testado na CI; README, comentários e a versão do Runtime SDK atualizados.
### Plugins: Editor SDK completo e protegido (#427)
- Assets (`getUrl`, `import`), `schemas.validate`, os eventos do Studio, os inspetores próprios e o `migrateConfig` passam a funcionar.
- `config.set` segue o `config_schema`; inspetor só para atividade do próprio plugin; extensão que não responde não prende o Studio.

### Plugins: atualizar não perde cenas nem configuração (#425)
- A atualização mantém `grants.scenes` e as variáveis concedidas pela configuração.
- O Studio aplica as `config_migrations`; uma migração destrutiva pede confirmação.
### Plugins: entrada, sorteio e assinaturas como na spec (#424)
- Sem `input.capture`, o overlay não recebe mouse, teclado nem foco.
- `handle.rng` sai da semente do jogo: mesma semente, mesmo minijogo. O save ganha `scene.activity_index`.
- `events.subscribes` do manifesto passa a limitar as assinaturas fora do namespace. **Quem assina `sys.*` ou `story.*` precisa declarar o padrão.**
### Plugins: ativar e desativar (#423)
- O Plugin Manager ativa e desativa um plugin; `plugins.json` é o dono do estado.
- O validador e o build apontam conteúdo que usa um plugin desativado (P024) e plugin ativo que depende de um desativado (P025).

### Plugins: compatibilidade e conflitos conferidos antes do jogo (#422)
- A instalação recusa plugin fora das faixas (runtime, SDKs, Godot, Studio), com manifesto inválido, namespace repetido ou que um dependente não aceite.
- O validador e o build acusam P022 e P023. Problemas de dependência aparecem antes dos de validação.
### Segurança: confiança conferida no build (#419)
- `vnstudio build` e `stage` param (B019) num plugin local não confirmado nesta máquina; `--trust-plugins` dá a confirmação na CI. O nível `official` do lock só vale se o índice oficial confirmar o pacote.
- A confirmação leva o identificador da máquina. Confirmações antigas precisam ser dadas de novo.
- Um plugin vinculado também precisa de confirmação nesta máquina. Vínculos antigos: rode `vnplugin link` de novo ou confirme no Plugin Manager.

### Plugins: telas, sons e assinaturas têm dono (#420)
- Pausar o jogo pausa o minijogo, as telas e os sons dos plugins.
- O que um plugin cria durante uma atividade sai quando ela termina; o resto sai quando o plugin é descarregado ou fica *faulted*.

### Parâmetros de atividade recebem os valores padrão (#421)
- O compilador e o runtime preenchem os `default` do `params_schema`. O minijogo de pesca roda só com `difficulty`.

### Segurança: leitura de pacotes de plugin (#417)
- Um `.vnplugin` com caminho que sai da pasta de destino, nome repetido ou descompressão acima do limite é recusado inteiro, na CLI, no build e no Studio. O `plugin-lock.json` é conferido pelo schema antes de qualquer pacote ser aberto.
- `fflate` 0.8.4.

### Runtime: falha de plugin não apaga dados (#418)
- Erro em `_vn_save`, numa migração de save ou de perfil ou em `_vn_load` mantém o dado anterior com a versão antiga, em vez de gravar `null` por cima.

### Plugin `vnstudio.fishing` 1.0.1 e empacotamento (#389)
- O pacote sai com a extensão do editor compilada; na 1.0.0 faltava `editor/dist/index.js` e ela nunca rodava. A CI compila `editor/src/` antes de empacotar.
- `vnplugin package` e `vnplugin publish` recusam o plugin quando falta um arquivo declarado em `entrypoints`.

### Studio: achados menores do teste manual (#395, #402)
- Roteiro: uma escolha em que toda opção tem destino e alguma está sempre visível não "segue" mais para o passo de baixo; mover uma fala para lá avisa e mostra o selo "Inalcançável".
- Trocar de aba e voltar mantém a cena e o passo abertos; o passo de plugin mostra o nome da atividade; o Roteiro diz como sair do texto pelo teclado.
- Desfazer mostra o nome do campo ("Editar Texto"), e "Onde é usado" do asset mostra o título da cena ou do personagem.
- Instalar ou atualizar um plugin cria antes um ponto no histórico; o quadro das permissões entra na tela e recebe o foco.
- O menu mostra a versão do Studio, a tela Início conta as imagens e o `build-manifest.json` grava a versão do Studio em `tools.studio`.
- Exportar funciona no Linux sem a pasta Documentos.
- O iframe das extensões de editor perde a ponte nativa do WebView2 (`chrome.webview`) antes de carregar o plugin.
- Acessibilidade: contraste dos botões no tema escuro, nome das linhas do Roteiro e dos botões de Plugins e Modo stream.

### Runtime: pergunta da escolha legível e nome do idioma (#402)
- A pergunta acima das opções de escolha (e o texto do Interact) tem fundo escuro próprio, legível sobre qualquer cenário.
- O seletor de idioma mostra o nome na própria língua ("Português (Brasil)", "日本語"), não o nome em inglês do Godot.
- O rótulo de slider e de select segue o `outline` do estilo `label` do tema, como o rótulo comum.

### Studio: autosave (#412)
- Guardar uma versão, exportar, instalar ou remover um plugin sem edição pendente não desliga mais o autosave. Antes, as edições seguintes ficavam em "Salvando…" e não iam para o disco até reabrir o projeto.

### Studio: doca e status sempre visíveis (#391)
- A janela não rola mais: só os painéis rolam, e a doca (Problemas, Preview, Extensões) e o indicador de gravação ficam à vista em qualquer cena e tamanho de janela.
- Em janelas estreitas, os botões de mover e remover ficam dentro da coluna do Roteiro.

### Studio: importar planilhas grandes de tradução (#390)
- Importar 10 mil linhas não congela mais a janela por dezenas de segundos: o valor atual de cada texto é lido enquanto o patch se aplica, e não refazendo o patch a cada linha.

### Studio: autosave (#412)
- Guardar uma versão, exportar, instalar ou remover um plugin sem edição pendente não desliga mais o autosave. Antes, as edições seguintes ficavam em "Salvando…" e não iam para o disco até reabrir o projeto.


### Exportação: substitutas do modo stream (#394)
- A imagem ou o som que substitui um asset no modo stream vai para o jogo junto com o original; antes era podado como "não usado" (B008) e a cena ficava sem fundo.

### Studio: plugins numa máquina nova e extensões (#388, #401)
- Abrir um projeto baixa os pacotes de plugin que o lock fixa e faltam na máquina, sem mudar `plugins.json` nem o lock; se não der, a aba Plugins mostra "Baixar plugins do projeto" (#388).
- O catálogo oferece "Atualizar" quando tem versão mais nova; a configuração do plugin é mantida (#388).
- Confirmar um plugin inicia a extensão na hora, e as extensões recebem o passo selecionado (`node.selected`, SDK §10.3) (#401, #309).

### Runtime: defeitos do teste manual da 1.1.1 no Windows (#398, #399, #400)
- Modo stream ligado antes de começar a jogar (na primeira abertura, no título ou já gravado) vale também para falas, opções e passos; no Preview, o botão da barra chega ao palco, ao som e aos textos. `sys.content_filter_changed` passa a ser emitido (#398).
- A janela do jogo exportado abre centralizada e inteira na área útil da tela; trocar VSync ou FPS não mexe mais nela (#399).
- O palco passa de uma cena para a outra (regra escrita no RT §5.4) e o save entre duas cenas o guarda em `state.stage` (#400). Começar uma partida (também no Preview) limpa o palco.
- Carregar um save pelo título não cala mais a música da cena salva, defeito do ajuste do #403.

### Studio 1.1.1: defeitos graves do teste da 1.1.0 no Linux (#387, #392, #393)
- Plugins: instalar do catálogo oficial e do GitHub funciona no app empacotado; o download sai pelo lado nativo (sem CORS), só por HTTPS nos servidores do GitHub, e o `integrity` segue conferido (#387).
- Jogo exportado: botões com `appear` dentro de um container em coluna não ficam mais empilhados no menu do título (#392).
- Linux: sem o `secret-tool`, o build para com a mensagem certa ("cofre do sistema indisponível", com o pacote `libsecret-tools` a instalar ou `VNSTUDIO_SAVE_KEY`) em vez de pedir para importar uma chave; `libsecret-tools` (deb) e `libsecret` (rpm) passam a ser dependências dos pacotes (#393).
- Jogo e Preview: a música do título não toca mais junto com a da história; ela é a música do canal (um nó de música a substitui) e para ao iniciar ou carregar (#403).
- Pendentes, fora desta versão: digitação em cenas longas (#327) e importação de planilhas grandes (#390); a validação no Windows segue manual (#334).

### Studio 1.1.0: editor reformulado (Fases 2 a 7 do `PROJECT_ROADMAP.md`)
- Interface: editor em 3 colunas com painel direito em abas, navegação por abas, doca Problemas/Preview/Extensões, rodapé de status, paleta de comandos (Ctrl+K) e erros do editor em linguagem simples (F2.3, F2.5, F3.1, F3.2, F3.7, F5.7, F5.9; #290, #292, #323).
- Roteiro: guiado pelo fluxo, teclado, "+" entre linhas e menu de passos agrupado com busca, multi-seleção com copiar, colar, duplicar e apagar, cor e ícone por tipo, anotações e filtro, resumos de todos os tipos de passo e passo inicial editável (F3.5, F3.6, F3.8, F3.9, F3.10, F5.1, F5.4, F5.11, #317, #321).
- Cenas e capítulos: coluna de cenas por capítulo com busca, renomear, duplicar, mover e apagar; apagar capítulo; "Testar desta cena"; o arquivo acompanha o título (F3.11, F4.2, F4.7, F4.11; #308, #312, #314).
- Edição: seletores por nome no inspetor, `{variável}` como pastilha, passo de plugin por formulário, sugestão de "Se falhar" e "Habilitada se", mini-palco e área clicável dos hotspots desenhada sobre o cenário (F3.4, F3.12, F3.14, F5.5, F5.6, F5.8; #306, #319, #320, #322).
- Busca de texto na cena e no projeto (com japonês e acento decomposto) e grafo que apaga passos, com botão Organizar (F5.2, F5.3; #316).
- Assets e mídia: gestão de assets, imagens no Menu Editor, componentes de UI e mídia (F2.1, F2.4, F4.1, F4.6; #289, #291, #307, #311).
- Plugins: formulário de `config_schema` no Plugin Manager, host de extensões de editor e leitura de manifestos de catálogo, GitHub e pacote; token do GitHub lido do chaveiro (F2.2, F4.3, F4.4; #238, #309).
- Validação e disponibilidade: W020 lê as fontes do tema, W005 aproximado e "Tornar esta cena disponível" no painel Disponibilidade (F4.8, F4.9; #239, #313).
- Histórico: painel do histórico de desfazer e ponto automático antes de cada build (#240).
- Desempenho e qualidade: metas medidas, roteiro de 500 passos fluido, arquivos pelo IPC como corpo cru, log de erros em arquivo, auditoria de acessibilidade e resoluções, E2E do app empacotado com `tauri-driver` (F6.1 a F6.6, F7.1; #329, #333).
- Correções: autosave que ficava em "Salvando…" (#282) e os defeitos #285–#288 abaixo.
- Documentação e exemplos: manual do autor, SECURITY.md, glossário, plano de testes, ADD v0.2, READMEs, spec 04 §15 (interface do Studio), roteiro de teste manual de aceite no Windows e exemplo de CI do autor (`vnstudio build`); a demo foi sincronizada (#241, #245, #246, #248, #335).
- Instaladores: Windows e Linux. O macOS não é construído nesta versão. O teste manual de aceite no Windows (#334) segue pendente e não bloqueia a publicação.

### Studio: defeitos da revisão de 15/12/2026 (#285–#288)
- Preview no painel: música, efeitos e voz, fontes e imagens de tela, e assets pedidos por plugins também esperam o arquivo chegar (`asset_ready`) em vez de falhar no primeiro pedido; o Plugin SDK ganha o sinal `ctx.assets.asset_ready` (#285).
- O inspetor só grava texto no formato que o schema aceita (valor da opção, expressão, final e `record`) e não cria efeito sem variável gravável (#286).
- O idioma padrão do projeto novo vem do idioma da interface do Studio, não do sistema (#287).
- Os nomes das ações do Desfazer e Refazer passam por `t()` nos 9 idiomas (#288).

### Studio 1.0.3: Preview do painel
- Preview no painel: o fundo e os sprites pedidos pela primeira vez não ficam mais pretos; o palco redesenha quando o arquivo chega ou é trocado (#281, PR #283).

### Studio 1.0.2: confiabilidade (Fase 1 do `PROJECT_ROADMAP.md`)
- Fechar a janela grava o que estiver pendente; se a gravação falhar, o Studio pergunta antes de sair. A atualização automática também grava antes de instalar (#261).
- Um erro num editor não derruba o app: o editor mostra "Recarregar este editor" e "Copiar detalhes" (#262).
- Os contadores do resumo do projeto mudam na hora ao criar ou apagar capítulos, cenas e personagens (#263).
- O passo Fim tem um só campo "Depois"; pedir uma cena grava `{ scene }` e só oferece cenas do mesmo capítulo ou globais (#264).
- Mover um passo no Roteiro preserva as ligações dos outros passos e avisa quando um passo sai do fluxo (#265).
- Texto de campo JSON que não grava fica no campo com o motivo, mesmo trocando de passo (#266).
- Desfazer e Refazer ficam numa barra comum a todos os editores, com o nome da ação; Ctrl+Z, Ctrl+Shift+Z e Ctrl+Y valem em qualquer foco (#267).
- A mesma barra mostra o estado da gravação, com "Tentar de novo" quando falha (#268).
- A janela do Preview abre dentro da área útil do monitor do Studio, com a barra de título visível (#269).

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
