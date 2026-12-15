# Política de segurança

## Como reportar uma vulnerabilidade

**Não abra uma issue pública** com detalhes de uma falha explorável.

> **Canal ainda não configurado (pendente do mantenedor).** O relato privado do GitHub (Security → Report a vulnerability) está **desligado** neste repositório e não há e-mail de segurança publicado. Enquanto isso não for resolvido, abra uma issue pública **sem detalhes técnicos** (por exemplo, "encontrei um problema de segurança no componente X, como falo com vocês em privado?") e o mantenedor combina um canal privado. O mantenedor precisa ligar o relato privado nas configurações do repositório (Settings → Code security → Private vulnerability reporting) ou acrescentar aqui um e-mail de contato.

Quando houver canal, o relato deve incluir: o que acontece, em qual versão (Studio, CLI, runtime ou plugin), como reproduzir e o efeito que você vê (por exemplo, execução de código, leitura ou escrita fora da pasta do projeto, vazamento de chave de saves).

## O que está no escopo

| Componente | Exemplos de problema que queremos saber |
|---|---|
| Studio (app de desktop) | escrita fora da pasta do projeto; execução de código por projeto ou plugin malicioso; vazamento do token do GitHub ou da chave de saves |
| CLI `vnstudio` / `vnplugin` | extração de pacote `.vnplugin` fora do destino; leitura de arquivos fora do projeto; segredo impresso em log |
| Runtime e jogo exportado | save adulterado que executa código; abuso das permissões de um plugin |
| Plugins oficiais (`vnstudio.*`) e catálogo | plugin que pede permissão fora do propósito; hash que não confere |

Fora do escopo: ataques que exigem acesso físico ao computador já desbloqueado, ou que dependem de o autor instalar de propósito um plugin de terceiros e confirmar a execução (plugins `local` rodam sem isolamento; ver [política de revisão de plugins](docs/guias/politica-de-revisao-de-plugins.md)).

## Versões que recebem correção

Só a última versão publicada de cada componente (Studio, CLI, runtime). Correção de segurança sai como versão de correção (PATCH) e entra no [CHANGELOG](CHANGELOG.md) com o aviso "Segurança".

## O que você pode esperar

Meta de resposta: confirmar o recebimento em até 7 dias e dar um parecer (aceito, recusado, precisa de mais dados) em até 30 dias. Estas metas são de um projeto mantido por poucas pessoas, não um contrato. Quem relata é citado no CHANGELOG, se quiser.

## Segredos

O Studio e a CLI nunca devem gravar token do GitHub ou chave de saves no repositório do jogo nem em log (`VNSTUDIO_SAVE_KEY` vem de segredo da CI; ver [guia de CI do autor](docs/guias/ci-do-autor.md)). Se você achar um segredo exposto, relate como vulnerabilidade.
