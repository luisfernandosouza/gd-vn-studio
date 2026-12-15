# Glossário: termo técnico e termo exibido

O Studio mostra ao autor palavras do dia a dia; os arquivos, a CLI e as especificações usam os nomes técnicos. Esta tabela liga uns aos outros. Os termos exibidos são os do Studio em português (pt-BR); nos outros 8 idiomas valem as traduções da interface.

## Tipos de passo (`type` do nó)

| Técnico | Exibido no Studio | O que é |
|---|---|---|
| `line` | Fala | uma fala ou narração |
| `choice` | Escolha | pergunta com opções para o jogador |
| `effects` | Efeitos | muda variáveis (soma, define, liga) |
| `branch` | Desvio condicional | segue um caminho conforme condições |
| `jump` | Salto | vai para outro passo ou outra cena |
| `background` | Cenário | troca o cenário |
| `interact` | Interação | cena com pontos clicáveis |
| `show` | Mostrar personagem | personagem entra em cena |
| `hide` | Esconder personagem | personagem sai de cena |
| `audio` | Áudio | toca ou para música e som |
| `wait` | Pausa | espera um tempo |
| `emit` | Emitir evento | avisa o jogo de que algo aconteceu |
| `plugin` | Atividade de plugin | roda um minijogo ou atividade de um plugin |
| `end` | Fim da cena | termina a cena |

## Ligações entre passos

| Técnico | Exibido | Quando |
|---|---|---|
| `next` | Depois | segue o fluxo normal |
| `goto` | Ir para | destino de um salto, caso ou opção |
| `else` | Senão | quando nenhuma condição do desvio vale |
| `on_fail` | Se falhar | quando um efeito não pode ser aplicado |
| `on_error` | Se der erro | quando a atividade do plugin falha ou o plugin está ausente |
| `exit` | Saída | sair de uma interação |
| `outcomes` (plugin) | Para onde ir (um por desfecho) | destino de cada resultado do minijogo, com o rótulo de `outcome_labels` |

## Outros termos

| Técnico | Exibido | Observação |
|---|---|---|
| `set` (cenário) | Cenário | fundo e objetos de uma cena; base dos pontos clicáveis |
| `hotspot` | Área clicável | parte do passo Interação |
| `censor` (`only` / `skip`) | Modo stream: só censurado / só sem censura | marca o passo para uma das duas edições |
| `enabled_if` | Habilitada se | condição que liga ou desliga uma opção |
| `scheduling`, `exclusive_groups` | Disponibilidade da cena | quando a cena pode ser jogada |
| `vn-variable`, `vn-asset`, `vn-scene`, `vn-character` | seletores pelo nome | o formulário do plugin mostra listas, nunca ids |
| `params_schema` | formulário da atividade | gerado pelo Studio a partir do plugin |
| `suggested_effects` | Efeito sugerido | frase pronta; o autor só escolhe a variável |
| `plugin_locales` | textos do plugin por idioma | nome, rótulos e dicas traduzidos |
| `.vnplugin` | pacote de plugin | arquivo instalável |
| `.vnkey` | chave de saves exportada | cifrada com senha |
| `save_key_id` | impressão digital da chave de saves | sem a chave, o build para com B017 |
| Preview | Preview | jogo rodando dentro do Studio, a partir da cena ou do passo escolhido |
| Problemas | Problemas | erros e avisos do validador, com "Ir até lá" |
| `trust: local` | plugin de terceiros (confirmar para executar) | ver [política de revisão](politica-de-revisao-de-plugins.md) |

Códigos de erro e aviso (R001, W007, B017…) estão no [Modelo de dados §11](../specs/01-narrative-data-model.md) e no [Build System](../specs/05-build-system-specification.md); o Studio mostra a mensagem em palavras e deixa o código em "Detalhes".
