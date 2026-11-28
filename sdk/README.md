# SDKs de plugins

Os dois SDKs para quem escreve minijogos ([Plugin SDK](../docs/specs/03-plugin-sdk-specification.md), [spec 09 §1](../docs/specs/09-repositories-and-code-layout.md)).

| Pasta | Conteúdo | Tag | Publicado em |
|---|---|---|---|
| `runtime/addons/vn_runtime_sdk/` | Runtime SDK (GDScript), copiado para os projetos de plugin por `vnplugin doctor --fix` | `sdk-runtime-v<versão>` | Release (zip do addon) |
| `editor/` | Editor SDK (`@vnstudio/editor-sdk`) | `sdk-editor-v<versão>` | npm |
| `plugin-schema/` | Tipos TypeScript gerados de `docs/specs/schemas/` (`@vnstudio/plugin-schema`, Plugin SDK §10) | `sdk-editor-v<versão>` | npm, com o Editor SDK |

O addon chega com as tarefas M3-02, M3-03 e M3-07 do backlog (a M3-03 completa os serviços; a ponte ganhou os métodos de idioma, tema, modo stream, personagens, assets, áudio, overlays e RNG; a M3-07 traz as ferramentas de teste e o sandbox). `editor/` e `plugin-schema/` são pacotes do workspace npm da raiz (M0-06): o Editor SDK ainda é um esqueleto, completado na tarefa M7-04.

## Runtime SDK (`runtime/addons/vn_runtime_sdk/`)

O addon não depende de nenhuma classe do runtime, porque é copiado sozinho para os projetos de plugin. As fachadas que o plugin vê falam só com uma `VNPluginBridge` (uma por plugin), que o Plugin Host do runtime implementa sobre os módulos do M0-07 (M3-01) e que o `VNTestHarness` imita (M3-07).

| Classe | Spec | Estado |
|---|---|---|
| `VNRuntimePlugin` (`Node`) | SDK §5.1 | ciclo de vida completo (métodos virtuais) |
| `VNPluginContext` | SDK §5.2 | todos os campos; `VNPluginContext.create(bridge, id, namespace, config)` |
| `VNNarrativeAPI`, `VNVariableAPI`, `VNTransaction` | SDK §5.3 | M3-02 |
| `VNEventAPI` | SDK §5.4 | M3-02 |
| `VNSceneAPI` | SDK §5.5 | M3-02 |
| `VNActivityHandle` | SDK §6 | `complete`/`fail` uma vez, `close()` do host; o resto em M3-04 |
| `VNResult`, `VNRuntimeSDK` (capacidades, códigos de erro, `~chave`) | RT §6.3, SDK §4.2 | M3-02 |
| `VNLogger` | SDK §5.2 | M3-02 |
| `VNRandom` | SDK §5.6; RT §12.2 | M3-03: o fluxo vem da ponte (`create_rng`); com `reproducible_rng` o host passa o PCG32 do runtime (M1-08), o SDK não duplica o gerador |
| `VNCharacterAPI`, `VNAssetAPI`, `VNAudioAPI`, `VNSound`, `VNUIAPI`, `VNI18nAPI`, `VNThemeInfo`, `ctx.content_filter` | SDK §5.6–§5.7; RT §5.5 | M3-03 |
| `VNProfileAPI` | SDK §9.1 | fachada sobre a ponte (`profile_*`), com a capacidade e os limites de tamanho; o Plugin Host grava no perfil em M3-06 |
| `VNTestHarness`, `VNScriptedInput`, `VNPluginTest`, `VNPluginTestRunner` | SDK §12.1 | M3-07 (`addons/vn_runtime_sdk/testing/`) |
| `VNSandbox` | SDK §2.4, §12.3 | M3-07 |
| `VNPluginSession`, `VNTestBridge`, `VNPluginHostNode`, `VNActivityResult` | SDK §12.1 | M3-07: o miolo que o harness e o sandbox compartilham |

Regras das fachadas: toda chamada confere a thread principal (`WRONG_THREAD`, RT §6.1) e a capacidade (Plugin SDK §4.2). Sem capacidade, o serviço não faz nada: `PERMISSION_DENIED` nos métodos com `VNResult`, `fallback`/`false`/`0`/vazio nos outros, e a ponte recebe `permission_denied(capability, call)`. Variáveis do próprio namespace não precisam de capacidade. A permissão de **escrita** é conferida pelo State Manager na verificação 6 do RT §6.2, para que `VARIABLE_NOT_FOUND` e `READ_ONLY` venham antes; a fachada só avisa a ponte quando o resultado é `PERMISSION_DENIED`.

Dois nomes diferem do texto original da spec, que foi corrigida junto: `ctx.plugin_namespace` (`namespace` é palavra reservada do GDScript) e `VNTransaction.set_value` (`Object.set` é nativo e não pode ser sobrescrito).

`VNResult` existe também em `runtime/vn_runtime/core/vn_result.gd` (M0-07), com os mesmos campos. Quando o addon entrar no projeto do runtime (integração), a cópia de `core/` sai.

### Testes do addon

`sdk/runtime/` é um projeto Godot só de teste (a release empacota apenas o addon). Os testes do harness precisam do relógio virtual, então o Godot roda com `--fixed-fps 60`:

```bash
godot --headless --path sdk/runtime --import
godot --headless --fixed-fps 60 --path sdk/runtime --script res://tests/run_tests.gd
```

### Testar um plugin (`VNTestHarness`, M3-07)

Os testes de um plugin ficam em `tests/runtime/test_*.gd`, estendem `VNPluginTest` e usam o `VNTestHarness` (uma NarrativeAPI em memória) com um `VNScriptedInput` (exemplo completo: [`docs/specs/examples/fishing-plugin/tests/runtime/test_fishing.gd`](../docs/specs/examples/fishing-plugin/tests/runtime/test_fishing.gd)):

```bash
# num projeto de plugin (vnplugin test faz isto)
godot --headless --fixed-fps 60 --path <projeto> \
  --script res://addons/vn_runtime_sdk/testing/vn_plugin_test_runner.gd -- [pasta…] [--filter=texto]
```

- **Relógio virtual.** `--fixed-fps 60` dá a cada quadro exatamente 1/60 s e dispensa a espera do tempo real: uma pescaria de 60 s roda em poucos milissegundos, com `_process`, `Timer`, `create_timer` e `Tween` no mesmo tempo. O executor se reinicia com a opção se ela faltar.
- **Input roteirizado.** `VNScriptedInput` entrega os eventos pelo `Input` do motor no quadro certo, antes do `_process`.
- **Ponte em memória.** `VNTestBridge` valida escritas na ordem do RT §6.2, aplica o modo livre (SDK §6.1), guarda perfil e recordes (§9.1) e registra eventos, logs, recusas, sons e pedidos de cena. Não é o Plugin Host: a conformidade com o runtime é dos vetores e da M3-04/M3-06.
- **Sandbox.** `VNSandbox` (`sandbox/sandbox.tscn` do projeto de plugin) roda o mesmo plugin com renderização, input e relógio reais, e mostra o formulário dos `params`, as variáveis, os eventos, os logs e os botões Iniciar, Pular e Reiniciar.
- **Limites.** `Tween` e `Timer` seguem o tempo do motor, então só ficam virtuais com `--fixed-fps`; threads do plugin não são simuladas.

A workflow [`sdk-runtime.yml`](../.github/workflows/sdk-runtime.yml) roda esses testes e confere que os plugins de exemplo das specs (`fishing-plugin` e o `probe` das fixtures) carregam com o addon.
