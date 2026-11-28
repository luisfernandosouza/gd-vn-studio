extends VNRuntimePlugin
## Plugin de teste do harness: cada atividade exercita um ponto do ciclo.

var ctx: VNPluginContext
var cancelled := 0
var presses := 0
var held_at_press := false
var save_blob := {"n": 0}
var lifecycle: Array[String] = []
var heard: Array[String] = []
var loaded_from: Array = []

var _handle: VNActivityHandle
var _target := 0.0
var _elapsed := 0.0
var _ticks := 0


func _vn_init(c: VNPluginContext) -> void:
	ctx = c
	lifecycle.append("init")
	if ctx.config.listen:
		ctx.narrative.events.on("sys.*", func(name: String, _p: Dictionary, _s: String) -> void: heard.append(name))


func _vn_ready() -> void:
	lifecycle.append("ready")


func _vn_game_started(is_new_game: bool) -> void:
	lifecycle.append("started:%s" % is_new_game)


func _vn_game_ended() -> void:
	lifecycle.append("ended")


func _vn_shutdown() -> void:
	lifecycle.append("shutdown")


func _vn_start_activity(activity_id: StringName, params: Dictionary, handle: VNActivityHandle) -> void:
	_handle = handle
	match activity_id:
		&"wait":
			_target = float(params.seconds)
			_elapsed = 0.0
			_ticks = 0
			set_process(true)
		&"timer":
			await get_tree().create_timer(float(params.seconds)).timeout
			handle.complete(&"done", {"timers": true})
		&"fail":
			handle.fail("quebrou")
		&"bad":
			handle.complete(&"nope")
		_:
			pass   # never


func _process(delta: float) -> void:
	if _handle == null or not _handle.is_active() or _target <= 0.0:
		return
	_ticks += 1
	_elapsed += delta
	if _elapsed >= _target:
		var h := _handle
		_target = 0.0
		ctx.narrative.events.emit("probe.done", {"ticks": _ticks})
		h.complete(&"done", {"ticks": _ticks, "level": h.params.level, "rounds": h.params.rounds, "mode": String(h.mode)})


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed(&"vn_confirm"):
		presses += 1
		held_at_press = Input.is_action_pressed(&"vn_confirm")


func _vn_cancel_activity(handle: VNActivityHandle) -> void:
	cancelled += 1
	_target = 0.0
	assert(not handle.is_active())


func _vn_save() -> Variant:
	return save_blob


func _vn_load(data: Variant) -> void:
	loaded_from.append(data)
	save_blob = data if data != null else {"n": 0}


func _vn_migrate_save_data(data: Variant, from_version: int) -> Variant:
	data["migrated_from_%d" % from_version] = true
	return data
