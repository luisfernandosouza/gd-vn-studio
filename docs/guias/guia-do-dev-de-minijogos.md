# Guia do dev de minijogos

Para quem programa um minijogo (plugin) para o Visual Novel Studio. A referência normativa é o [Plugin SDK](../specs/03-plugin-sdk-specification.md); o plugin oficial [`plugins/fishing/`](../../plugins/fishing/) é o exemplo completo e testado, e este guia segue o caminho dele.

## 1. Pré-requisitos

- Node (para a CLI `vnplugin` e, se o plugin tiver editor, para compilá-lo).
- O Godot na versão exata do runtime (4.7.2): `vnplugin godot install` baixa e confere o hash.

## 2. Criar o projeto de desenvolvimento

```bash
vnplugin create meu-minijogo --id minha.empresa.meu_minijogo --namespace meujogo
cd meu-minijogo
vnplugin doctor          # versões do CLI, Node, Godot e Runtime SDK
vnplugin godot open      # abre o projeto; F5 roda o sandbox
```

O projeto tem `project.godot`, `sandbox/` (uma cena para jogar o minijogo sozinho), o addon `vn_runtime_sdk/` e `vn_plugins/<namespace>/` com `plugin.json`, README, LICENSE, CHANGELOG, uma atividade de exemplo e um teste (Plugin SDK §2.4). Só o conteúdo de `vn_plugins/<namespace>/` entra no pacote.

## 3. O manifesto `plugin.json`

Descreve tudo o que o Studio e o runtime precisam saber, sem rodar o seu código:

- **Identidade**: `id`, `namespace`, `name`, `version` (SemVer), `default_locale`, `license`.
- **`compatibility`**: faixas do runtime, do Studio e do Godot.
- **`entrypoints`**: `runtime` (script GDScript que estende `VNRuntimePlugin`) e, opcional, `editor` (JavaScript compilado).
- **`capabilities`**: tudo o que o plugin pede, por exemplo `ui.overlay`, `input.capture`, `audio.play`, `save.data`, `events.emit`. O autor da VN vê e aprova cada uma; peça só o que usa. O plugin de pesca, por regra, não lê nem escreve variáveis do projeto.
- **`activities`**: cada minijogo: `params_schema` (o que o autor configura), `outcomes` (por exemplo `won` e `lost`), `result_schema`, `skippable`, `default_outcome` e `suggested_effects`, as sugestões prontas de "o que muda na história".
- **`variables`, `events`, `save`, `records`, `config_schema`**: variáveis próprias (mostradas como "do plugin X"), eventos que ele emite, estado no save, recordes e configuração.
- **`plugin_locales`**: os textos do plugin; os textos-fonte dos plugins oficiais são em inglês, com tradução em cada idioma.

## 4. O código de runtime

```gdscript
extends VNRuntimePlugin

var _ctx: VNPluginContext

func _vn_init(ctx: VNPluginContext) -> void:
	_ctx = ctx

func _vn_start_activity(activity_id: StringName, params: Dictionary, handle: VNActivityHandle) -> void:
	var game := _ctx.ui.push_overlay(MinhaCena) as MeuJogo
	game.setup(params, handle.rng, _ctx.i18n, _ctx.theme)
	var r: Dictionary = await game.finished
	if not handle.is_active():
		return   # o jogador pulou: o runtime já usou o default_outcome
	handle.complete(&"won" if r.won else &"lost", r)
```

Regras que o exemplo segue:

- **A cena decide o que o resultado vale.** O minijogo devolve o resultado (`handle.complete`), e os efeitos na história vêm de `on_result.effects`, configurados pelo autor.
- **Aleatoriedade só por `handle.rng`**, para o jogo ser reprodutível.
- **Estado do plugin vai para `save.data`**, não para variáveis do projeto.
- **Atividades `skippable`** têm de tratar `handle.is_active()` depois de cada `await`.
- Textos pela tradução do plugin (`_ctx.i18n`) e cores pelo tema (`_ctx.theme`).

Veja o exemplo inteiro em [`fishing_plugin.gd`](../../plugins/fishing/vn_plugins/fishing/runtime/src/fishing_plugin.gd) e na cena [`fishing_game.gd`](../../plugins/fishing/vn_plugins/fishing/runtime/scenes/fishing_game.gd).

## 5. Extensão do editor (opcional)

Se `entrypoints.editor` existir, o Studio carrega o JavaScript num iframe isolado e fala com ele pelo Editor SDK (`@vnstudio/editor-sdk`). As capacidades do editor (`commands`, `notifications`, `preview`) também são aprovadas pelo autor. O código fica em `editor/src/` e `editor/dist/` é gerado: compile para um único módulo ESM em `editor/dist/index.js` antes de `vnplugin package`, que recusa o pacote sem esse arquivo.

## 6. Testar

```bash
vnplugin validate        # manifesto, entrypoints, permissões e faixa de Godot
vnplugin test            # Godot headless, relógio virtual, seed fixo
```

Os testes ficam em `tests/runtime/` e usam o `VNTestHarness`: `run_activity` joga a atividade com entrada simulada (`VNScriptedInput`) e devolve `outcome` e `payload`; `get_value`, `emitted` e `records` conferem variáveis, eventos e recordes; `skip_activity_after` testa o pulo. Veja [`test_fishing.gd`](../../plugins/fishing/vn_plugins/fishing/tests/runtime/test_fishing.gd).

## 7. Experimentar numa visual novel de verdade

```bash
vnplugin link ../minha-vn      # modo desenvolvedor do Studio: usa a sua pasta, sem pacote
```

O plugin aparece no Plugin Manager do Studio como "local". Para um plugin que só vive dentro de um jogo, `vnplugin create --embedded <projeto>` cria em `plugins/<nome>/` do projeto.

## 8. Empacotar e publicar

```bash
vnplugin package        # grava <id>-<versão>.vnplugin reprodutível e mostra o integrity
vnplugin publish        # cria a Release no GitHub com o pacote
```

O `.vnplugin` é reprodutível: o mesmo código dá os mesmos bytes e o mesmo `integrity` (hash SHA-256), que o lock de cada jogo grava e o Build System confere. Na v1, plugins de terceiros se instalam por `github:dono/repositório` (a Release do seu repositório) ou por arquivo; o índice oficial (`catalog:official`) tem só os plugins `vnstudio.*`. Quem usa instala com `vnplugin install github:dono/repo --id seu.id` ou pelo Plugin Manager. Para retirar uma versão: `vnplugin revoke`.

Mude a versão no `plugin.json` e no `CHANGELOG.md` a cada publicação: o save do jogador guarda a versão de cada plugin e as migrações dependem dela.
