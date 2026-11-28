class_name VNPluginSession
extends RefCounted
## Um plugin carregado sobre a [VNTestBridge], com o ciclo de vida do Plugin SDK
## §5.1 e a execução de atividades do §6. É o miolo que o [VNTestHarness] (relógio
## virtual, testes) e a [VNSandbox] (relógio real, F5) compartilham: os dois
## rodam o plugin do mesmo jeito, só mudam quem avança o tempo.
##
## [b]O que o Plugin Host faz e a sessão imita[/b]: carrega o manifesto e o
## script de [code]entrypoints.runtime[/code], monta o [VNPluginContext] com as
## capacidades pedidas ∩ concedidas e a [code]config[/code] com os defaults do
## schema, valida os [code]params[/code] (defaults, [code]required[/code], tipos,
## [code]enum[/code], limites), cria o [VNActivityHandle] e confere o
## [code]outcome[/code] no fim. Pular, cancelar e estourar o tempo fecham o handle
## [b]antes[/b] de [code]_vn_cancel_activity[/code] (SDK §6).

signal activity_finished(result: VNActivityResult)

var manifest: Dictionary = {}
var manifest_path := ""
var bridge: VNTestBridge
var ctx: VNPluginContext
var plugin: VNRuntimePlugin
## Nó que contém o plugin (e, se não houver [code]overlay_root[/code], a camada de overlays).
var host: Node
## Erro ao carregar o manifesto ou o script; vazio se carregou.
var load_error := ""
var handle: VNActivityHandle
## Resultado da última atividade, ou [code]null[/code] enquanto roda.
var last_result: VNActivityResult

var _activity: Dictionary = {}
var _started_at := 0.0
var _runs := 0
var _game_running := false
var _shut_down := false


## [param opts]: ver [method VNTestHarness._init]. [param host_parent] é onde o nó do
## plugin entra (padrão: a raiz da árvore).
func _init(p_manifest_path: String, opts: Dictionary = {}, host_parent: Node = null) -> void:
	manifest_path = p_manifest_path
	bridge = VNTestBridge.new()
	if not FileAccess.file_exists(p_manifest_path):
		load_error = "manifesto não encontrado: %s" % p_manifest_path
		return
	var json := JSON.new()
	if json.parse(FileAccess.get_file_as_string(p_manifest_path)) != OK or typeof(json.data) != TYPE_DICTIONARY:
		load_error = "manifesto ilegível: %s" % p_manifest_path
		return
	manifest = json.data
	_configure_bridge(opts)

	if host_parent == null:
		var loop := Engine.get_main_loop()
		if loop is SceneTree:
			host_parent = (loop as SceneTree).root
	if host_parent == null:
		load_error = "sem SceneTree: rode o teste com `godot --headless --script` (vnplugin test)"
		return

	var host_node := VNPluginHostNode.new()
	host_node.owner_ref = weakref(self)
	host = host_node
	host.name = "VNPluginHost_%s" % bridge.plugin_namespace
	host_parent.add_child(host)
	if bridge.overlay_root == null:
		var layer := CanvasLayer.new()
		layer.name = "Overlays"
		host.add_child(layer)
		var root := Control.new()
		root.name = "Root"
		root.mouse_filter = Control.MOUSE_FILTER_IGNORE
		root.size = Vector2(bridge.resolution)
		layer.add_child(root)
		bridge.overlay_root = root

	var entry: String = manifest.get("entrypoints", {}).get("runtime", "")
	if entry.is_empty():
		load_error = "o manifesto não tem entrypoints.runtime"
		return
	var script_path := manifest_path.get_base_dir().path_join(entry)
	var script: Variant = load(script_path)
	if not script is GDScript or not (script as GDScript).can_instantiate():
		load_error = "o entrypoint não carregou: %s" % script_path
		return
	var instance: Variant = (script as GDScript).new()
	if not instance is VNRuntimePlugin:
		load_error = "o entrypoint deve estender VNRuntimePlugin: %s" % script_path
		if instance is Node:
			(instance as Node).free()
		return
	plugin = instance
	plugin.name = bridge.plugin_namespace
	host.add_child(plugin)

	var config := _defaults_of(manifest.get("config_schema", {}))
	config.merge(opts.get("config", {}), true)
	ctx = VNPluginContext.create(bridge, bridge.plugin_id, bridge.plugin_namespace, config)
	plugin._vn_init(ctx)
	plugin._vn_ready()
	plugin._vn_game_started(true)
	_game_running = true


func is_loaded() -> bool:
	return load_error.is_empty() and plugin != null


## Uma atividade está em curso (iniciada e sem resultado).
func is_running() -> bool:
	return handle != null and last_result == null


## Segundos do relógio da sessão desde o início da atividade em curso.
func activity_seconds() -> float:
	return bridge.now - _started_at


# --- Atividades -----------------------------------------------------------------------------

## Começa a atividade. Devolve [code]false[/code] se não pôde começar (nesse caso
## [member last_result] já traz a falha). [param mode]: [code]&"story"[/code] ou
## [code]&"free_play"[/code] (a atividade precisa declarar [code]free_play[/code]; os
## [code]params[/code] dele valem por baixo dos passados).
func start_activity(activity_id: StringName, params: Dictionary = {}, mode: StringName = &"story") -> bool:
	var busy := is_running()
	last_result = null
	if not is_loaded():
		last_result = VNActivityResult.failure(load_error if not load_error.is_empty() else "plugin não carregou")
		return false
	if busy:
		last_result = VNActivityResult.failure("já existe uma atividade em curso: só uma por vez (SDK §6)")
		return false
	var def := _find_activity(activity_id)
	if def.is_empty():
		last_result = VNActivityResult.failure("atividade desconhecida: %s" % activity_id)
		return false
	var merged := {}
	if mode == VNTestBridge.FREE_PLAY:
		if not def.has("free_play"):
			last_result = VNActivityResult.failure("a atividade %s não declara free_play" % activity_id)
			return false
		merged.merge(def.free_play.get("params", {}), true)
	elif mode != &"story":
		last_result = VNActivityResult.failure("modo desconhecido: %s" % mode)
		return false
	merged.merge(params, true)
	var checked := validate_against(def.get("params_schema", {}), merged)
	if not checked.ok:
		last_result = VNActivityResult.failure("params inválidos: %s" % checked.error)
		return false
	_activity = def
	_runs += 1
	_started_at = bridge.now
	bridge.mode = mode
	handle = VNActivityHandle.new(activity_id, checked.value, mode,
			bridge.stream(&"activity:%s:%d" % [activity_id, _runs]), _on_finish, bridge)
	plugin._vn_start_activity(activity_id, checked.value, handle)
	return true


## Pula a atividade como o runtime faz (SDK §6): fecha o handle, segue pelo
## [code]default_outcome[/code] sem payload e chama [code]_vn_cancel_activity[/code].
## [code]false[/code] se não há atividade ou ela não é [code]skippable[/code].
func skip() -> bool:
	if not is_running():
		return false
	if not _activity.get("skippable", false) or bridge.mode != &"story":
		bridge.write_log(&"warn", "a atividade %s não pode ser pulada" % handle.activity_id)
		return false
	var res := VNActivityResult.completed(StringName(_activity.get("default_outcome", "")), {}, activity_seconds())
	res.skipped = true
	_close(res)
	return true


## O jogador saiu antes do fim (modo livre, SDK §6.1): resultado [code]cancelled[/code].
func cancel() -> bool:
	if not is_running():
		return false
	_close(VNActivityResult.completed(&"cancelled", {}, activity_seconds()))
	return true


## Estouro do tempo máximo do teste: encerra a atividade como falha.
func time_out(max_seconds: float) -> void:
	if is_running():
		_close(VNActivityResult.failure("a atividade não terminou em %.1f s (relógio virtual)" % max_seconds, activity_seconds()))


# --- Save --------------------------------------------------------------------------------------

## Dados que o runtime gravaria em [code]state.plugins.<namespace>[/code]
## ([code]_vn_save[/code], capacidade [code]save.data[/code]); [code]null[/code] sem ela.
func save_plugin() -> Variant:
	if not is_loaded():
		return null
	if not bridge.has_capability(VNRuntimeSDK.CAP_SAVE_DATA):
		bridge.permission_denied(VNRuntimeSDK.CAP_SAVE_DATA, "save_plugin")
		return null
	var data: Variant = plugin._vn_save()
	if JSON.stringify(data).to_utf8_buffer().size() > 256 * 1024:
		bridge.write_log(&"warn", "_vn_save passa de 256 KB (SDK §9)")
	return data


## Carrega como o runtime (RT §8.3): [code]_vn_game_ended[/code] se havia jogo →
## [code]_vn_game_started(false)[/code] → migração em cadeia de
## [param from_version] até [code]save.data_version[/code] → [code]_vn_load(data)[/code].
## [code]-1[/code] = a versão atual (sem migração). [code]null[/code] = save sem dados do plugin.
func load_plugin(data: Variant, from_version: int = -1) -> void:
	if not is_loaded():
		return
	if _game_running:
		plugin._vn_game_ended()
	plugin._vn_game_started(false)
	_game_running = true
	if data != null and from_version >= 0:
		var current := int(manifest.get("save", {}).get("data_version", 1))
		for v in range(from_version, current):
			data = plugin._vn_migrate_save_data(data, v)
	plugin._vn_load(data)


## Encerra o plugin ([code]_vn_game_ended[/code], [code]_vn_shutdown[/code]) e libera os
## nós na hora. Opcional: sem ela, o [VNPluginHostNode] faz o mesmo no quadro
## seguinte à liberação da sessão.
func shutdown() -> void:
	if _shut_down:
		return
	_shut_down = true
	if plugin != null and is_instance_valid(plugin):
		if handle != null and handle.is_active():
			handle.close()
			plugin._vn_cancel_activity(handle)
		if _game_running:
			plugin._vn_game_ended()
		plugin._vn_shutdown()
	bridge.clear()
	if host != null and is_instance_valid(host):
		host.free()


# --- Validação por schema (subconjunto de JSON Schema do manifesto) ------------------------

## Valida [param value] contra um schema de objeto do manifesto
## ([code]params_schema[/code], [code]config_schema[/code]) e aplica os
## [code]default[/code]. Confere [code]required[/code], [code]additionalProperties[/code],
## [code]type[/code], [code]enum[/code], [code]minimum[/code]/[code]maximum[/code].
## Devolve [code]{ ok, value, error }[/code]. Números inteiros do JSON (sempre
## [float] no Godot) viram [int] quando o schema diz [code]integer[/code].
static func validate_against(schema: Dictionary, value: Dictionary) -> Dictionary:
	var out := _defaults_of(schema)
	var props: Dictionary = schema.get("properties", {})
	for key in value:
		if schema.get("additionalProperties", true) == false and not props.has(key):
			return {"ok": false, "value": null, "error": "propriedade desconhecida: %s" % key}
		out[key] = value[key]
	for key in schema.get("required", []):
		if not out.has(key):
			return {"ok": false, "value": null, "error": "falta a propriedade obrigatória %s" % key}
	for key in out:
		if not props.has(key):
			continue
		var p: Dictionary = props[key]
		var v: Variant = out[key]
		match p.get("type", ""):
			"integer":
				if typeof(v) == TYPE_FLOAT and v == floorf(v):
					v = int(v)
				if typeof(v) != TYPE_INT:
					return {"ok": false, "value": null, "error": "%s deve ser inteiro" % key}
			"number":
				if typeof(v) not in [TYPE_INT, TYPE_FLOAT]:
					return {"ok": false, "value": null, "error": "%s deve ser número" % key}
			"string":
				if typeof(v) not in [TYPE_STRING, TYPE_STRING_NAME]:
					return {"ok": false, "value": null, "error": "%s deve ser texto" % key}
			"boolean":
				if typeof(v) != TYPE_BOOL:
					return {"ok": false, "value": null, "error": "%s deve ser booleano" % key}
		if p.has("enum") and not (p.enum as Array).has(v):
			return {"ok": false, "value": null, "error": "%s deve ser um de %s" % [key, p.enum]}
		if p.has("minimum") and typeof(v) in [TYPE_INT, TYPE_FLOAT] and v < p.minimum:
			return {"ok": false, "value": null, "error": "%s abaixo de %s" % [key, p.minimum]}
		if p.has("maximum") and typeof(v) in [TYPE_INT, TYPE_FLOAT] and v > p.maximum:
			return {"ok": false, "value": null, "error": "%s acima de %s" % [key, p.maximum]}
		out[key] = v
	return {"ok": true, "value": out, "error": ""}


static func _defaults_of(schema: Dictionary) -> Dictionary:
	var out := {}
	var props: Dictionary = schema.get("properties", {})
	for key in props:
		var p: Dictionary = props[key]
		if p.has("default"):
			var d: Variant = p.default
			if p.get("type", "") == "integer" and typeof(d) == TYPE_FLOAT:
				d = int(d)
			out[key] = d
	return out


# --- Internos ----------------------------------------------------------------------------------

func _configure_bridge(opts: Dictionary) -> void:
	bridge.manifest = manifest
	bridge.plugin_id = StringName(manifest.get("id", ""))
	bridge.plugin_namespace = StringName(manifest.get("namespace", ""))
	var requested: Array[StringName] = []
	for c in manifest.get("capabilities", {}).get("runtime", []):
		requested.append(StringName(c))
	var granted: Array[StringName] = requested
	if opts.has("grants"):
		granted = []
		for c in opts.grants:
			granted.append(StringName(c))
	for c in requested:
		if granted.has(c):
			bridge.capabilities.append(c)
	bridge.scene_grants.assign(opts.get("scene_grants", []))
	bridge.readable.assign(opts.get("readable", []))
	bridge.writable.assign(opts.get("writable", []))
	bridge.locale = opts.get("locale", manifest.get("default_locale", "en"))
	bridge.stream_mode = opts.get("content_filter", false)
	bridge.resolution = opts.get("resolution", Vector2i(1920, 1080))
	bridge.characters = opts.get("characters", {})
	bridge.assets = opts.get("assets", {})
	bridge.hidden_assets.assign(opts.get("hidden_assets", []))
	bridge.texts = opts.get("texts", {})
	bridge.fonts = opts.get("fonts", {})
	bridge.font_sizes = opts.get("font_sizes", {})
	bridge.colors = opts.get("colors", {})
	bridge.overlay_root = opts.get("overlay_root")
	bridge.now_unix = int(opts.get("now_unix", bridge.now_unix))
	if opts.has("seed"):
		bridge.has_seed = true
		bridge.seed_value = int(opts.seed)
	_normalize_numbers(manifest)
	bridge.setup_variables(opts.get("variables", {}))
	var profile: Dictionary = opts.get("profile", {})
	if profile.has("data"):
		bridge.profile_data_value = profile.data
	for board in profile.get("records", {}):
		bridge.profile_records[StringName(board)] = profile.records[board].duplicate(true)


## O JSON do Godot lê todo número como [float]; os campos inteiros do manifesto
## que o harness usa voltam a [int].
func _normalize_numbers(m: Dictionary) -> void:
	for v in m.get("variables", []):
		if v.get("type") == "integer":
			for k in ["default"]:
				if v.has(k) and typeof(v[k]) == TYPE_FLOAT:
					v[k] = int(v[k])
			for k in ["min", "max"]:
				if v.get("constraints", {}).has(k):
					v.constraints[k] = int(v.constraints[k])
	for r in m.get("records", []):
		if r.has("keep"):
			r["keep"] = int(r.keep)


func _find_activity(activity_id: StringName) -> Dictionary:
	for a in manifest.get("activities", []):
		if a.id == String(activity_id):
			return a
	return {}


func _on_finish(status: StringName, outcome: StringName, payload: Dictionary, reason: String) -> void:
	var secs := activity_seconds()
	var res: VNActivityResult
	if status == &"failed":
		res = VNActivityResult.failure(reason, secs)
	elif not (_activity.get("outcomes", []) as Array).has(String(outcome)):
		res = VNActivityResult.failure("outcome '%s' não está em outcomes %s" % [outcome, _activity.get("outcomes", [])], secs)
	else:
		_check_payload(payload)
		res = VNActivityResult.completed(outcome, payload, secs)
	_conclude(res)


## O payload DEVERIA satisfazer o [code]result_schema[/code] (SDK §6): só avisa no log.
func _check_payload(payload: Dictionary) -> void:
	var schema: Dictionary = _activity.get("result_schema", {})
	if schema.is_empty():
		return
	var checked := validate_against(schema, payload)
	if not checked.ok:
		bridge.write_log(&"warn", "payload fora do result_schema: %s" % checked.error)


func _close(res: VNActivityResult) -> void:
	handle.close()
	last_result = res
	plugin._vn_cancel_activity(handle)
	_conclude(res)


func _conclude(res: VNActivityResult) -> void:
	last_result = res
	bridge.mode = &"story"
	bridge.stop_sounds(0.0)   # o runtime para os sons do plugin ao fim de cada atividade
	activity_finished.emit(res)
