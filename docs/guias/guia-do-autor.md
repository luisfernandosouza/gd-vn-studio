# Guia do autor

Para quem escreve e ilustra uma visual novel no Studio, sem programar. O que o Studio faz está definido nos [Requisitos de autoria](../specs/04-studio-authoring-requirements.md); este guia é o caminho prático, do projeto novo ao jogo exportado.

## 1. Criar e abrir um projeto

1. Abra o Studio e escolha **Novo projeto**. O Studio cria a pasta com um capítulo, uma cena inicial e o tema `classic`.
2. Em **Configurações do projeto**, preencha título, versão, autores, idiomas e resolução. Quem tem texto pequeno ou cores claras vê ali o aviso de contraste (mínimo 4,5:1).
3. Para continuar um projeto, use **Abrir**. Se o projeto veio de uma versão mais antiga do formato, o Studio mostra o que vai mudar, guarda uma cópia em `.vnstudio/backups/` e só migra depois da sua confirmação.

O Studio salva sozinho e guarda pontos de histórico (seção 8). Não existe "Salvar".

## 2. Capítulos e cenas

- **Capítulos e cenas**: crie, renomeie e reordene. A ordem do capítulo e o capítulo inicial ficam em Configurações do projeto.
- **Editor de cenas** tem duas vistas do mesmo conteúdo. **Roteiro** é a lista de passos: falas, escolhas, efeitos, desvios, troca de cenário, personagens que entram e saem, áudio, esperas e fim. **Grafo** mostra cada passo como um cartão e permite ligar os desvios arrastando.
- Tudo o que o editor faz pode ser desfeito (Ctrl+Z), inclusive uma sequência de letras digitadas.

## 3. Personagens, cenários e arquivos

- **Personagens**: nome, cor da fala e imagens por expressão.
- **Asset Manager**: importe imagens, músicas e sons. Cada arquivo tem um crédito (autor, licença, origem); o que você preencher aparece na tela de créditos. Um asset pode ter uma versão censurada para a edição censurada do jogo.
- **Cenários** (sets) reúnem fundo e objetos de uma cena e servem de base para pontos clicáveis.

## 4. Variáveis e condições

O **Gerenciador de variáveis** lista as variáveis por escopo (global, personagem, capítulo, cena e "do plugin"), mostra onde cada uma é usada e permite **renomear em todo o projeto** de uma vez, com um único passo de desfazer. Não dá para apagar uma variável que ainda é usada. Variáveis de plugin só podem ser lidas.

Condições (por exemplo "só aparece se tiver 10 moedas") e efeitos ("soma 5 moedas") são montados por menus, sem escrever expressões. O texto de uma fala aceita `{variável}` para mostrar valores.

## 5. Menus, tema e telas

O **Editor de telas** muda o tema (cores, fontes, tamanhos) e as telas: título, pausa, configurações, galeria, créditos, extras. O preset `classic` já vem completo e traduzido. Clique em um item para ver as propriedades dele à direita, arraste para mover, puxe as alças para mudar o tamanho, dê duplo clique para escrever o texto e use **Testar no jogo** para ver a tela no jogo de verdade.

- **Telas do jogo.** A lista já mostra pausa, salvar, carregar e as outras. Abra uma e clique em **Personalizar** para mudá-la. "Voltar à tela padrão do jogo" desfaz a troca.
- **Adicionar.** Procure um elemento ou uma imagem do projeto e clique, ou arraste até o lugar.
- **Camadas.** O item do topo fica na frente. Arraste para mudar a ordem, dê duplo clique para renomear, use o cadeado para não mexer sem querer e o olho para esconder enquanto edita (no jogo ele continua aparecendo). Ctrl+G junta itens soltos num grupo.
- **Cenário.** No fim das camadas, **Editar** abre o cenário de fundo na mesma área. **Concluir** volta para a tela.

## 6. Tradução

O jogo e o Studio têm textos nos 9 idiomas: en, pt-BR, de, es, fr, it, ja, zh-Hans e zh-Hant. Para traduzir o seu jogo, use **Tradução por planilha**: exporte uma planilha (XLSX ou CSV), entregue ao tradutor e importe de volta. Você também pode **importar um roteiro** em texto ou `.docx` e transformá-lo em cenas.

## 7. Plugins e minijogos

Em **Plugins** você instala minijogos do índice oficial ou de um pacote `.vnplugin`, confere as permissões que cada um pede e concede ou nega. O plugin oficial de pesca (`vnstudio.fishing`) é o exemplo: insira o passo **Minigame → Fishing session** numa cena, escolha a dificuldade e diga para onde ir ao ganhar e ao perder.

## 8. Testar: Preview

O painel de **Preview** joga a cena que você está editando, com o mesmo runtime do jogo final. Edições aparecem sem reiniciar. O **modo stream** esconde o conteúdo marcado como sensível.

## 9. Histórico, recuperação e Git

O Studio cria pontos automáticos a cada sessão e antes de migrações; você pode criar **pontos nomeados**. Restaurar nunca apaga nada: guarda o estado atual e cria outro ponto. Se o Studio fechar de forma inesperada, ele recupera o último lote ao reabrir.

Se a pasta já estiver num repositório Git, aparecem **Enviar** e **Receber**; um conflito é mostrado por cena, personagem ou tela, e você escolhe "manter a minha" ou "manter a recebida".

## 10. Exportar

O **assistente de exportação** valida o projeto, gera o jogo para Windows, Linux, macOS e Web e mostra o relatório do build. As plataformas são independentes: se uma falhar, as outras continuam. A edição censurada e as chaves do salvamento (para o jogo rejeitar saves adulterados) ficam nas mesmas telas. A mesma exportação sai da linha de comando:

```bash
vnstudio validate --export <projeto>
vnstudio build <projeto> --platform windows,linux,macos,web
```

Sem certificado de assinatura configurado, o Windows e o macOS saem sem assinatura, com um aviso (B010). Linux e Web não têm assinatura de código na v1.

## Quando algo dá errado

O painel de problemas descreve cada erro em português claro e tem **Ir até lá**, que abre a cena, a variável ou o arquivo onde ele está. O texto técnico fica em "Detalhes" para quem for pedir ajuda.

## Mais ajuda

- [Glossário](glossario.md): o nome técnico de cada coisa e como o Studio a mostra.
- [Política de revisão de plugins](politica-de-revisao-de-plugins.md): em que confiar antes de instalar um plugin de terceiros.
- [Plano de testes](plano-de-testes.md): como testar o jogo e o Studio, e em quais plataformas.
- [Política de segurança](../../SECURITY.md): como relatar uma vulnerabilidade.
