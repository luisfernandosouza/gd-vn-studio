class_name VNPreviewNotifier
extends RefCounted
## Notificações do Preview (Preview Protocol §4, §4.2, §4.3; tarefa M4-06).
##
## Liga-se aos sinais dos módulos do runtime e manda ao Studio, pela [VNPreviewSession] (que dá o
## [code]seq[/code] e o [code]phase[/code]), cada notificação do PP §4. Não toca no jogo: só escuta.
##
## [br][b]Ordem (PP §4.2).[/b] Vale a ordem em que os módulos emitem, que o Narrative Engine garante
## (RT §5.2): para um nó, [code]node.entered[/code] → [code]state.changed[/code] (efeitos do nó) →
## [code]event.emitted[/code] (eventos enfileirados, depois de entregues). No ponto de seleção,
## [code]scene.ended[/code] → [code]scheduler.evaluated[/code] → [code]scene.started[/code].
##
## [br][b]De onde vem cada uma.[/b]
## [br]- [code]node.entered[/code], [code]scene.ended[/code]: sinais do Narrative Engine;
## [br]- [code]state.changed[/code]: [signal VNStateManager.state_changed], com o [code]source[/code]
##   tirado de [member VNStateManager.last_caller] ([code]content[/code] vira [code]choice[/code]
##   enquanto o Engine aplica os efeitos de uma opção);
## [br]- [code]scheduler.evaluated[/code]: [signal VNSceneScheduler.evaluated];
## [br]- [code]event.emitted[/code]: [signal VNEventBus.event_delivered], inclusive os [code]sys.*[/code]
##   (o traço de referência dos vetores [code]flow[/code] também os traz). Um evento [code]sys.*[/code]
##   com notificação própria ([code]sys.chapter_started[/code] → [code]chapter.started[/code],
##   [code]sys.scene_started[/code] → [code]scene.started[/code], [code]sys.game_ended[/code],
##   [code]sys.activity_started[/code]) a manda antes do [code]event.emitted[/code] dele, como
##   [code]scene.ended[/code] sai antes de [code]sys.scene_ended[/code];
## [br]- [code]activity.started[/code]/[code]activity.ended[/code]: [code]sys.activity_started[/code] e o
##   sinal [signal VNNarrativeEngine.activity_finished] (história) e o Plugin Host (modo livre);
## [br]- [code]error[/code]: [signal VNNarrativeEngine.content_error]; [code]log[/code]: [method log].
##
## Escolhas onde a spec é omissa: o agrupamento em lotes do §4.1 (PODE) não é feito; e as notificações
## [code]plugin.*[/code] só saem com [member developer_mode] ligado (Plugin SDK §12.3).

const SOURCE_BY_CALLER := {
	&"content": "scene", &"ui": "ui", &"preview": "preview", &"runtime": "system",
}

## [code]plugin.log[/code], [code]plugin.permission_denied[/code] e [code]plugin.faulted[/code] (modo desenvolvedor).
var developer_mode := false

var _session: VNPreviewSession
var _modules: VNModules
var _attached := false
var _last_eval: Dictionary = {}        # a última avaliação do Scheduler (para o reason de scene.started)
var _forced_scene := ""                # cena forçada por preview.start({scene})
var _free_play := ""                   # atividade do modo livre em curso


func _init(p_session: VNPreviewSession, p_modules: VNModules) -> void:
	_session = p_session
	_modules = p_modules


## Liga aos sinais dos módulos que existem. Chamar duas vezes não liga duas vezes.
func attach() -> void:
	if _attached or _modules == null:
		return
	_attached = true
	_session.closed.connect(detach)
	var m := _modules
	if m.engine != null:
		m.engine.node_entered.connect(_on_node_entered)
		m.engine.scene_ended.connect(_on_scene_ended)
		m.engine.content_error.connect(_on_content_error)
		m.engine.activity_finished.connect(_on_story_activity_finished)
	if m.state != null:
		m.state.state_changed.connect(_on_state_changed)
	if m.scheduler != null:
		m.scheduler.evaluated.connect(_on_evaluated)
	if m.events != null:
		m.events.event_delivered.connect(_on_event_delivered)
	if m.plugins != null:
		m.plugins.activity_ended.connect(_on_free_play_ended)
		m.plugins.plugin_faulted.connect(_on_plugin_faulted)
		m.plugins.permission_denied.connect(_on_permission_denied)


## Solta os sinais e as referências (a sessão acabou ou o Preview vai trocar de notificador).
func detach() -> void:
	if not _attached:
		return
	_attached = false
	var m := _modules
	if m != null:
		_disconnect(m.engine, [&"node_entered", &"scene_ended", &"content_error", &"activity_finished"],
			[_on_node_entered, _on_scene_ended, _on_content_error, _on_story_activity_finished])
		_disconnect(m.state, [&"state_changed"], [_on_state_changed])
		_disconnect(m.scheduler, [&"evaluated"], [_on_evaluated])
		_disconnect(m.events, [&"event_delivered"], [_on_event_delivered])
		_disconnect(m.plugins, [&"activity_ended", &"plugin_faulted", &"permission_denied"],
			[_on_free_play_ended, _on_plugin_faulted, _on_permission_denied])
	if _session != null and _session.closed.is_connected(detach):
		_session.closed.disconnect(detach)
	_modules = null


static func _disconnect(obj: Object, signals: Array, callables: Array) -> void:
	if obj == null:
		return
	for i in signals.size():
		if obj.is_connected(signals[i], callables[i]):
			obj.disconnect(signals[i], callables[i])


## O Preview forçou esta cena com [code]preview.start({scene})[/code]: o [code]scene.started[/code]
## dela leva [code]reason: "start"[/code] (PP §4).
func force_scene(scene_id: String) -> void:
	_forced_scene = scene_id


## Começou uma atividade do modo livre ([code]preview.input play_activity[/code]); a história
## anuncia as dela por [code]sys.activity_started[/code].
func free_play_started(activity: String) -> void:
	_free_play = activity
	_session.notify("activity.started", {"activity": activity, "mode": "free_play"})


## [code]log[/code] do runtime (PP §4).
func log(level: String, message: String, scene: String = "", node: String = "") -> void:
	var p := {"level": level, "message": message}
	if not scene.is_empty():
		p["scene"] = scene
	if not node.is_empty():
		p["node"] = node
	_session.notify("log", p)


# --- Narrative Engine ---------------------------------------------------------------------------

func _on_node_entered(scene: String, node: String, node_type: StringName) -> void:
	_session.notify("node.entered", {"scene": scene, "node": node, "type": String(node_type)})


func _on_scene_ended(scene: String, then: Variant) -> void:
	_session.notify("scene.ended", {"scene": scene, "then": then})


func _on_content_error(code: StringName, message: String, context: Dictionary) -> void:
	var p := {"code": String(code), "message": message}
	for key in ["scene", "node", "variable"]:
		if context.has(key) and not String(context[key]).is_empty():
			p[key] = String(context[key])
	_session.notify("error", p)


func _on_story_activity_finished(scene: String, node: String, activity: String, status: StringName, outcome: StringName) -> void:
	var failed := status == VNPluginHost.STATUS_FAILED
	_session.notify("activity.ended", {
		"activity": activity, "mode": "story", "scene": scene, "node": node,
		"outcome": null if failed else String(outcome),
		"skipped": status == VNPluginHost.STATUS_SKIPPED, "failed": failed})


# --- State Manager, Scheduler, Event Bus ----------------------------------------------------------

func _on_state_changed(changes: Array) -> void:
	var caller: StringName = _modules.state.last_caller
	var source: String
	if caller == VNStateManager.CALLER_CONTENT and _modules.engine != null and _modules.engine.applying_choice:
		source = "choice"
	elif SOURCE_BY_CALLER.has(caller):
		source = SOURCE_BY_CALLER[caller]
	else:
		source = String(caller)    # plugin:<namespace>
	var out: Array = []
	for ch in changes:
		out.append({"variable": String(ch["variable"]), "old": ch["old"], "new": ch["new"]})
	_session.notify("state.changed", {"changes": out, "source": source})


func _on_evaluated(evaluation: Dictionary) -> void:
	_last_eval = evaluation
	_session.notify("scheduler.evaluated", evaluation)


func _on_event_delivered(name: String, payload: Dictionary, source: String) -> void:
	match name:
		"sys.scene_started":
			_scene_started(payload)
		"sys.chapter_started":
			_session.notify("chapter.started", {"chapter": String(payload.get("chapter", ""))})
		"sys.chapter_ended":
			_session.notify("chapter.ended", {"chapter": String(payload.get("chapter", ""))})
		"sys.game_ended":
			var ending: Variant = payload.get("ending")
			_session.notify("game.ended", {"ending": null if ending == null else String(ending)})
		"sys.activity_started":
			_session.notify("activity.started", {"activity": String(payload.get("activity", "")), "mode": "story",
				"scene": String(payload.get("scene", "")), "node": String(payload.get("node", ""))})
	_session.notify("event.emitted", {"name": name, "payload": payload, "source": source})


func _scene_started(payload: Dictionary) -> void:
	var scene := String(payload.get("scene", ""))
	var reason := "entry"
	if scene == _forced_scene:
		reason = "start"
		_forced_scene = ""
	elif String(_last_eval.get("chosen", "")) == scene and not scene.is_empty():
		reason = String(_last_eval.get("reason", "entry"))
	_last_eval = {}
	var count: int = _modules.scheduler.selection_count() if _modules.scheduler != null else 0
	var chapter: Variant = payload.get("chapter")
	_session.notify("scene.started", {"scene": scene, "chapter": null if chapter == null else String(chapter),
		"selection_count": count, "reason": reason})


# --- Plugin Host ----------------------------------------------------------------------------------

func _on_free_play_ended(status: StringName, outcome: StringName, _payload: Dictionary) -> void:
	if _free_play.is_empty():
		return    # a história anuncia a dela (VNNarrativeEngine.activity_finished)
	var activity := _free_play
	_free_play = ""
	var failed := status == VNPluginHost.STATUS_FAILED
	var result := String(outcome)
	if status == VNPluginHost.STATUS_CANCELLED:
		result = "cancelled"
	elif failed:
		result = "failed"
	_session.notify("activity.ended", {"activity": activity, "mode": "free_play", "outcome": result,
		"skipped": status == VNPluginHost.STATUS_SKIPPED, "failed": failed})


func _on_plugin_faulted(plugin: StringName, error: String) -> void:
	if developer_mode:
		_session.notify("plugin.faulted", {"plugin": String(plugin), "error": error})


func _on_permission_denied(plugin: StringName, capability: StringName, call: String) -> void:
	if developer_mode:
		_session.notify("plugin.permission_denied", {"plugin": String(plugin), "capability": String(capability), "call": call})
