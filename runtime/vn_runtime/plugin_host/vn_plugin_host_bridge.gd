extends RefCounted
## A ponte de um plugin ([code]VNPluginBridge[/code] do Runtime SDK, M3-02)
## sobre os módulos do M0-07: permissões no Plugin Host, escrita e leitura no
## State Manager com [method VNStateManager.plugin_caller], eventos no Event
## Bus com o id do plugin como [code]source[/code] e o namespace como dono,
## pedidos de cena no [method VNSceneScheduler.request].
##
## Tem os mesmos métodos e o mesmo sinal da [code]VNPluginBridge[/code], mas não
## a estende: o addon não está no repositório do runtime (é copiado no build e
## no export, sem o seu [code]vn_result.gd[/code]). Por isso o Plugin Host monta um adaptador que estende
## [code]VNPluginBridge[/code] e repassa cada chamada para cá, só quando a
## classe existe no projeto ([method VNPluginHostImpl.make_sdk_bridge]).
##
## Sem [code]class_name[/code]: carregado por [code]preload[/code] no Plugin Host.

signal state_changed(changes: Array[Dictionary])
## Um asset que [method load_asset] ainda não tinha devolvido chegou (painel do
## Studio, assets em modo URL; issue #285). Vale também para um asset trocado.
signal asset_ready(asset_id: String)

var _host_ref: WeakRef
var _ns: StringName


func _init(host: VNPluginHost, plugin_namespace: StringName) -> void:
	_host_ref = weakref(host)
	_ns = plugin_namespace
	var m := _modules()
	if m != null and m.state != null:
		m.state.state_changed.connect(_on_state_changed)
	if m != null and m.assets != null:
		m.assets.asset_ready.connect(_on_asset_ready)
		m.assets.asset_changed.connect(_on_asset_ready)


func _host() -> VNPluginHost:
	return _host_ref.get_ref() as VNPluginHost


func _modules() -> VNModules:
	var h := _host()
	return null if h == null else h.modules()


func _caller() -> StringName:
	return VNStateManager.plugin_caller(_ns)


func _on_state_changed(changes: Array[Dictionary]) -> void:
	state_changed.emit(changes)


func _on_asset_ready(asset_id: String) -> void:
	asset_ready.emit(asset_id)


# --- Permissões --------------------------------------------------------------

func has_capability(capability: StringName) -> bool:
	var h := _host()
	return h != null and h.has_capability(_ns, capability)


func can_read_variable(variable: String) -> bool:
	var h := _host()
	return h != null and h.can_read_variable(_ns, variable)


func can_emit(event_name: String) -> bool:
	var h := _host()
	return h != null and h.can_emit(_ns, event_name)


## [code]events.subscribes[/code] do manifesto limita o que o plugin escuta fora do próprio namespace (Plugin SDK §7).
func can_subscribe(pattern: String) -> bool:
	var h := _host()
	return h != null and h.can_subscribe(_ns, pattern)


func can_request_scene(scene_id: String) -> bool:
	var h := _host()
	return h != null and h.can_request_scene(_ns, scene_id)


func permission_denied(capability: StringName, call: String) -> void:
	var h := _host()
	if h != null and h.has_method(&"deny"):
		h.deny(_ns, capability, call)


func report_error(error: StringName, message: String) -> void:
	var h := _host()
	if h == null:
		return
	if OS.get_thread_caller_id() == OS.get_main_thread_id():
		h.report_error(_ns, "%s: %s" % [error, message])
	else:
		h.report_error.call_deferred(_ns, "%s: %s" % [error, message])


func write_log(level: StringName, message: String) -> void:
	var line := "[vn_plugin %s] %s: %s" % [_ns, level, message]
	if level in [&"warn", &"error"]:
		push_warning(line)
	else:
		print(line)


# --- Variáveis ---------------------------------------------------------------

func variable_exists(variable: String) -> bool:
	var m := _modules()
	return m != null and m.variables != null and m.variables.has(variable)


func read_value(variable: String, fallback: Variant = null) -> Variant:
	var m := _modules()
	if m == null or m.state == null:
		return fallback
	return m.state.read_value(variable, fallback, _caller())


## Definição pública (Plugin SDK §5.3): sem [code]access[/code] nem valores.
func get_definition(variable: String) -> Dictionary:
	var m := _modules()
	if m == null or m.variables == null or not m.variables.has(variable):
		return {}
	var def := m.variables.get_definition(variable)
	var out := {"id": variable}
	for key in ["type", "default", "min", "max", "values", "max_length", "persistence"]:
		if def.has(key):
			out[key] = def[key]
	return out


func commit(ops: Array[Dictionary], expectations: Array[Dictionary]) -> VNResult:
	var m := _modules()
	if m == null or m.state == null:
		return VNResult.failure(VNErrors.INVALID_STATE, "sem jogo")
	var tx := m.state.begin_transaction(_caller())
	for op in ops:
		tx.effect(op)
	for e in expectations:
		tx.expect(String(e.get("variable", "")), e.get("value"))
	var result := tx.commit()
	if not result.ok and result.error == VNErrors.WRONG_THREAD:
		report_error(VNErrors.WRONG_THREAD, "commit fora da thread principal")
	return result


# --- Eventos -----------------------------------------------------------------

func emit_event(event_name: String, payload: Dictionary) -> VNResult:
	var m := _modules()
	var h := _host()
	if m == null or m.events == null or h == null:
		return VNResult.failure(VNErrors.INVALID_STATE, "sem jogo")
	var id := String(_ns)
	if h.has_method(&"plugin_id"):
		id = h.plugin_id(_ns)
	return m.events.emit(event_name, payload, id)


func subscribe(pattern: String, callback: Callable) -> int:
	var m := _modules()
	var h := _host()
	if m == null or m.events == null or _refused():
		return 0
	var id := m.events.on(pattern, callback, _ns)
	_subs.append({"id": id, "token": _activity_token()})
	return id


func unsubscribe(subscription_id: int) -> void:
	var m := _modules()
	if m != null and m.events != null:
		m.events.off(subscription_id)
	_subs = _subs.filter(func(i): return i.id != subscription_id)


# --- Cenas -------------------------------------------------------------------

func request_scene(scene_id: String) -> VNResult:
	var m := _modules()
	if m == null or m.scheduler == null:
		return VNResult.failure(VNErrors.INVALID_STATE, "sem jogo")
	return m.scheduler.request(scene_id, _ns)


# --- Perfil e recordes (Plugin SDK §9.1) ---------------------------------------
# As fachadas do SDK já conferiram thread, capacidade e tamanho; aqui só se grava em
# [code]profile.json → plugins.<namespace>[/code] pelo Save Manager.

func profile_get_data() -> Variant:
	var m := _modules()
	if m == null or m.saves == null or _profile_held():
		return null
	return m.saves.get_plugin_profile_data(_ns)


func profile_set_data(data: Variant) -> VNResult:
	var m := _modules()
	if m == null or m.saves == null:
		return VNResult.failure(VNErrors.INVALID_STATE, "perfil indisponível")
	if _profile_held():
		return VNResult.failure(VNErrors.INVALID_STATE, "o dado do perfil não pôde ser migrado e está preservado")
	return m.saves.set_plugin_profile_data(_ns, data)


func _profile_held() -> bool:
	var h := _host()
	return h != null and h.is_profile_held(_ns)


## Posição alcançada (1…keep) ou 0. Quadro que o manifesto não declara é recusado com erro no log.
## No modo livre a posição vai para [code]sys.ui.last_record_rank[/code] (SDK §6.1).
func profile_submit_record(board: StringName, score: float, meta: Dictionary) -> int:
	var m := _modules()
	if m == null or m.saves == null:
		return 0
	if not m.saves.has_record_board(_ns, board):
		write_log(&"error", "profile.submit_record: quadro '%s' não declarado no manifesto" % board)
		return 0
	var rank := m.saves.submit_record(_ns, board, score, meta)
	var h := _host()
	if h != null and m.state != null and m.variables != null and m.variables.has("sys.ui.last_record_rank"):
		var act: Dictionary = h.current_activity()
		if act.get("mode") == VNPluginHost.MODE_FREE_PLAY and String(act.get("activity", "")).begins_with("%s." % _ns):
			m.state.set_system_value("sys.ui.last_record_rank", rank)
	return rank


func profile_get_records(board: StringName) -> Array[Dictionary]:
	var m := _modules()
	if m == null or m.saves == null:
		return []
	return m.saves.get_records(_ns, board)



# --- Serviços do runtime (Plugin SDK §5.6 e §5.7; M2-16) ----------------------------
# O adaptador do Plugin Host (VNPluginBridge) monta VNSound e VNRandom; aqui só entram
# dados e nós do runtime, para este arquivo não depender do addon.

# Posse do que o plugin cria (PLG-09, PLG-12). Cada item leva o token da atividade em que nasceu, ou -1 se
# nasceu fora de atividade: o da atividade sai quando ela termina, o resto quando o plugin sai.
var _disposed := false
var _overlays: Array[Dictionary] = []  # [{ node, token }]
var _sounds: Array[Dictionary] = []    # [{ player, token }]
var _subs: Array[Dictionary] = []      # [{ id, token }]


func _activity_token() -> int:
	var h := _host()
	return -1 if h == null or not h.has_method(&"activity_token_of") else int(h.call(&"activity_token_of", _ns))


## Libera o que a atividade [param token] criou. Numa atividade concluída os sons terminam de tocar
## ([param keep_sounds]): os do plugin são todos avulsos, sem laço.
func release_activity(token: int, keep_sounds: bool) -> void:
	_release(func(item: Dictionary) -> bool: return item.token == token, keep_sounds)


## Libera tudo o que o plugin criou (faulted, falha de carga, shutdown) e aposenta a ponte: ela deixa de
## ouvir o runtime e recusa criar telas, sons e assinaturas.
func release_all() -> void:
	_release(func(_item: Dictionary) -> bool: return true, false)
	_disposed = true
	var m := _modules()
	if m != null:
		if m.state != null and m.state.state_changed.is_connected(_on_state_changed):
			m.state.state_changed.disconnect(_on_state_changed)
		if m.assets != null:
			for sig: Signal in [m.assets.asset_ready, m.assets.asset_changed]:
				if sig.is_connected(_on_asset_ready):
					sig.disconnect(_on_asset_ready)
	# o adaptador segura a ponte e os ouvintes dela seguram o adaptador: sem soltar, nenhum dos dois é liberado
	for sig: Signal in [state_changed, asset_ready]:
		for c in sig.get_connections():
			sig.disconnect(c.callable)


func _refused() -> bool:
	var h := _host()
	return _disposed or h == null or h.is_faulted(_ns)


func _release(mine: Callable, keep_sounds: bool) -> void:
	for item in _overlays.filter(mine):
		var node: Variant = item.node
		if is_instance_valid(node):
			remove_overlay(node)
			node.queue_free()
	_overlays = _overlays.filter(func(i): return not mine.call(i) and is_instance_valid(i.node))
	var kept: Array[Dictionary] = []
	for item in _sounds:
		var p: Variant = item.player
		if not is_instance_valid(p):
			continue
		if mine.call(item) and not keep_sounds:
			_stop(p)
		else:
			kept.append(item)
	_sounds = kept
	var m := _modules()
	for item in _subs.filter(mine):
		if m != null and m.events != null:
			m.events.off(item.id)
	_subs = _subs.filter(func(i): return not mine.call(i))


func stop_sound(p: AudioStreamPlayer, fade: float) -> void:
	_stop(p, fade)


static func _stop(p: AudioStreamPlayer, fade: float = 0.0) -> void:
	var channel := p.get_parent()
	if channel is VNAudioChannel:
		(channel as VNAudioChannel).stop_sound(p, fade)
	else:
		p.stop()


## O som ainda toca, está em pausa ou espera o arquivo (painel do Preview).
static func is_sound_alive(p: AudioStreamPlayer) -> bool:
	if p.get_parent() is VNAudioChannel:
		return (p.get_parent() as VNAudioChannel).has_sound(p)
	return p.playing or p.stream_paused


## Pausa os sons do plugin junto com o minijogo.
func set_sounds_paused(paused: bool) -> void:
	for item in _sounds:
		if is_instance_valid(item.player):
			item.player.stream_paused = paused


func get_locale() -> String:
	var m := _modules()
	return "en" if m == null or m.ui == null or not m.ui.has_method("current_locale") else String(m.ui.call("current_locale"))


## Texto-fonte de uma chave runtime/ do plugin (SDK §5.7): tradução do projeto
## (plugin/<namespace>/runtime/… em locales/), plugin_locales[idioma], plugin_locales[default_locale].
func lookup_text(plugin_namespace: StringName, key: String) -> String:
	var m := _modules()
	if m != null and m.ui != null and m.ui.has_method("locale_strings"):
		var strings: Dictionary = m.ui.call("locale_strings")
		var path := "plugin/%s/%s" % [plugin_namespace, key]
		if strings.has(path):
			return String(strings[path])
	var h := _host()
	if h == null:
		return ""
	var manifest: Dictionary = h.manifest(plugin_namespace)
	var table: Dictionary = manifest.get("plugin_locales", {})
	for code in [get_locale(), manifest.get("default_locale", "en")]:
		var entry: Variant = table.get(code)
		if entry is Dictionary and entry.has(key):
			return String(entry[key])
	return ""


func format_text(template: String, args: Dictionary) -> String:
	var f := VNTextFormatter.new()
	f.locale = get_locale()
	var m := _modules()
	if m != null and m.ui != null and m.ui.has_method("project_settings"):
		f.number_formats = m.ui.call("project_settings").get("number_formats", {})
	return f.interpolate_args(template, args)


func content_filter_enabled() -> bool:
	var m := _modules()
	return m != null and m.audio != null and m.audio.has_method("is_content_filter_enabled") and bool(m.audio.call("is_content_filter_enabled"))


func theme_resolution() -> Vector2i:
	var m := _modules()
	if m != null and m.ui != null and m.ui.has_method("project_settings"):
		var res: Variant = m.ui.call("project_settings").get("resolution", [1920, 1080])
		if res is Array and res.size() == 2:
			return Vector2i(int(res[0]), int(res[1]))
	return Vector2i(1920, 1080)


func _theme() -> VNUITheme:
	var m := _modules()
	if m == null or m.ui == null or not m.ui.has_method("theme_model"):
		return null
	return m.ui.call("theme_model")


## [param role]: dialogue, name ou ui.
func theme_font(role: StringName) -> Font:
	var t := _theme()
	if t == null:
		return ThemeDB.fallback_font
	var id: Variant = t.data.get("fonts", {}).get(String(role), "")
	var f := t.font_for({"font": id}) if id is String and not id.is_empty() else t.font_for({})
	return f if f != null else ThemeDB.fallback_font


func theme_font_size(role: StringName) -> int:
	var t := _theme()
	if t == null:
		return 16
	return t.font_size_of({}, "dialogue" if role == &"dialogue" else "ui")


## [param role]: text, accent, panel ou disabled.
func theme_color(role: StringName) -> Color:
	var t := _theme()
	if t == null:
		return Color.WHITE
	return VNUITheme.color_of(t.data.get("colors", {}).get(String(role)), Color.WHITE)


## A fonte do [code]ctx.rng[/code] do plugin. Busca o fluxo atual a cada sorteio: o contexto é criado na carga do
## plugin, e um jogo novo ou um save carregado trocam os fluxos do VNGameRng.
func rng_source(plugin_namespace: StringName) -> Object:
	var m := _modules()
	return null if m == null else _PluginRng.new(m.rng, String(plugin_namespace))


class _PluginRng extends RefCounted:
	var _rng: VNGameRng
	var _ns: String

	func _init(rng: VNGameRng, ns: String) -> void:
		_rng = rng
		_ns = ns

	func random_int(from: int, to: int) -> int:
		return _rng.plugin_stream(_ns).random_int(from, to)

	func unit() -> float:
		return _rng.plugin_stream(_ns).unit()


func character_data(character_id: String) -> Dictionary:
	var c := _characters()
	for id in c:
		var d: Dictionary = c[id]
		if id == character_id or d.get("key", "") == character_id:
			return {"id": d.get("key", id), "name": d.get("name", ""), "color": d.get("color", ""),
				"expressions": Array(d.get("expressions", {}).keys())}
	return {}


func character_ids() -> PackedStringArray:
	var out := PackedStringArray()
	for id in _characters():
		out.append(String(_characters()[id].get("key", id)))
	return out


func _characters() -> Dictionary:
	var h := _host()
	return {} if h == null or not h.has_method("bundle") else h.call("bundle").get("characters", {})


## O asset está na config do plugin (campo vn-asset, escolhido pelo autor): SDK §4.4.
func is_author_chosen_asset(asset_id: String) -> bool:
	var h := _host()
	return h != null and asset_id != "" and h.has_method("plugin_config") and _contains_string(h.call("plugin_config", _ns), asset_id)


static func _contains_string(v: Variant, s: String) -> bool:
	if v is String:
		return v == s
	if v is Dictionary:
		for k in v:
			if _contains_string(v[k], s):
				return true
	elif v is Array:
		for x in v:
			if _contains_string(x, s):
				return true
	return false


## Asset do projeto já pelo filtro do modo stream (VNAssets); [code]null[/code] se oculto ou inexistente.
func load_asset(asset_id: String) -> Resource:
	var m := _modules()
	return null if m == null or m.assets == null else m.assets.load_asset(asset_id)


## Toca o som no Audio Manager; o player (ou [code]null[/code]) vai para o adaptador montar o [code]VNSound[/code].
func play_sound_player(asset: String, channel: StringName, volume: float) -> AudioStreamPlayer:
	var m := _modules()
	if m == null or m.audio == null or _refused():
		return null
	var p := m.audio.play(asset, channel, volume)
	if p != null:
		_sounds = _sounds.filter(func(i): return is_instance_valid(i.player) and is_sound_alive(i.player))
		_sounds.append({"player": p, "token": _activity_token()})
	return p


func stop_sounds(fade: float) -> void:
	for item in _sounds:
		if is_instance_valid(item.player):
			_stop(item.player, fade)
	_sounds.clear()


func add_overlay(node: Node) -> bool:
	var m := _modules()
	if m == null or m.stage == null or _refused():
		return false
	var layer: CanvasLayer = null
	var host := _host()
	if host != null and host.has_method(&"free_play_layer"):
		layer = host.call(&"free_play_layer", _ns)
	if layer == null:
		layer = m.stage.get_layer(VNLayers.PLUGIN_OVERLAYS)
	if layer == null:
		return false
	layer.add_child(node)
	if not _host().has_capability(_ns, &"input.capture"):
		_ignore_input(node)
	_overlays.append({"node": node, "token": _activity_token()})
	return true


## Sem [code]input.capture[/code] o overlay só desenha: o mouse atravessa, ele não recebe foco nem
## [code]_input[/code] (Plugin SDK §4.2). Vale também para o que o plugin puser dentro dele depois.
func _ignore_input(node: Node) -> void:
	if node is Control:
		(node as Control).mouse_filter = Control.MOUSE_FILTER_IGNORE
		(node as Control).focus_mode = Control.FOCUS_NONE
	if node is BaseButton:
		(node as BaseButton).shortcut = null
	if node is CollisionObject2D:
		(node as CollisionObject2D).input_pickable = false
	if node is CollisionObject3D:
		(node as CollisionObject3D).input_ray_pickable = false
	if not node.is_node_ready():
		node.ready.connect(_ignore_input.bind(node), CONNECT_ONE_SHOT)
	node.set_process_input(false)
	node.set_process_shortcut_input(false)
	node.set_process_unhandled_input(false)
	node.set_process_unhandled_key_input(false)
	if not node.child_entered_tree.is_connected(_ignore_input):
		node.child_entered_tree.connect(_ignore_input, CONNECT_DEFERRED)
	for child in node.get_children():
		_ignore_input(child)


func remove_overlay(node: Node) -> void:
	if is_instance_valid(node) and node.get_parent() != null:
		node.get_parent().remove_child(node)
