class_name VNTestHarness
extends RefCounted
## Harness de testes de plugin (Plugin SDK §12.1): uma NarrativeAPI falsa em
## memória, com bundle mínimo, e um relógio virtual.
##
## [b]Relógio virtual.[/b] Os testes rodam num [SceneTree] headless com o Godot
## iniciado com [code]--fixed-fps 60[/code] ([code]vnplugin test[/code] e o
## [VNPluginTestRunner] já fazem isso): cada quadro vale exatamente 1/60 s e o
## motor não espera o tempo real, então uma pescaria de 60 s roda em menos de um
## segundo, e [code]_process[/code], [code]Timer[/code],
## [code]get_tree().create_timer()[/code] e [code]Tween[/code] andam juntos. O
## harness só espera quadros ([code]await process_frame[/code]) e entrega o
## [VNScriptedInput] no quadro certo. Sem a opção, os quadros seguem o tempo real
## (o teste ainda funciona, mas mais devagar e sem garantia de reprodução; um aviso
## vai para [method logs]).
##
## Cada harness cria o plugin do zero, com um [VNPluginContext] próprio, e o libera
## quando o harness sai de escopo. [code]seed[/code] fixo dá os mesmos sorteios em
## [code]ctx.rng[/code] e em [code]handle.rng[/code] (fluxos independentes).
##
## [codeblock]
## var h := VNTestHarness.new("res://vn_plugins/fishing/plugin.json", {"seed": 42})
## var r := await h.run_activity(&"fishing_game", {"difficulty": "easy"},
##         VNScriptedInput.new().repeat(&"vn_confirm", 0.1))
## [/codeblock]

const FIXED_DELTA := 1.0 / 60.0
## Ações [code]vn_*[/code] do RT §10.1; o harness as registra no [InputMap] se faltarem.
const VN_ACTIONS: Array[StringName] = [
	&"vn_confirm", &"vn_cancel", &"vn_up", &"vn_down", &"vn_left", &"vn_right", &"vn_advance",
	&"vn_skip", &"vn_auto", &"vn_hide", &"vn_backlog", &"vn_menu", &"vn_quick_save", &"vn_quick_load",
]

var _session: VNPluginSession
var _tree: SceneTree
var _warned_real_time := false


## [param manifest_path]: [code]res://vn_plugins/<namespace>/plugin.json[/code].
## [param opts]:
## [br]- [code]variables[/code]: variáveis do projeto, [code]{ "global.player_money": 0 }[/code];
## [br]- [code]config[/code]: valores da config do plugin (por cima dos defaults do schema);
## [br]- [code]grants[/code]: capacidades concedidas (padrão: tudo que o manifesto pede);
## [br]- [code]seed[/code]: semente dos fluxos de RNG (sem ela, aleatório);
## [br]- [code]locale[/code]: idioma do jogo (padrão: [code]default_locale[/code] do manifesto);
## [br]- [code]profile[/code]: perfil inicial, [code]{ data, records: { quadro: [...] } }[/code];
## [br]- [code]content_filter[/code]: modo stream ligado (padrão [code]false[/code]; muda [code]ctx.content_filter[/code], §5.6);
## [br]- [code]readable[/code], [code]writable[/code]: ids (ou padrões [code]global.*[/code]) acessíveis além das variáveis do plugin;
## [br]- [code]scene_grants[/code], [code]characters[/code], [code]assets[/code], [code]hidden_assets[/code], [code]texts[/code], [code]resolution[/code]: o resto do bundle mínimo.
func _init(manifest_path: String, opts: Dictionary = {}) -> void:
	var loop := Engine.get_main_loop()
	_tree = loop as SceneTree
	for action in VN_ACTIONS:
		if not InputMap.has_action(action):
			InputMap.add_action(action)
	_session = VNPluginSession.new(manifest_path, opts)


## Roda a atividade até o plugin chamar [code]complete[/code] ou [code]fail[/code]
## ou o relógio virtual passar de [param max_seconds] (resultado [code]failed[/code]).
## [param mode]: [code]&"story"[/code] ou [code]&"free_play"[/code] (§6.1).
func run_activity(id: StringName, params: Dictionary, input: VNScriptedInput = null,
		max_seconds: float = 600.0, mode: StringName = &"story") -> VNActivityResult:
	return await _run(id, params, input, max_seconds, mode, -1.0)


## Roda a atividade e pula depois de [param seconds] (SDK §6): o resultado traz o
## [code]default_outcome[/code], sem payload, e o plugin não conclui a atividade.
func skip_activity_after(id: StringName, params: Dictionary, seconds: float) -> VNActivityResult:
	return await _run(id, params, null, maxf(600.0, seconds + 1.0), &"story", seconds)


## Por que o plugin não carregou (vazio se carregou). [method run_activity] devolve
## uma falha com esse motivo.
func load_error() -> String:
	return _session.load_error


func get_value(id: String) -> Variant:
	return _session.bridge.value_of(VNRuntimeSDK.qualify(id, _session.bridge.plugin_namespace))


## Grava direto, sem as regras do plugin (para montar o estado inicial do teste).
func set_value(id: String, value: Variant) -> void:
	_session.bridge.set_value_directly(VNRuntimeSDK.qualify(id, _session.bridge.plugin_namespace), value)


## O plugin emitiu [param name]? Aceita o padrão com [code]*[/code] no fim.
func emitted(name: String) -> bool:
	for e in _session.bridge.events:
		if e.source == String(_session.bridge.plugin_id) and VNRuntimeSDK.event_matches(name, e.name):
			return true
	return false


## Eventos emitidos pelo plugin, em ordem: [code]{ name, payload, at }[/code]
## ([code]at[/code] em segundos de relógio virtual desde a criação do harness).
func events() -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for e in _session.bridge.events:
		if e.source == String(_session.bridge.plugin_id):
			out.append({"name": e.name, "payload": e.payload, "at": e.at})
	return out


## Entrega um evento do jogo ao plugin ([code]sys.scene_ended[/code], [code]story.*[/code]).
func send_event(name: String, payload: Dictionary = {}, source: String = "sys") -> void:
	_session.bridge.deliver_event(name, payload, source)


## Liga ou desliga o modo stream e entrega [code]sys.content_filter_changed[/code] (RT §5.5).
func set_content_filter(enabled: bool) -> void:
	_session.bridge.set_stream_mode(enabled)


## Troca o idioma do jogo (dispara [code]ctx.i18n.locale_changed[/code]).
func set_locale(locale: String) -> void:
	_session.bridge.set_locale(locale)


## Chama [code]_vn_save[/code]; [code]null[/code] sem [code]save.data[/code].
func save_plugin() -> Variant:
	return _session.save_plugin()


## Carrega como o runtime (RT §8.3), migrando se preciso ([param from_version] ≥ 0;
## [code]-1[/code] = versão atual). [code]null[/code]: save sem dados do plugin.
func load_plugin(data: Variant, from_version: int = -1) -> void:
	_session.load_plugin(data, from_version)


## Linhas do log do plugin: [code]{ level, message, at }[/code].
func logs() -> Array[Dictionary]:
	return _session.bridge.logs.duplicate()


## Chamadas recusadas por falta de permissão: [code]{ capability, call }[/code].
func denied() -> Array[Dictionary]:
	return _session.bridge.denied.duplicate()


## Sons que o plugin tocou: [code]{ asset, channel, volume }[/code].
func sounds() -> Array[Dictionary]:
	return _session.bridge.played.duplicate()


## Ids das cenas que o plugin pediu ([code]scenes.request[/code]).
func scene_requests() -> Array[String]:
	return _session.bridge.scene_requests.duplicate()


## Dados de perfil gravados pelo plugin ([code]null[/code] se nunca gravou).
func profile_data() -> Variant:
	return _session.bridge.profile_data_value


## Quadro de recordes, como em [method VNProfileAPI.get_records].
func records(board: StringName) -> Array[Dictionary]:
	return _session.bridge.profile_get_records(board)


## O contexto entregue ao plugin, para testar [code]i18n[/code], [code]theme[/code] etc.
func plugin_context() -> VNPluginContext:
	return _session.ctx


## A sessão por baixo (ponte, nó do plugin), para quem precisa ir além da API acima.
func session() -> VNPluginSession:
	return _session


## Encerra o plugin e libera o que ele criou agora (opcional: ao sair de escopo, o
## harness faz isso no quadro seguinte).
func shutdown() -> void:
	_session.shutdown()


# --- Relógio virtual ---------------------------------------------------------------------------

func _run(id: StringName, params: Dictionary, input: VNScriptedInput, max_seconds: float,
		mode: StringName, skip_at: float) -> VNActivityResult:
	var bridge := _session.bridge
	if not _session.start_activity(id, params, mode):
		return _session.last_result
	if input != null:
		input.reset()
	var elapsed := 0.0
	var pressed: Dictionary = {}
	while _session.last_result == null:
		if input != null:
			for ev in input.pop_due(elapsed):
				_deliver(ev, pressed)
		if skip_at >= 0.0 and elapsed >= skip_at - 1e-6:
			if _session.skip():
				break
			skip_at = -1.0   # não skippable: a atividade segue até o fim
		if elapsed >= max_seconds:
			_session.time_out(max_seconds)
			break
		var dt := _frame_delta()
		elapsed += dt
		bridge.now += dt
		await _tree.process_frame
	for action in pressed:
		Input.action_release(action)
	await _tree.process_frame   # deixa o plugin fechar o que abriu (queue_free, call_deferred)
	bridge.now += _frame_delta()
	return _session.last_result


## Delta do quadro que vai ser processado. Com --fixed-fps é sempre 1/60.
func _frame_delta() -> float:
	var dt := _tree.root.get_process_delta_time()
	if absf(dt - FIXED_DELTA) > 1e-6 and not _warned_real_time:
		_warned_real_time = true
		_session.bridge.write_log(&"warn", "relógio real: rode o Godot com --fixed-fps 60 (vnplugin test) para o tempo virtual e a reprodução")
	return dt if dt > 0.0 else FIXED_DELTA


func _deliver(ev: InputEvent, pressed: Dictionary) -> void:
	if ev is InputEventAction:
		if ev.pressed:
			pressed[ev.action] = true
		else:
			pressed.erase(ev.action)
	Input.parse_input_event(ev)
	Input.flush_buffered_events()
