# Política de revisão de plugins

Resumo para quem publica ou instala plugins. As regras completas estão no [Plugin SDK](../specs/03-plugin-sdk-specification.md) (§4.3 confiança, §13 publicação); em caso de dúvida, a especificação vale.

## O que o v1 faz

| Origem do plugin | Nível de confiança | O que acontece ao instalar |
|---|---|---|
| Plugins oficiais (`vnstudio.*`), do índice do monorepo | `official` | instala e executa |
| Plugin de terceiros (`github:dono/repo` ou arquivo `path:`) | `local` | instala, **mas não executa** até o autor do jogo confirmar, por projeto e por máquina |

O nível `reviewed` e o catálogo com revisão pública são do **v2**. No v1 nenhum plugin de terceiros recebe selo de "revisado".

**Plugins de runtime não são isolados**: rodam no processo do Godot. A verificação de permissões protege contra erro, não contra código malicioso. Por isso a decisão de confiar é do autor do jogo, com a confirmação explícita.

## O que o autor do jogo deve fazer antes de confirmar um plugin `local`

1. Ler a descrição, o autor e as **permissões** pedidas; elas precisam fazer sentido para o que o plugin promete (um minijogo não precisa de rede).
2. Olhar o código-fonte (`runtime/` e `editor/src/`). O pacote leva o código-fonte junto justamente para isso.
3. Conferir que a versão e o hash batem com o que o autor do plugin publicou.
4. Em dúvida, não confirmar: o plugin continua instalado, mas desligado.

## O que é revisado quando o catálogo do v2 existir (§13.4)

- `vnplugin validate` e testes verdes;
- leitura do código-fonte do runtime e do editor;
- permissões proporcionais ao propósito;
- resultado, escritas e eventos que **não** dependem de `ctx.content_filter` (§5.6);
- `editor/dist/` reproduz `editor/src/` numa compilação da CI do catálogo.

## Revogação

Se um plugin se mostrar malicioso ou inseguro, ele é retirado do índice e o Studio avisa quem o usa (hash e revogação, §13). Quem encontrar um problema deve relatar pelo canal da [política de segurança](../../SECURITY.md).

## Para quem publica

`vnplugin publish` no v1 gera a GitHub Release; quem instala usa `github:`. Declare só as permissões de que precisa, descreva cada uma, preencha `title`/`description` dos parâmetros e `outcome_labels` (sem isso, o Studio mostra nomes técnicos e o validador avisa W007).
