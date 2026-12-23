extends SceneTree
## Atividades de plugin de ponta a ponta (tarefa M3-04; Plugin SDK §4.2, §6; RT §5.3; DM §6.1; D26).
##
## Narrative Engine, State Manager, Variable Manager, Condition Evaluator, Event Bus e Plugin Host
## reais, com o Runtime SDK de verdade e um plugin real (gravado em user://) que termina a
## atividade pelo [code]VNActivityHandle[/code]. Só o Scheduler, o Stage, o Save Manager e os
## demais ficam como dublês. Os dois casos [code]flow.json[/code] de atividade rodam daqui, com o
## plugin no lugar da entrada simulada ([code]inputs[/code] → [code]activity[/code]).
##
## O addon ainda não faz parte do projeto do runtime: copie antes do import, como em
## [code]test_plugin_host_sdk.gd[/code]:
##
##   mkdir -p runtime/addons && cp -r sdk/runtime/addons/vn_runtime_sdk runtime/addons/
##   rm runtime/addons/vn_runtime_sdk/vn_result.gd*
##   godot --headless --path runtime --import
##   godot --headless --path runtime --script res://tests/plugin_host/test_activity_flow.gd

const ROOT := "user://activity_flow_test/vn_plugins/"
const FLOW := "../docs/specs/conformance/flow.json"

## Plugin de teste: guarda o handle e registra o que o runtime faz com ele.
const FISHING_SRC := """extends VNRuntimePlugin
var handle: VNActivityHandle
var starts := []
var cancels := []
var ctx: VNPluginContext
var heard := []
var overlays := []
var on_cancel_push := false
func _vn_init(c: VNPluginContext) -> void:
	ctx = c
func keep_hud() -> void:
	overlays.append(ctx.ui.push_overlay(_scene()))
	ctx.narrative.events.on("test.*", func(n, _p, _s): heard.append("fora:" + n))
func _scene() -> PackedScene:
	var s := PackedScene.new()
	var node := Control.new()
	s.pack(node)
	node.free()
	return s
func _vn_start_activity(activity_id: StringName, params: Dictionary, h: VNActivityHandle) -> void:
	if ctx.ui.has_method("push_overlay") and overlays.size() > 0:
		overlays.append(ctx.ui.push_overlay(_scene()))
		ctx.narrative.events.on("test.*", func(n, _p, _s): heard.append("atividade:" + n))
	handle = h
	starts.append([activity_id, params.duplicate(), h.mode])
func _vn_cancel_activity(h: VNActivityHandle) -> void:
	cancels.append(h.is_active())
	if on_cancel_push:
		ctx.ui.push_overlay(_scene())
		ctx.narrative.events.on("test.*", func(n, _p, _s): heard.append("cancel:" + n))
"""

var _passed := 0
var _failed := 0
var _case_modules: VNCaseModules


func _initialize() -> void:
	await process_frame
	if not _has_class(&"VNPluginBridge"):
		print("FALHOU  addon vn_runtime_sdk ausente em runtime/addons/ (veja o cabeçalho deste teste)")
		quit(1)
		return
	_case_modules = VNCaseModules.discover()
	for t in [
		"flow_resultado_e_outcome", "flow_pulado_sem_efeitos", "payload_incompleto_usa_default",
		"min_fps_e_input_capture", "sem_input_capture", "pausa_congela_plugin_e_timeout",
		"timeout_falha_para_on_error", "pular_pela_pausa_chama_cancel_depois_do_handle",
		"voltar_ao_titulo_cancela", "modo_livre_sem_timeout", "params_recebem_os_defaults",
		"sessao_libera_o_que_a_atividade_criou", "sessao_libera_tudo_ao_sair", "sessao_para_os_sons_ao_pular",
		"sessao_recargas_nao_acumulam", "sessao_recusa_depois_de_faulted",
		"sem_capture_o_overlay_nao_recebe_entrada", "rng_da_atividade_segue_a_semente", "rng_do_jogo_novo_e_do_save", "subscribes_limita",
	]:
		await _run(t)
	print("%d/%d testes de atividades passaram." % [_passed, _passed + _failed])
	quit(1 if _failed > 0 else 0)


func _run(test: String) -> void:
	var ret: Variant = await call("test_" + test)
	var err: String = ret if ret is String else "o teste parou num erro de script"
	if err.is_empty():
		_passed += 1
		print("ok      ", test)
	else:
		_failed += 1
		print("FALHOU  ", test, ": ", err)


func _has_class(cls: StringName) -> bool:
	for c in ProjectSettings.get_global_class_list():
		if c.get("class", &"") == cls:
			return true
	return false


# --- Montagem -----------------------------------------------------------------------------------

func _write_plugin(capabilities: Array, min_fps := 30, with_schema := false) -> void:
	var dir := ROOT + "fishing/"
	DirAccess.make_dir_recursive_absolute(dir + "runtime/src")
	var m := {
		"manifest_version": 1, "id": "test.fishing", "namespace": "fishing", "name": "fishing", "version": "1.0.0",
		"default_locale": "en", "license": "MIT", "sdk": {"runtime": "^1.0.0"},
		"compatibility": {"runtime": "^1.0.0"}, "targets": ["runtime"],
		"entrypoints": {"runtime": "runtime/src/main.gd"},
		"events": {"subscribes": ["sys.*", "test.*"]},
		"activities": [{
			"id": "fishing_game", "outcomes": ["won", "lost"], "skippable": true, "default_outcome": "lost",
			"min_fps": min_fps,
			"result_schema": {"type": "object", "required": ["won"], "properties": {"won": {"type": "boolean"}}},
			"free_play": {"params": {"difficulty": "easy"}},
			"params_schema": {"type": "object", "properties": {"difficulty": {"type": "string"},
				"duration_seconds": {"type": "integer", "default": 60}}} if with_schema else {},
		}],
	}
	var f := FileAccess.open(dir + "plugin.json", FileAccess.WRITE)
	f.store_string(JSON.stringify(m))
	f.close()
	f = FileAccess.open(dir + "runtime/src/main.gd", FileAccess.WRITE)
	f.store_string(FISHING_SRC)
	f.close()


## Partida pela via real: [code]new_game()[/code] semeia, [code]ctx.rng[/code] e [code]handle.rng[/code] seguem a
## semente, e salvar e carregar no meio não muda os sorteios seguintes.
func test_rng_do_jogo_novo_e_do_save() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var games := []
	for reload in [false, true]:
		var m := _game(c.scene.nodes, c.variables, {"reproducible_rng": true}, ["runtime:input.capture"], "00000000000000aa")
		var p := _plugin(m)
		if not m.rng.is_seeded():
			return "o jogo novo não semeou"
		var draws := [p.ctx.rng.randi_range(0, 1000000), p.handle.rng.randi_range(0, 1000000)]
		if reload:
			var state := {"rng": m.engine.snapshot().get("rng")}
			m.rng.new_game("00000000000000cc")    # outro jogo no meio
			var problem := m.rng.restore(state.rng)
			if not problem.is_empty():
				return problem
		draws.append(p.ctx.rng.randi_range(0, 1000000))
		games.append(draws)
	return "" if games[0] == games[1] else "sorteios: %s" % [games]


## Cena com o nó plugin, capítulo ch1, variáveis do caso e o plugin carregado; começa o jogo.
func _game(nodes: Array, variables: Dictionary, settings := {}, capabilities := ["runtime:input.capture"], seed_hex := "") -> VNModules:
	_write_plugin(capabilities)
	var m := VNFakeModules.create()
	for id in [&"engine", &"conditions", &"state", &"variables", &"events"]:
		m.set(id, (_case_modules.implementations[id] as Script).new())
	var host := VNPluginHostImpl.new()
	host.plugins_root = ROOT
	m.plugins = host
	m.bind_all()
	var bundle := VNCaseModules.empty_bundle()
	bundle.project["start_chapter"] = "ch1"
	bundle.project["settings"].merge(settings, true)
	VNCaseModules.ensure_chapter(bundle, {"id": "ch1"})
	VNCaseModules.ensure_scene(bundle, {"id": "s1", "chapter": "ch1", "nodes": nodes})
	# O caso dá o valor com que a cena começa; new_game() volta aos defaults, então eles valem esse valor.
	var vars := variables.duplicate(true)
	for id in vars:
		vars[id]["default"] = vars[id]["value"]
	VNCaseModules.add_variables(bundle, vars, "ch1", "s1")
	VNCaseModules.load_state(m, bundle, vars, "ch1", "s1")
	host.load_plugins({"plugins": {"test.fishing": {
		"id": "test.fishing", "namespace": "fishing", "version": "1.0.0", "path": ROOT + "fishing/",
		"trust": "local", "embedded": true, "capabilities": capabilities,
		"variables": {"read": [], "write": []}, "scenes": [], "config": {},
	}}})
	(m.scheduler as FakeSceneScheduler).decisions = [{"action": VNSceneScheduler.ACTION_START_SCENE, "chosen": "s1"}]
	var seen := []
	m.events.on("sys.*", func(name: String, _payload, _source): seen.append(name), &"test")
	m.set_meta("seen", seen)
	if settings.get("reproducible_rng", false):
		m.rng.configure(true)
		m.rng.next_seed = seed_hex
	m.engine.new_game()
	return m


## Textos das falas mostradas ao jogador, em ordem.
func _lines(m: VNModules) -> Array:
	return (m.stage as FakeStage).calls.filter(func(c): return c.method == &"show_line").map(func(c): return c.args[0].text)


## Eventos sys.* entregues até agora.
func _names(m: VNModules) -> Array:
	m.events.drain()
	return m.get_meta("seen")


func _plugin(m: VNModules) -> Object:
	return (m.plugins as VNPluginHostImpl).plugin_instance(&"fishing")


func _vars() -> Dictionary:
	return {
		"global.money": {"type": "integer", "value": 30, "default": 0, "constraints": {"min": 0, "max": 100, "on_overflow": "reject"}},
		"global.won": {"type": "boolean", "value": false, "default": false},
		"global.score": {"type": "integer", "value": 0, "default": 0},
	}


func _case(id: String) -> Dictionary:
	var path := ProjectSettings.globalize_path("res://").path_join(FLOW)
	var r := VNCaseJson.parse(FileAccess.get_file_as_string(path))
	for c in r.value.cases:
		if c.id == id:
			return c
	return {}


## Roda um caso de [code]flow.json[/code] de atividade com o plugin real: o [code]inputs[/code] manda
## no plugin o que antes era entrada simulada, e o fim do jogo confere as variáveis e o texto.
func _run_flow(id: String) -> Array:
	var c := _case(id)
	var m := _game(c.scene.nodes, c.variables)
	var engine := m.engine
	var plugin := _plugin(m)
	var stage := m.stage as FakeStage
	for input in c.inputs:
		if input is Dictionary and input.has("activity"):
			var a: Dictionary = input.activity
			if a.get("skipped", false):
				m.plugins.cancel_activity(VNPluginHost.STATUS_SKIPPED)    # o que "Pular minijogo" faz
			else:
				plugin.handle.complete(StringName(a.outcome), a.get("payload", {}))
		else:
			stage.press_advance()
	return [m, _names(m)]


# --- Casos flow com plugin real -------------------------------------------------------------------

func test_flow_resultado_e_outcome() -> String:
	var r := _run_flow("plugin_resultado_e_outcome")
	var m: VNModules = r[0]
	var lines := _lines(m)
	if lines != ["won 35 7"]:
		return "textos %s" % [lines]
	if m.variables.read("global.won") != true or m.variables.read("global.money") != 35 or m.variables.read("global.score") != 7:
		return "variáveis: won=%s money=%s score=%s" % [m.variables.read("global.won"), m.variables.read("global.money"), m.variables.read("global.score")]
	if typeof(m.variables.read("global.score")) != TYPE_INT:
		return "7.0 do payload deveria virar inteiro"
	if not "sys.activity_started" in r[1] or not "sys.activity_completed" in r[1]:
		return "eventos %s" % [r[1]]
	var p := _plugin(m)
	if p.starts != [[&"fishing_game", {"difficulty": "easy"}, &"story"]]:
		return "_vn_start_activity: %s" % [p.starts]
	return ""


func test_flow_pulado_sem_efeitos() -> String:
	var r := _run_flow("plugin_pulado_sem_efeitos")
	var m: VNModules = r[0]
	var lines := _lines(m)
	if lines != ["skipped, won=false"]:
		return "textos %s" % [lines]
	var p := _plugin(m)
	if p.cancels != [false]:
		return "o handle deve estar inativo quando _vn_cancel_activity roda: %s" % [p.cancels]
	return ""


func test_payload_incompleto_usa_default() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var m := _game(c.scene.nodes, c.variables)
	_plugin(m).handle.complete(&"won", {"won": true})    # sem coins (default 5) e sem stats.score (padrão do tipo)
	if m.variables.read("global.money") != 35 or m.variables.read("global.score") != 0:
		return "money=%s score=%s" % [m.variables.read("global.money"), m.variables.read("global.score")]
	return ""


# --- min_fps e input.capture ----------------------------------------------------------------------

func test_min_fps_e_input_capture() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var m := _game(c.scene.nodes, c.variables)
	var act := m.plugins.current_activity()
	if act.get("min_fps") != 30 or act.get("input_capture") != true or act.get("skippable") != true:
		return "current_activity: %s" % [act]
	_plugin(m).handle.complete(&"won", {"won": true})
	if not m.plugins.current_activity().is_empty():
		return "a atividade deveria ter acabado"
	return ""


func test_sem_input_capture() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var m := _game(c.scene.nodes, c.variables, {}, [])
	return "" if m.plugins.current_activity().get("input_capture") == false else "sem a capacidade, input_capture deveria ser falso"


# --- Pausa, pulo e timeout (RT §5.3 passos 7 e 8; D26) ---------------------------------------------

func test_pausa_congela_plugin_e_timeout() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var m := _game(c.scene.nodes, c.variables, {"activity_timeout_seconds": 10})
	var host := m.plugins as VNPluginHostImpl
	host.attach(root)
	m.engine.set_paused(true)
	var container := root.get_node("VNPlugins")
	if container.process_mode != Node.PROCESS_MODE_DISABLED:
		return "a pausa deveria parar o que é do plugin"
	host.tick(60.0)    # parado: não conta
	if m.plugins.current_activity().is_empty():
		return "o timeout não corre com o jogo pausado"
	m.engine.set_paused(false)
	if container.process_mode != Node.PROCESS_MODE_INHERIT:
		return "despausar devolve o processamento"
	host.tick(9.0)
	if m.plugins.current_activity().is_empty():
		return "9 de 10 segundos ainda não estoura"
	host.tick(2.0)
	var done := m.plugins.current_activity().is_empty()
	host.detach()
	return "" if done else "no limite a atividade deveria terminar"


## Telas e assinaturas criadas durante a atividade saem com ela; o que o plugin criou antes fica.
func test_sessao_libera_o_que_a_atividade_criou() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var m := _game([{"id": "l", "type": "line", "text": "a"}] + c.scene.nodes, c.variables, {},
		["runtime:input.capture", "runtime:ui.overlay", "runtime:events.subscribe"])
	var host := m.plugins as VNPluginHostImpl
	var p := _plugin(m)
	m.stage.attach(root)
	p.keep_hud()
	var layer := m.stage.get_layer(VNLayers.PLUGIN_OVERLAYS)
	if layer == null:
		return "stage sem a camada de plugins"
	(m.stage as FakeStage).press_advance()
	if layer.get_child_count() != 2:
		return "esperava HUD e tela da atividade, há %d" % layer.get_child_count()
	m.engine.set_paused(true)
	if layer.process_mode != Node.PROCESS_MODE_DISABLED:
		return "a pausa deveria parar as telas do plugin"
	m.engine.set_paused(false)
	if layer.process_mode != Node.PROCESS_MODE_INHERIT:
		return "despausar devolve o processamento das telas"
	host.cancel_activity(VNPluginHost.STATUS_SKIPPED)
	if layer.get_child_count() != 1 or layer.get_child(0) != p.overlays[0]:
		return "só a tela criada fora da atividade deveria ficar"
	m.events.drain()
	p.heard.clear()
	m.events.emit("test.ping", {}, "test")
	m.events.drain()
	var err := "" if p.heard == ["fora:test.ping"] else "assinaturas depois do pulo: %s" % [p.heard]
	m.stage.detach()
	return err


## Pulo, falha e shutdown calam os sons da atividade; numa atividade concluída eles terminam de tocar.
func test_sessao_para_os_sons_ao_pular() -> String:
	var channel := VNAudioChannel.new(&"sfx")
	root.add_child(channel)
	var bridge := preload("res://vn_runtime/plugin_host/vn_plugin_host_bridge.gd").new(VNPluginHostImpl.new(), &"fishing")
	var p := channel.play_one_shot(AudioStreamGenerator.new())
	bridge._sounds.append({"player": p, "token": 7})
	bridge.release_activity(7, true)
	if channel.players().size() != 1:
		return "atividade concluída não corta o som"
	bridge.release_activity(7, false)
	var left := channel.players().size()
	channel.free()
	return "" if left == 0 else "o som continuou depois do pulo"


## 40 recargas: nenhuma ponte, ouvinte de estado nem assinatura sobra.
func test_sessao_recargas_nao_acumulam() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var caps := ["runtime:ui.overlay", "runtime:events.subscribe"]
	var m := _game(c.scene.nodes, c.variables, {}, caps)
	var host := m.plugins as VNPluginHostImpl
	host.shutdown()
	var base: int = m.state.state_changed.get_connections().size()
	var bundle := {"plugins": {"test.fishing": {
		"id": "test.fishing", "namespace": "fishing", "version": "1.0.0", "path": ROOT + "fishing/",
		"trust": "local", "embedded": true, "capabilities": caps,
		"variables": {"read": [], "write": []}, "scenes": [], "config": {},
	}}}
	m.stage.attach(root)
	m.events.drain()
	var heard := []
	for i in 40:
		host.load_plugins(bundle)
		var p := _plugin(m)
		p.keep_hud()
		heard = p.heard
		host.shutdown()
	var left: int = m.state.state_changed.get_connections().size() - base
	heard.clear()
	m.events.emit("test.ping", {}, "test")
	m.events.drain()
	var layer := m.stage.get_layer(VNLayers.PLUGIN_OVERLAYS)
	var err := ""
	if left != 0:
		err = "%d ouvintes de state_changed sobraram" % left
	elif not heard.is_empty() or layer.get_child_count() != 0:
		err = "sobraram assinaturas %s e %d telas" % [heard, layer.get_child_count()]
	m.stage.detach()
	return err


## Plugin faulted não cria tela nem assinatura, e o que nasce em _vn_cancel_activity sai junto.
func test_sessao_recusa_depois_de_faulted() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var caps := ["runtime:ui.overlay", "runtime:events.subscribe"]
	var m := _game([{"id": "l", "type": "line", "text": "a"}] + c.scene.nodes, c.variables, {}, caps)
	var host := m.plugins as VNPluginHostImpl
	var p := _plugin(m)
	m.stage.attach(root)
	p.on_cancel_push = true
	(m.stage as FakeStage).press_advance()
	var layer := m.stage.get_layer(VNLayers.PLUGIN_OVERLAYS)
	host.cancel_activity(VNPluginHost.STATUS_SKIPPED)
	if layer.get_child_count() != 0:
		m.stage.detach()
		return "a tela criada em _vn_cancel_activity ficou"
	for i in VNPluginHost.FAULT_THRESHOLD:
		host.report_error(&"fishing", "x")
	var refused: bool = p.ctx.ui.push_overlay(p._scene()) == null
	var count := layer.get_child_count()
	m.stage.detach()
	return "" if refused and count == 0 else "faulted criou tela"


func test_sem_capture_o_overlay_nao_recebe_entrada() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var m := _game(c.scene.nodes, c.variables, {}, ["runtime:ui.overlay"])
	var p := _plugin(m)
	m.stage.attach(root)
	var script := GDScript.new()
	script.source_code = "extends Control\nvar got := 0\nfunc _input(_e): got += 1\nfunc _unhandled_input(_e): got += 1\n"
	script.reload()
	var node := Control.new()
	node.set_script(script)
	var child := Button.new()
	node.add_child(child)
	child.owner = node
	var scene := PackedScene.new()
	scene.pack(node)
	node.free()
	var overlay: Control = p.ctx.ui.push_overlay(scene)
	var late := Button.new()
	overlay.add_child(late)
	await process_frame
	var event := InputEventKey.new()
	event.keycode = KEY_SPACE
	event.pressed = true
	root.push_input(event)
	var got: int = overlay.get("got")
	var ignored: bool = overlay.mouse_filter == Control.MOUSE_FILTER_IGNORE and overlay.get_child(0).mouse_filter == Control.MOUSE_FILTER_IGNORE \
			and late.mouse_filter == Control.MOUSE_FILTER_IGNORE and late.focus_mode == Control.FOCUS_NONE
	m.stage.detach()
	return "" if got == 0 and ignored else "recebeu %d eventos; mouse ignorado=%s" % [got, ignored]


## Mesma semente, mesmo minijogo; a segunda passagem pelo nó sorteia outra coisa.
func test_rng_da_atividade_segue_a_semente() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var draws := []
	for seed_hex in ["00000000000000aa", "00000000000000aa", "00000000000000bb"]:
		var m := _game(c.scene.nodes, c.variables)
		m.rng.reproducible = true
		m.rng.new_game(seed_hex)
		var p := _plugin(m)
		(m.plugins as VNPluginHostImpl).cancel_activity(VNPluginHost.STATUS_CANCELLED)
		(m.plugins as VNPluginHostImpl).start_activity(&"fishing.fishing_game", {}, VNPluginHost.MODE_STORY)
		draws.append([p.handle.rng.randf(), p.handle.rng.randf()])
	return "" if draws[0] == draws[1] and draws[0] != draws[2] else "sorteios: %s" % [draws]


func test_subscribes_limita() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var m := _game(c.scene.nodes, c.variables, {}, ["runtime:events.subscribe"])
	var p := _plugin(m)
	var allowed: int = p.ctx.narrative.events.on("sys.scene_ended", func(_n, _p, _s): pass)
	var refused: int = p.ctx.narrative.events.on("story.*", func(_n, _p, _s): pass)
	return "" if allowed > 0 and refused == 0 else "ids: %d e %d" % [allowed, refused]


func test_sessao_libera_tudo_ao_sair() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var caps := ["runtime:ui.overlay", "runtime:events.subscribe"]
	for end in ["shutdown", "faulted"]:
		var m := _game(c.scene.nodes, c.variables, {}, caps)
		var host := m.plugins as VNPluginHostImpl
		var p := _plugin(m)
		m.stage.attach(root)
		p.keep_hud()
		var layer := m.stage.get_layer(VNLayers.PLUGIN_OVERLAYS)
		if layer == null:
			return "stage sem a camada de plugins"
		var heard: Array = p.heard
		if end == "shutdown":
			host.shutdown()
		else:
			for i in VNPluginHost.FAULT_THRESHOLD:
				host.report_error(&"fishing", "x")
		if layer.get_child_count() != 0:
			return "%s: ficaram %d telas" % [end, layer.get_child_count()]
		m.events.drain()
		heard.clear()
		m.events.emit("test.ping", {}, "test")
		m.events.drain()
		if not heard.is_empty():
			return "%s: ficaram assinaturas %s" % [end, heard]
		m.stage.detach()
	return ""


func test_timeout_falha_para_on_error() -> String:
	var nodes := [
		{"id": "p", "type": "plugin", "activity": "fishing.fishing_game", "on_error": "err", "on_result": {}},
		{"id": "ok", "type": "line", "text": "ok"},
		{"id": "err", "type": "line", "text": "erro"},
		{"id": "e", "type": "end"},
	]
	var m := _game(nodes, _vars(), {"activity_timeout_seconds": 5})
	var errors := []
	m.engine.content_error.connect(func(code, _msg, _ctx): errors.append(String(code)))
	var plugin := _plugin(m)
	(m.plugins as VNPluginHostImpl).tick(5.0)
	if m.engine.current_node() != "err" or errors != ["ACTIVITY_FAILED"]:
		return "nó %s, erros %s" % [m.engine.current_node(), errors]
	if plugin.cancels != [false]:
		return "_vn_cancel_activity depois do handle encerrado: %s" % [plugin.cancels]
	plugin.handle.complete(&"won", {"won": true})    # tarde demais: ignorado, sem segunda conclusão
	return "" if m.engine.current_node() == "err" else "complete depois do timeout mudou o fluxo"


func test_pular_pela_pausa_chama_cancel_depois_do_handle() -> String:
	var c := _case("plugin_pulado_sem_efeitos")
	var m := _game(c.scene.nodes, c.variables)
	var plugin := _plugin(m)
	m.engine.set_paused(true)
	m.engine.set_paused(false)    # a ação skip_activity fecha a pilha de telas (despausa) e cancela
	m.plugins.cancel_activity(VNPluginHost.STATUS_SKIPPED)
	if plugin.handle.is_active() or plugin.cancels != [false]:
		return "handle ativo ou cancel fora de ordem: %s" % [plugin.cancels]
	if m.engine.current_node() != "019a7b00-0048-7000-8000-000000000000":
		return "deveria seguir o outcome padrão (lost): %s" % m.engine.current_node()
	return ""


func test_voltar_ao_titulo_cancela() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var m := _game(c.scene.nodes, c.variables)
	var plugin := _plugin(m)
	m.engine.return_to_title()
	if plugin.handle.is_active() or plugin.cancels != [false]:
		return "o handle deveria estar encerrado antes do _vn_cancel_activity: %s" % [plugin.cancels]
	if "sys.activity_completed" in _names(m):
		return "voltar ao título não conclui a atividade"
	return "" if m.engine.phase() == VNPhase.TITLE else "fase %s" % m.engine.phase()


func test_modo_livre_sem_timeout() -> String:
	var c := _case("plugin_resultado_e_outcome")
	var m := _game(c.scene.nodes, c.variables, {"activity_timeout_seconds": 1})
	m.plugins.cancel_activity(VNPluginHost.STATUS_CANCELLED)    # sai da atividade da história
	var host := m.plugins as VNPluginHostImpl
	if not host.start_activity(&"fishing.fishing_game", {"difficulty": "easy"}, VNPluginHost.MODE_FREE_PLAY).ok:
		return "modo livre não iniciou"
	host.tick(30.0)
	return "" if not m.plugins.current_activity().is_empty() else "o modo livre não tem timeout"


func test_params_recebem_os_defaults() -> String:
	var m := _game([{"id": "n1", "type": "line", "text": "oi"}], {})
	_write_plugin([], 30, true)
	var host := m.plugins as VNPluginHostImpl
	host.load_plugins({"plugins": {"test.fishing": {
		"id": "test.fishing", "namespace": "fishing", "version": "1.0.0", "path": ROOT + "fishing/",
		"trust": "local", "embedded": true, "capabilities": [],
		"variables": {"read": [], "write": []}, "scenes": [], "config": {},
	}}})
	if not host.start_activity(&"fishing.fishing_game", {"difficulty": "hard"}).ok:
		return "atividade não iniciou"
	var p = _plugin(m)
	var got: Dictionary = p.starts[0][1]
	if got != {"difficulty": "hard", "duration_seconds": 60} or typeof(got.duration_seconds) != TYPE_INT:
		return "params: %s" % [got]
	return ""
