extends VNCaseAdapter
## [code]flow[/code] (spec 08 §2.2, §4; RT §5.1–§5.5, §7.2): roda a cena do caso no Narrative Engine
## real, com os módulos reais que ela coordena, e compara o traço.
##
## **Montagem (M1-12).** Reais: Narrative Engine, Condition Evaluator, State Manager, Variable Manager,
## Event Bus, o [VNFlowStage] (Stage real que registra o que mostra) e o Audio Manager. Dublês: Scheduler
## (o caso não tem capítulo nem seleção; ver [method _end_of]), Plugin Host (a atividade termina com o
## resultado do input, não com um plugin) e Save Manager (nada vai a disco). O capítulo do caso tem a cena
## como [code]entry_scene[/code] e o valor atual de cada variável vira o default, porque o jogo novo
## ([method VNNarrativeEngine.new_game]) zera as variáveis para o default.
##
## **Traço.** Começa em [code]sys.scene_started[/code] e fecha no [code]end[/code]. O que vem do Engine:
## [signal VNNarrativeEngine.node_entered] (nó), [signal VNStateManager.state_changed] (mudanças),
## [signal VNEventBus.event_delivered] (eventos) e o registro do [VNFlowStage] (fala e opções).
## [code]sys.activity_started[/code] fica fora: o traço de referência só registra o evento de término.

const CHAPTER := "019a7b00-ffff-7000-8000-000000000001"

## Chamado com os módulos montados, antes do jogo novo (o teste das notificações do Preview liga o
## [VNPreviewNotifier] por aqui; M4-06).
var on_modules: Callable = Callable()

var _m: VNModules
var _trace: Array = []
var _recording := false
var _ended := false
var _after_end := ""
var _stage: VNFlowStage
var _seen_log := 0


func kinds() -> PackedStringArray:
	return ["flow"]


func run(c: Dictionary) -> Dictionary:
	var missing := require([&"engine", &"conditions", &"state", &"variables", &"events", &"stage", &"audio"])
	if not missing.is_empty():
		return missing
	_trace = []
	_recording = false
	_ended = false
	_after_end = ""
	_seen_log = 0
	var setup := _setup(c)
	if setup != "":
		return result({"setup_error": setup})

	_m.stage.set_content_filter(bool(c.get("content_filter", false)))
	_m.audio.set_content_filter(bool(c.get("content_filter", false)))
	if c.get("content_filter", false):
		_m.engine.content_filter_changed(true)
	_m.engine.new_game()

	var inputs: Array = (c.get("inputs", []) as Array).duplicate()
	var guard := 0
	while not _ended:
		guard += 1
		var waiting := _waiting()
		if guard > 1000 or waiting == "":
			break
		var inp: Variant = inputs.pop_front() if not inputs.is_empty() else null
		if waiting == "line":
			while inp is Dictionary and inp.has("content_filter"):
				_set_content_filter(bool(inp["content_filter"]))
				inp = inputs.pop_front() if not inputs.is_empty() else null
			if not (inp is String and inp == "advance"):
				return _finish_waiting(waiting)
			_step(func(): _m.engine.advance())
		elif waiting == "choice" or waiting == "interact":
			if not (inp is Dictionary and inp.has("choose")):
				return _finish_waiting(waiting)
			var option := String(inp["choose"])
			_step(func(): _m.engine.choose(option))
		else:    # plugin
			if not (inp is Dictionary and inp.has("activity")):
				return _finish_waiting(waiting)
			_finish_activity(inp["activity"])
	_collect_log()
	if _ended:
		_trace.append({"end": _after_end if _after_end != "" else "schedule"})
	_teardown()
	return result({"trace": _trace})


# --- Montagem -----------------------------------------------------------------------------------

func _setup(c: Dictionary) -> String:
	var scene: Dictionary = c["scene"]
	var sid := String(scene["id"])
	var impls := {}
	for id in [&"engine", &"conditions", &"state", &"variables", &"events", &"audio"]:
		impls[id] = modules.implementations[id]
	impls[&"stage"] = VNFlowStage
	_m = VNCaseModules.with(impls).create(false)
	_stage = _m.stage as VNFlowStage
	_m.scheduler = FakeSceneScheduler.new()
	_m.plugins = FakePluginHost.new()
	_m.saves = FakeSaveManager.new()
	_m.bind_all()
	(_m.plugins as FakePluginHost).plugins = _plugin_namespaces(scene)

	var bundle := VNCaseModules.empty_bundle()
	bundle["project"]["start_chapter"] = CHAPTER
	bundle["project"]["default_locale"] = String(c.get("locale", "en"))
	var vars: Dictionary = {}
	for id in c.get("variables", {}):
		var spec: Dictionary = (c["variables"][id] as Dictionary).duplicate()
		spec["default"] = spec.get("value")   # o jogo novo restaura o default: o valor do caso vira o default
		vars[id] = spec
	var err := VNCaseModules.add_variables(bundle, vars, CHAPTER, sid)
	if err != "":
		return err
	VNCaseModules.ensure_chapter(bundle, {"id": CHAPTER, "entry_scene": sid})
	var src := scene.duplicate(true)
	src["chapter"] = CHAPTER
	VNCaseModules.ensure_scene(bundle, src)
	_declare_events(bundle, scene)
	_declare_stage(bundle, scene)
	_m.load_bundle(bundle)
	_m.engine.set_locale(String(c.get("locale", "en")))

	_m.engine.node_entered.connect(func(_s, node, _t): _on_node(String(node)))
	_m.state.state_changed.connect(func(changes): _on_changes(changes))
	_m.events.event_delivered.connect(func(name, _p, _src): _on_event(String(name)))
	_m.engine.phase_changed.connect(func(phase, _prev): _on_phase(phase))
	if on_modules.is_valid():
		on_modules.call(_m)
	return ""


static func _plugin_namespaces(scene: Dictionary) -> PackedStringArray:
	var out := PackedStringArray()
	for n in scene.get("nodes", []):
		if n.get("type") == "plugin":
			var ns := String(n["activity"]).get_slice(".", 0)
			if not out.has(ns):
				out.append(ns)
	return out


## Eventos de conteúdo dos nós [code]emit[/code] entram no projeto como declarados.
static func _declare_events(bundle: Dictionary, scene: Dictionary) -> void:
	for n in scene.get("nodes", []):
		if n.get("type") == "emit":
			var decl := {"name": String(n["event"]), "payload": {}}
			bundle["project"]["events"].append(decl)


## O Stage real recusa o que o bundle não declara: personagens (com as expressões que os nós usam),
## assets de cenário e sets. O caso traz só os nós; o resto entra vazio.
static func _declare_stage(bundle: Dictionary, scene: Dictionary) -> void:
	for n in scene.get("nodes", []):
		match String(n.get("type", "")):
			"show":
				var id := String(n["character"])
				var def: Dictionary = bundle["characters"].get_or_add(id, {"id": id, "name": id, "expressions": {}})
				if n.get("expression") != null:
					def["expressions"][String(n["expression"])] = {}
			"background":
				if n.has("set"):
					bundle["sets"][String(n["set"])] = {}
				else:
					bundle["assets"][String(n["asset"])] = {}


## Solta os módulos: eles guardam o registro e o adaptador guarda os lambdas dos sinais, e um ciclo de
## referências vazaria os objetos ao sair (a CI falha com qualquer ERROR do Godot).
func _teardown() -> void:
	_m.events.clear_queue()
	_m.audio.stop_all()
	for sig in [_m.engine.node_entered, _m.engine.phase_changed, _m.state.state_changed, _m.events.event_delivered]:
		for conn in sig.get_connections():
			sig.disconnect(conn["callable"])
	for id in VNModules.MODULE_IDS:
		_m.set(id, null)
	_m = null
	_stage = null


# --- Registro do traço --------------------------------------------------------------------------

func _on_event(name: String) -> void:
	if name == "sys.scene_started":
		_recording = true
	if not _recording or _ended or name == "sys.activity_started":
		return
	_collect_log()
	_trace.append({"event": name})
	if name == "sys.scene_ended":
		_ended = true


func _on_node(node: String) -> void:
	if not _recording or _ended:
		return
	_collect_log()
	_trace.append({"node": node})


func _on_changes(changes: Array) -> void:
	if not _recording or _ended:
		return
	_collect_log()
	var out: Array = []
	for ch in changes:
		out.append({"variable": String(ch["variable"]), "old": ch["old"], "new": ch["new"]})
	_trace.append({"changes": out})


func _on_phase(phase: StringName) -> void:
	if _ended and _after_end == "":
		match phase:
			VNPhase.SELECTION_POINT: _after_end = "schedule"
			VNPhase.CHAPTER_EXIT: _after_end = "end_chapter"
			VNPhase.GAME_END: _after_end = "end_game"


## Fala e opções que o Stage recebeu desde o último registro, na ordem em que chegaram.
func _collect_log() -> void:
	if not _recording or _ended:
		_seen_log = _stage.log.size()
		return
	while _seen_log < _stage.log.size():
		_trace.append(_stage.log[_seen_log])
		_seen_log += 1


# --- Entrada do jogador -------------------------------------------------------------------------

func _waiting() -> String:
	if _m.engine.phase() == VNPhase.ACTIVITY:
		return "plugin"
	return _stage.pending


func _step(action: Callable) -> void:
	_stage.pending = ""
	action.call()


func _finish_waiting(waiting: String) -> Dictionary:
	_collect_log()
	_trace.append({"waiting": waiting})
	_teardown()
	return result({"trace": _trace})


func _set_content_filter(enabled: bool) -> void:
	if enabled == _m.audio.is_content_filter_enabled():
		return
	_m.events.emit("sys.content_filter_changed", {"enabled": enabled}, VNEventBus.SOURCE_SYS)
	_m.events.drain()
	_m.stage.set_content_filter(enabled)
	_m.audio.set_content_filter(enabled)
	var shown: Dictionary = _stage.displayed()
	shown["audio"] = _m.audio.audible()
	_collect_log()
	_trace.append({"stage": shown})
	_m.engine.content_filter_changed(enabled)   # mostra a fala de novo, no novo modo


func _finish_activity(activity: Dictionary) -> void:
	var host := _m.plugins as FakePluginHost
	var status := VNPluginHost.STATUS_COMPLETED
	if activity.get("failed", false):
		status = VNPluginHost.STATUS_FAILED
	elif activity.get("skipped", false):
		status = VNPluginHost.STATUS_SKIPPED
	_stage.pending = ""
	host.finish_activity(status, StringName(String(activity.get("outcome", ""))), activity.get("payload", {}))
