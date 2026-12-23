class_name VNTestBridge
extends VNPluginBridge
## Ponte em memória do [VNTestHarness] e da [VNSandbox] (Plugin SDK §2.4, §12.1):
## uma NarrativeAPI falsa com bundle mínimo, para um plugin.
##
## Imita o que o Plugin Host do runtime faz com a ponte: capacidades
## (pedidas ∩ concedidas), variáveis com a validação do State Manager na ordem
## do RT §6.2, eventos em fila FIFO nunca reentrante (RT §7.2), pedidos de cena
## guardados, perfil e recordes (SDK §9.1), áudio e overlays. No modo livre
## (SDK §6.1) a história não muda: leituras devolvem os padrões, escritas,
## [code]emit[/code] e [code]scenes.request[/code] devolvem [code]INVALID_STATE[/code],
## e as variáveis do próprio plugin com [code]persistence: profile[/code] seguem
## lendo e gravando no perfil.
##
## Não é a implementação do runtime: o Plugin Host real tem a sua e os testes de
## conformidade a cobrem. Aqui o objetivo é um plugin rodar igual nos dois.

const FREE_PLAY := &"free_play"

# --- Configuração (o dono ajusta antes de rodar) -----------------------------

var plugin_id: StringName = &""
var plugin_namespace: StringName = &""
var manifest: Dictionary = {}
## Capacidades efetivas (pedidas ∩ concedidas).
var capabilities: Array[StringName] = []
## Ids de variáveis (ou padrões [code]global.*[/code]) que o plugin pode ler e
## escrever além das próprias; vazio = todas, desde que tenha a capacidade.
var readable: Array[String] = []
var writable: Array[String] = []
var scene_grants: Array[String] = []
var stream_mode := false
var locale := "en"
var resolution := Vector2i(1920, 1080)
var fonts: Dictionary = {}
var font_sizes: Dictionary = {}
var colors: Dictionary = {}
var characters: Dictionary = {}
var assets: Dictionary = {}                  # id → Resource
var hidden_assets: Array[String] = []        # escondidos pelo modo stream (censored.hide)
var seed_value := 0
var has_seed := false
var overlay_root: Node = null
var overlay_ok := true
var now := 0.0                               # relógio virtual, em segundos
var now_unix := 1767225600                   # data dos recordes (UTC), fixa para ser reproduzível
## Modo da atividade em curso: [code]&"story"[/code] ou [code]&"free_play"[/code].
var mode: StringName = &"story"

# --- Estado e registros --------------------------------------------------------

var definitions: Dictionary = {}             # id → definição pública
var game_values: Dictionary = {}             # variáveis de partida
var profile_values: Dictionary = {}          # variáveis com persistence: profile
var profile_data_value: Variant = null
var profile_records: Dictionary = {}         # quadro → Array[Dictionary]
var texts: Dictionary = {}                   # "<ns>:<chave>" → texto da tradução do projeto

var denied: Array[Dictionary] = []           # [{ capability, call }]
var errors: Array[Dictionary] = []           # [{ error, message }]
var logs: Array[Dictionary] = []             # [{ level, message, at }]
var events: Array[Dictionary] = []           # [{ name, payload, at, source }]
var commits: Array[Dictionary] = []          # [{ ops, expectations, ok }]
var scene_requests: Array[String] = []
var played: Array[Dictionary] = []           # [{ asset, channel, volume }]
var overlays: Array[Node] = []

var _queue: Array[Dictionary] = []
var _delivering := false
var _subscriptions: Dictionary = {}          # id → { pattern, callback }
var _next_sub := 1
var _sounds: Array[Dictionary] = []          # { playing }


# --- Montagem -------------------------------------------------------------------

## Registra as variáveis do manifesto ([code]plugin.<ns>.<key>[/code]) e as do
## projeto passadas em [param project_values] (id → valor inicial).
func setup_variables(project_values: Dictionary) -> void:
	for v in manifest.get("variables", []):
		var id := "plugin.%s.%s" % [plugin_namespace, v.key]
		var def := {"id": id, "type": v.get("type", "string"), "default": v.get("default"), "persistence": v.get("persistence", "game")}
		var cons: Dictionary = v.get("constraints", {})
		for k in cons:
			def[k] = cons[k]
		definitions[id] = def
		_store_for(id)[id] = def.default
	for id in project_values:
		var value: Variant = project_values[id]
		definitions[id] = {"id": id, "type": _type_of(value), "default": value, "persistence": "game"}
		game_values[id] = value


## Valor atual de uma variável, sem passar pelas regras do plugin.
func value_of(id: String, fallback: Variant = null) -> Variant:
	var store := _store_for(id)
	return store.get(id, fallback)


func set_value_directly(id: String, value: Variant) -> void:
	if not definitions.has(id):
		definitions[id] = {"id": id, "type": _type_of(value), "default": value, "persistence": "game"}
	var old: Variant = value_of(id)
	_store_for(id)[id] = value
	if old != value:
		state_changed.emit([{"variable": id, "old": old, "new": value}] as Array[Dictionary])


## Entrega [param name] aos assinantes, como o Event Bus faria (para testar
## [code]events.on[/code] com [code]sys.*[/code] e [code]story.*[/code]).
func deliver_event(name: String, payload: Dictionary, source: String = "sys") -> void:
	_queue.append({"name": name, "payload": payload, "at": now, "source": source})
	events.append({"name": name, "payload": payload, "at": now, "source": source})
	_flush()


func set_locale(value: String) -> void:
	locale = value
	locale_changed.emit(value)


func set_stream_mode(value: bool) -> void:
	if stream_mode == value:
		return
	stream_mode = value
	deliver_event("sys.content_filter_changed", {"enabled": value})


## Libera overlays e sons ao encerrar.
func clear() -> void:
	for node in overlays:
		if is_instance_valid(node):
			node.queue_free()
	overlays.clear()
	_subscriptions.clear()
	_queue.clear()


# --- Permissões -------------------------------------------------------------------

func has_capability(capability: StringName) -> bool:
	return capabilities.has(capability)


func can_read_variable(variable: String) -> bool:
	return _listed(readable, variable)


func can_emit(event_name: String) -> bool:
	for e in manifest.get("events", {}).get("emits", []):
		if e.name == event_name:
			return true
	return false


func can_subscribe(pattern: String) -> bool:
	var declared: Array = manifest.get("events", {}).get("subscribes", [])
	return declared.any(func(d): return d == pattern or (String(d).ends_with("*") and pattern.begins_with(String(d).left(-1))))


func can_request_scene(scene_id: String) -> bool:
	return scene_grants.has(scene_id)


func permission_denied(capability: StringName, call: String) -> void:
	denied.append({"capability": capability, "call": call})
	write_log(&"warn", "permissão negada: %s requer %s" % [call, capability])


func report_error(error: StringName, message: String) -> void:
	errors.append({"error": error, "message": message})
	write_log(&"error", "%s: %s" % [error, message])


func write_log(level: StringName, message: String) -> void:
	logs.append({"level": level, "message": message, "at": now})
	log_written.emit(level, message)


signal log_written(level: StringName, message: String)
signal event_emitted(name: String, payload: Dictionary)
signal record_submitted(board: StringName, position: int)


# --- Variáveis ----------------------------------------------------------------------

func variable_exists(variable: String) -> bool:
	return definitions.has(variable)


func read_value(variable: String, fallback: Variant = null) -> Variant:
	if not definitions.has(variable):
		return fallback
	var def: Dictionary = definitions[variable]
	if mode == FREE_PLAY and not _is_own_profile_variable(variable):
		return def.get("default", fallback)   # a história não aparece no modo livre
	return value_of(variable, fallback)


func get_definition(variable: String) -> Dictionary:
	if not definitions.has(variable):
		return {}
	var def: Dictionary = definitions[variable].duplicate(true)
	def.erase("value")
	return def


func commit(ops: Array[Dictionary], expectations: Array[Dictionary]) -> VNResult:
	var result := _commit(ops, expectations)
	commits.append({"ops": ops, "expectations": expectations, "ok": result.ok})
	return result


func _commit(ops: Array[Dictionary], expectations: Array[Dictionary]) -> VNResult:
	# 2: o modo livre não deixa a história mudar (SDK §6.1); só o perfil do plugin.
	if mode == FREE_PLAY:
		for op in ops:
			if not _is_own_profile_variable(op.variable):
				return VNResult.failure(VNRuntimeSDK.INVALID_STATE, "modo livre: a história não muda (%s)" % op.variable)
	var work_game := game_values.duplicate(true)
	var work_profile := profile_values.duplicate(true)
	var changes: Array[Dictionary] = []
	for op in ops:
		var id: String = op.variable
		if not definitions.has(id):
			return VNResult.failure(VNRuntimeSDK.VARIABLE_NOT_FOUND, id)
		if id.begins_with("sys."):
			return VNResult.failure(VNRuntimeSDK.READ_ONLY, id)
		if not VNRuntimeSDK.is_own_variable(id, plugin_namespace):
			if not has_capability(VNRuntimeSDK.CAP_VARIABLES_WRITE) or not _listed(writable, id):
				return VNResult.failure(VNRuntimeSDK.PERMISSION_DENIED, id)
		var def: Dictionary = definitions[id]
		var store: Dictionary = work_profile if def.get("persistence", "game") == "profile" else work_game
		var old: Variant = store.get(id)
		var applied := _apply_op(def, op, old)
		if applied.error != null:
			return applied.error
		store[id] = applied.value
		changes.append({"variable": id, "old": old, "new": applied.value})
	for e in expectations:
		if value_of(e.variable) != e.value:   # confere o estado de antes da transação
			return VNResult.failure(VNRuntimeSDK.CONFLICT, e.variable)
	game_values = work_game
	profile_values = work_profile
	if not changes.is_empty():
		state_changed.emit(changes)
	return VNResult.success(changes)


## Aplica uma operação (RT §6.2, verificações 7 a 9). Devolve
## [code]{ error: VNResult (null se ok), value }[/code].
func _apply_op(def: Dictionary, op: Dictionary, old: Variant) -> Dictionary:
	var type: String = def.type
	var value: Variant = op.get("value")
	var next: Variant = old
	match op.op:
		&"set":
			next = value
		&"add", &"subtract":
			if type not in ["integer", "number"] or typeof(value) not in [TYPE_INT, TYPE_FLOAT]:
				return _fail(VNRuntimeSDK.TYPE_MISMATCH, "%s em %s" % [op.op, def.id])
			next = old + value if op.op == &"add" else old - value
		&"toggle":
			if type != "boolean":
				return _fail(VNRuntimeSDK.TYPE_MISMATCH, "toggle em %s" % def.id)
			next = not old
		&"reset":
			next = def.get("default")
		_:
			return _fail(VNRuntimeSDK.INVALID_STATE, "operação desconhecida: %s" % op.op)
	match type:
		"integer":
			if typeof(next) == TYPE_FLOAT:
				if not is_finite(next) or absf(next) > VNRuntimeSDK.MAX_SAFE_INTEGER:
					return _fail(VNRuntimeSDK.OUT_OF_RANGE, def.id)
				next = int(next)   # trunca em direção a zero (DM §6.2)
			elif typeof(next) != TYPE_INT:
				return _fail(VNRuntimeSDK.TYPE_MISMATCH, def.id)
			elif absi(next) > VNRuntimeSDK.MAX_SAFE_INTEGER:
				return _fail(VNRuntimeSDK.OUT_OF_RANGE, def.id)
		"number":
			if typeof(next) not in [TYPE_INT, TYPE_FLOAT]:
				return _fail(VNRuntimeSDK.TYPE_MISMATCH, def.id)
			next = float(next)
			if not is_finite(next):
				return _fail(VNRuntimeSDK.OUT_OF_RANGE, def.id)
		"boolean":
			if typeof(next) != TYPE_BOOL:
				return _fail(VNRuntimeSDK.TYPE_MISMATCH, def.id)
		"string", "enum":
			if typeof(next) != TYPE_STRING:
				return _fail(VNRuntimeSDK.TYPE_MISMATCH, def.id)
	var reject: bool = def.get("on_overflow", "clamp") == "reject"
	if type in ["integer", "number"]:
		if def.has("min") and next < def.min:
			if reject:
				return _fail(VNRuntimeSDK.CONSTRAINT_VIOLATION, "%s < min" % def.id)
			next = type_convert(def.min, TYPE_INT if type == "integer" else TYPE_FLOAT)
		if def.has("max") and next > def.max:
			if reject:
				return _fail(VNRuntimeSDK.CONSTRAINT_VIOLATION, "%s > max" % def.id)
			next = type_convert(def.max, TYPE_INT if type == "integer" else TYPE_FLOAT)
	elif type == "string" and def.has("max_length") and String(next).length() > int(def.max_length):
		if reject:
			return _fail(VNRuntimeSDK.CONSTRAINT_VIOLATION, "%s > max_length" % def.id)
		next = String(next).substr(0, int(def.max_length))
	if def.has("values") and not (def.values as Array).has(next):
		return _fail(VNRuntimeSDK.CONSTRAINT_VIOLATION, "%s fora de values" % def.id)
	return {"error": null, "value": next}


# --- Eventos ---------------------------------------------------------------------------

func emit_event(name: String, payload: Dictionary) -> VNResult:
	if mode == FREE_PLAY:
		write_log(&"info", "modo livre: evento %s só registrado no log" % name)
		return VNResult.failure(VNRuntimeSDK.INVALID_STATE, "modo livre: a história não recebe eventos")
	var entry := {"name": name, "payload": payload, "at": now, "source": String(plugin_id)}
	events.append(entry)
	_queue.append(entry)
	event_emitted.emit(name, payload)
	_flush()
	return VNResult.success()


func subscribe(pattern: String, callback: Callable) -> int:
	var id := _next_sub
	_next_sub += 1
	_subscriptions[id] = {"pattern": pattern, "callback": callback}
	return id


func unsubscribe(subscription_id: int) -> void:
	_subscriptions.erase(subscription_id)


## FIFO e nunca reentrante: um emit feito dentro de um ouvinte entra no fim da fila.
func _flush() -> void:
	if _delivering:
		return
	_delivering = true
	while not _queue.is_empty():
		var e: Dictionary = _queue.pop_front()
		for id in _subscriptions.keys():
			var s: Variant = _subscriptions.get(id)
			if s != null and VNRuntimeSDK.event_matches(s.pattern, e.name) and s.callback.is_valid():
				s.callback.call(e.name, e.payload, e.source)
	_delivering = false


# --- Cenas --------------------------------------------------------------------------------

func request_scene(scene_id: String) -> VNResult:
	if mode == FREE_PLAY:
		return VNResult.failure(VNRuntimeSDK.INVALID_STATE, "modo livre: a história não muda")
	scene_requests.append(scene_id)
	return VNResult.success()


# --- Idioma, aparência e modo stream ---------------------------------------------------

func get_locale() -> String:
	return locale


func lookup_text(plugin_ns: StringName, key: String) -> String:
	var from_project: String = texts.get("%s:%s" % [plugin_ns, key], "")
	if not from_project.is_empty():
		return from_project
	var table: Dictionary = manifest.get("plugin_locales", {})
	for code in [locale, manifest.get("default_locale", "en")]:
		var entry: Dictionary = table.get(code, {})
		if entry.has(key):
			return String(entry[key])
	return ""


func content_filter_enabled() -> bool:
	return stream_mode


func theme_resolution() -> Vector2i:
	return resolution


func theme_font(role: StringName) -> Font:
	return fonts.get(role, ThemeDB.fallback_font)


func theme_font_size(role: StringName) -> int:
	return font_sizes.get(role, 16)


func theme_color(role: StringName) -> Color:
	return colors.get(role, Color.WHITE)


# --- RNG -------------------------------------------------------------------------------------

func create_rng(plugin_ns: StringName) -> VNRandom:
	return stream(&"plugin:%s" % plugin_ns)


## Fluxo nomeado: com [code]seed[/code], o mesmo nome dá sempre a mesma sequência, e
## nomes diferentes dão fluxos independentes (como [code]ctx.rng[/code] e [code]handle.rng[/code]).
func stream(label: StringName) -> VNRandom:
	if not has_seed:
		return VNRandom.new()
	var rng := RandomNumberGenerator.new()
	rng.seed = hash("%d/%s" % [seed_value, label])
	return VNRandom.new(rng)


# --- Personagens, assets, áudio e overlays ---------------------------------------------

func character_data(character_id: String) -> Dictionary:
	return characters.get(character_id, {})


func character_ids() -> PackedStringArray:
	return PackedStringArray(characters.keys())


func is_author_chosen_asset(_asset_id: String) -> bool:
	return false


func load_asset(asset_id: String) -> Resource:
	if stream_mode and hidden_assets.has(asset_id):
		return null
	return assets.get(asset_id)


func play_sound(asset: String, channel: StringName, volume: float) -> VNSound:
	if stream_mode and hidden_assets.has(asset):
		return null
	played.append({"asset": asset, "channel": channel, "volume": volume})
	var state := {"playing": true}
	_sounds.append(state)
	return VNSound.create(func(_fade: float) -> void: state.playing = false, func() -> bool: return state.playing)


func stop_sounds(_fade: float) -> void:
	for s in _sounds:
		s.playing = false


func add_overlay(node: Node) -> bool:
	if not overlay_ok or overlay_root == null or not is_instance_valid(overlay_root):
		return false
	overlay_root.add_child(node)
	overlays.append(node)
	return true


func remove_overlay(node: Node) -> void:
	overlays.erase(node)
	if is_instance_valid(node) and node.get_parent() != null:
		node.get_parent().remove_child(node)


# --- Perfil e recordes (SDK §9.1) ----------------------------------------------------------

func profile_get_data() -> Variant:
	return profile_data_value


func profile_set_data(data: Variant) -> VNResult:
	profile_data_value = data
	return VNResult.success()


func profile_submit_record(board: StringName, score: float, meta: Dictionary) -> int:
	var def := _board(board)
	if def.is_empty():
		write_log(&"error", "quadro de recordes desconhecido: %s" % board)
		return 0
	var list: Array = profile_records.get(board, [])
	var descending: bool = def.get("order", "desc") == "desc"
	var pos := 0
	for r in list:   # empate fica com a marca mais antiga: a nova entra depois das iguais
		if (r.score >= score) if descending else (r.score <= score):
			pos += 1
		else:
			break
	if pos >= int(def.get("keep", 10)):
		return 0
	var at := Time.get_datetime_string_from_unix_time(now_unix + int(now), false) + "Z"
	list.insert(pos, {"score": score, "at": at, "meta": meta})
	while list.size() > int(def.get("keep", 10)):
		list.pop_back()
	profile_records[board] = list
	record_submitted.emit(board, pos + 1)
	return pos + 1


func profile_get_records(board: StringName) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for r in profile_records.get(board, []):
		out.append(r.duplicate(true))
	return out


# --- Internos ----------------------------------------------------------------------------------

func _board(board: StringName) -> Dictionary:
	for r in manifest.get("records", []):
		if r.id == String(board):
			return r
	return {}


static func _fail(code: StringName, message: String) -> Dictionary:
	return {"error": VNResult.failure(code, message), "value": null}


func _store_for(id: String) -> Dictionary:
	var def: Dictionary = definitions.get(id, {})
	return profile_values if def.get("persistence", "game") == "profile" else game_values


func _is_own_profile_variable(id: String) -> bool:
	return VNRuntimeSDK.is_own_variable(id, plugin_namespace) and definitions.get(id, {}).get("persistence", "game") == "profile"


func _listed(list: Array[String], id: String) -> bool:
	if list.is_empty():
		return true
	for p in list:
		if p == id or (p.ends_with("*") and id.begins_with(p.trim_suffix("*"))):
			return true
	return false


static func _type_of(value: Variant) -> String:
	match typeof(value):
		TYPE_INT: return "integer"
		TYPE_FLOAT: return "number"
		TYPE_BOOL: return "boolean"
		_: return "string"
