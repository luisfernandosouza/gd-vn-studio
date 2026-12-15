# Teste manual de aceite do Studio 1.1.0 no Windows

Roteiro para quem for aceitar a 1.1.0 (F7.2, #334). Cada passo diz o que fazer e o que deve acontecer; o resultado vai na tabela da seção 8 ou numa cópia deste arquivo. Os critérios vêm do [roadmap](../../PROJECT_ROADMAP.md) (seção "Aceite" de cada fase). Itens de tarefas que ainda não entraram na versão testada ficam marcados **N/A** com o motivo, não "passou".

## 1. Antes de começar

| Item | Valor |
|---|---|
| Versão testada (menu Sobre e nome do instalador) | |
| Windows (versão, 64 bits) e escala da tela (%) | |
| Quem testou e quando | |
| Instalador | `.msi` ou `.exe` baixado da página de release, nunca de um build local |

Material: o instalador da 1.1.0, a pasta do projeto de demonstração (`gd-vn-studio-demo`, privado, peça ao Luis) e um pendrive ou pasta vazia para os testes de disco. Instale numa máquina que não tenha o Studio, ou desinstale a versão anterior antes. Anote qualquer erro com a tela inteira (Win+Shift+S) e, se houver, o texto de "Copiar detalhes".

**Regra de registro:** passou, falhou ou N/A. Falha sempre com o passo, o que apareceu e a captura. Não repita o passo até passar sem registrar a falha.

## 2. Instalação e abertura (Fase 1 e 2)

1. Rode o instalador. **Esperado:** instala sem pedir nada além do padrão do Windows; abre o Studio.
2. Abra a pasta da demo. **Esperado:** abre em até 3 s; o resumo mostra os contadores do projeto (cenas, personagens, imagens) coerentes com os arquivos.
3. Instale o plugin de pesca (catálogo). **Esperado:** a demo continua com 0 erros em Problemas; antes de instalar, o histórico ganha um ponto "antes da instalação".
4. Abra qualquer imagem do projeto no gerenciador de assets. **Esperado:** toda imagem aparece em miniatura.
5. Troque de editor várias vezes (Cena, Personagens, Assets, Menu). **Esperado:** cada um abre em 1 clique e o Preview, se estiver rodando, continua rodando.

## 3. Perda de dados (Fase 1, P0)

6. Digite uma fala e feche a janela em menos de 1 s, 20 vezes seguidas. **Esperado:** a fala está lá nas 20 reaberturas.
7. Com o projeto numa pasta que você vai desconectar (pendrive), edite, remova o pendrive e espere o aviso. **Esperado:** o indicador de salvamento mostra o erro e "Tentar de novo"; ao recolocar o pendrive e tentar de novo, salva e some o erro. Nada se perde.
8. Em qualquer campo de texto, Ctrl+Z e Ctrl+Y. **Esperado:** desfaz e refaz, com o rótulo da ação no botão da barra.
9. Em um passo com JSON inválido (campo de payload), digite lixo e troque de passo. **Esperado:** o texto não é descartado; há aviso e como descartar.

## 4. Editor de cena (Fase 3)

10. Abra a cena de pesca com a tela em 1456×819. **Esperado:** o centro ocupa mais de 60% da largura; o Grafo usa a altura toda.
11. Percorra todos os passos das 5 cenas da demo. **Esperado:** nenhum ID, UUID ou valor técnico cru (`won`, `lost`, `only`, `skip`) aparece em campo, selo ou resumo; tudo em português.
12. Compare, nas 5 cenas, a ordem do Roteiro com a ordem em que a cena é jogada no Preview. **Esperado:** a mesma; ramos recuados com o nome da opção, "Vindo de…" nas junções, nada inalcançável sem selo.
13. Mova um passo com ↑ ou ↓. **Esperado:** se isso muda o fluxo, aparece o aviso do que foi redirecionado ou ficou inalcançável; Ctrl+Z desfaz tudo.
14. Mude o passo inicial. **Esperado:** o selo "Início" muda de lugar; escolher o primeiro passo remove o campo de início.
15. Adicione uma Escolha e um Desvio. **Esperado:** nascem válidos (nenhum erro em Problemas).
16. Escreva 10 falas só com o teclado (Enter cria fala, Tab troca personagem, setas navegam, Alt+↑/↓ move, Delete apaga). **Esperado:** sem tocar no mouse.
17. Configure o passo de pesca pelo formulário, sem abrir JSON. **Esperado:** parâmetros, desfechos com os rótulos do plugin e efeitos sugeridos.
18. Em modo stream, marque passos e opções com versão censurada. **Esperado:** o Preview mostra a versão certa em cada modo.

## 5. Fora da cena (Fase 4)

19. Gere uma versão de teste (Exportar). **Esperado:** o histórico ganha um ponto "antes do build" com o id do build; o build termina e o jogo abre.
20. Apague um asset usado. **Esperado:** o Studio lista onde é usado antes de apagar.
21. Plugin Manager: configure um plugin que tem `config_schema`. **Esperado:** formulário, não JSON. N/A se F4.4 não entrou.
22. Menu Editor: abra o menu. **Esperado:** imagens reais no canvas; textos fixos no idioma da interface.

## 6. Estabilidade e acessibilidade (Fase 6)

23. Abra o projeto sintético (200 cenas, 10 mil falas, 300 assets). **Esperado:** abre em até 3 s; digitar numa cena de 500 passos não trava (sem engasgo perceptível); validação até 500 ms.
24. Navegue só com o teclado (Tab) pelo editor de cena. **Esperado:** foco sempre visível; leitores de tela leem rótulos nos botões.
25. Repita os passos 10 e 12 em 960×600, 1280×720, 1920×1080 e 2560×1440, e em 1456×819 com 125%. **Esperado:** nada cortado nem fora da tela, inclusive a barra de título da janela do Preview.
26. Force um erro (peça ao dev o "erro de teste" do menu de diagnóstico, se existir). **Esperado:** só aquele editor mostra "Recarregar este editor" e "Copiar detalhes"; o app continua de pé.

## 7. Fechamento (build final)

27. Gere o build de release do jogo da demo e abra o jogo. **Esperado:** abre e joga a história do início ao fim, sem erro.
28. Desinstale o Studio. **Esperado:** a pasta do projeto continua intacta.

## 8. Registro do resultado

| # | Resultado (passou / falhou / N/A) | Observação, captura ou link |
|---|---|---|
| 1–5 | | |
| 6–9 | | |
| 10–18 | | |
| 19–22 | | |
| 23–26 | | |
| 27–28 | | |

**Parecer:** aceito / aceito com ressalvas / recusado. Lista de falhas abertas (uma issue por falha, com o número do passo): 

Quem aprova: Luis. O registro preenchido é anexado à issue #334 e, se aceito, libera F7.4 (release 1.1.0).
