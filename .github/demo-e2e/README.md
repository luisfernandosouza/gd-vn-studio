# Demo de ponta a ponta na CI (M8-05)

`DEMO_REF` fixa o commit do `gd-vn-studio-demo` que a workflow `demo-e2e.yml` clona e exporta. Para subir a versão da
demo, troque o hash neste arquivo num pull request (a workflow roda nele).

Dois modos:

- **Ensaio** (pull request, `main`, `workflow_dispatch` padrão): a Release do fishing ainda não existe. A CI gera o
  `.vnplugin` reprodutível, calcula o `integrity`, troca o provisório do `plugin-lock.json` da cópia da demo
  (`release_tools.py lock`) e põe o pacote no cache da CLI. O `vnstudio build` roda `--offline` e confere o hash do cache.
- **Publicado** (`workflow_dispatch` com `published=true`, depois da Release do `plugin-fishing-v1.0.0`): sem cache e sem
  token. A CI baixa o índice (`raw.githubusercontent.com`) e o `.vnplugin` da Release anonimamente, confere o lock da
  demo contra o índice (`release_tools.py verify-lock`) e o `vnstudio build` instala o fishing por `catalog:official`.
  Falha se o lock da demo ainda tiver o `integrity` provisório: aí falta o pull request que grava o hash real no
  `plugin-lock.json` do `gd-vn-studio-demo` (e na cópia em `docs/specs/examples/`).

Nenhum dos modos cria tag ou Release.
