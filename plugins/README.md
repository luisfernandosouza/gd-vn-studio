# Plugins oficiais

Minijogos oficiais (`vnstudio.*`), um projeto de desenvolvimento Godot por pasta, no mesmo formato do repositório de um plugin avulso ([spec 09 §1 e §2](../docs/specs/09-repositories-and-code-layout.md), [Plugin SDK §2.4](../docs/specs/03-plugin-sdk-specification.md)).

```text
plugins/fishing/
├── project.godot               # Git
├── sandbox/                    # Git: cena de teste (sandbox.tscn)
├── .vnplugin/                  # Git: versão do Godot; local.json fica fora
├── addons/vn_runtime_sdk/      # fora do Git: `vnplugin doctor --fix` restaura
├── .godot/                     # fora do Git
└── vn_plugins/fishing/         # o plugin: só esta pasta vira o .vnplugin
```

- Os assets de cada plugin oficial são originais e têm a licença declarada no próprio plugin. Mídia só pode ficar em `plugins/*/vn_plugins/*/runtime/` e `plugins/*/sandbox/` (spec 09 §1.1; conferido por `repo-hygiene.yml`).
- Tag `plugin-<namespace>-v<versão>` (ex.: `plugin-fishing-v1.0.0`), com o `.vnplugin` na Release.
- `plugins/fishing/` é a fonte do plugin de referência. O exemplo das specs em `docs/specs/examples/fishing-plugin/` é uma cópia gerada de `plugins/fishing/vn_plugins/fishing/` (sem mídia) por `python3 docs/specs/tools/sync_fishing_example.py`; a CI (`plugin-fishing.yml`) falha se a cópia divergir. Edite sempre o plugin, nunca o exemplo.
- Para rodar o projeto: copie `sdk/runtime/addons/vn_runtime_sdk/` para `plugins/fishing/addons/` (ou `vnplugin doctor --fix`), abra `plugins/fishing/` no Godot 4.7.2 e use F5 (sandbox), ou rode os testes: `godot --headless --fixed-fps 60 --path plugins/fishing --script res://addons/vn_runtime_sdk/testing/vn_plugin_test_runner.gd`.
