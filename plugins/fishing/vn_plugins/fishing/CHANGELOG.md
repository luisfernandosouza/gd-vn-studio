# Changelog

## 1.0.1

- O pacote traz a extensão do editor compilada (`editor/dist/index.js`); na 1.0.0 ela não rodava no Studio.
- Placar (peixes e tempo) maior e com contorno escuro, legível sobre o mar claro.
- "Testar a pescaria aqui" (`play_fishing_here`) reconhece o passo de minijogo selecionado.

## 1.0.0

- Textos-fonte em inglês (`default_locale: en`), com tradução pt-BR em `plugin_locales`.
- Atividade `fishing_game` com dificuldade, duração e meta de peixes.
- Resultado `won`/`lost` com `fish_count` e `score`; a cena decide o que ele vale na história.
- Variáveis próprias `plugin.fishing.total_caught` e `plugin.fishing.best_score` (perfil).
- Eventos `fishing.completed` e `fishing.rare_fish_caught`.
- Save com nível da vara (`save.data_version` 1).
- Traduções em nove idiomas: en, pt-BR, de, es, fr, it, ja, zh-Hans e zh-Hant.
- Plugin oficial em `plugins/fishing/`, com projeto de desenvolvimento, sandbox e testes (`VNTestHarness`).
