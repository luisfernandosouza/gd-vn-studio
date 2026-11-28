class_name VNSandbox
extends Control
## Cena de desenvolvimento do plugin (Plugin SDK §2.4): carrega o plugin sobre a
## mesma NarrativeAPI em memória do [VNTestHarness], mas com renderização, input e
## relógio reais, para iterar com F5 e breakpoints sem abrir o Studio.
##
## Mostra o minijogo à esquerda e, à direita, um painel com o formulário dos
## [code]params[/code] (gerado do [code]params_schema[/code]), as variáveis, os
## eventos emitidos, os logs e os botões Iniciar, Pular e Reiniciar.
##
## Uso: [code]sandbox/sandbox.tscn[/code] com um [Control] raiz que tem este script e
## [member manifest_path] apontando para o [code]plugin.json[/code] do plugin. O
## [code]vnplugin create[/code] gera a cena pronta.
##
## O botão Pular segue o runtime (SDK §6): só aparece como ativo se a atividade é
## [code]skippable[/code], fecha o handle e usa o [code]default_outcome[/code].

@export_file("plugin.json") var manifest_path := ""
## Atividade selecionada ao abrir (vazio: a primeira do manifesto).
@export var activity_id := ""
## Opções do harness (seed, config, variables, locale…), como em [method VNTestHarness._init].
@export var options: Dictionary = {}

var session: VNPluginSession

var _stage: Control
var _activity_pick: OptionButton
var _mode_pick: OptionButton
var _form: VBoxContainer
var _inputs: Dictionary = {}                 # propriedade → Control
var _start_btn: Button
var _skip_btn: Button
var _restart_btn: Button
var _filter_check: CheckBox
var _status: Label
var _vars_label: RichTextLabel
var _events_label: RichTextLabel
var _logs_label: RichTextLabel
var _last_params: Dictionary = {}
var _last_mode: StringName = &"story"


func _ready() -> void:
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	for action in VNTestHarness.VN_ACTIONS:
		if not InputMap.has_action(action):
			InputMap.add_action(action)
	_build_ui()
	_load_session()


func _exit_tree() -> void:
	session = null   # libera o plugin (VNPluginSession._notification)


func _build_ui() -> void:
	var split := HSplitContainer.new()
	split.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(split)
	_stage = Control.new()
	_stage.name = "Stage"
	_stage.custom_minimum_size = Vector2(640, 360)
	_stage.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_stage.clip_contents = true
	split.add_child(_stage)
	var scroll := ScrollContainer.new()
	scroll.custom_minimum_size = Vector2(360, 0)
	split.add_child(scroll)
	var panel := VBoxContainer.new()
	panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(panel)

	_status = Label.new()
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	panel.add_child(_status)
	_activity_pick = OptionButton.new()
	_activity_pick.focus_mode = Control.FOCUS_NONE
	_activity_pick.item_selected.connect(func(_i: int) -> void: _rebuild_form())
	panel.add_child(_activity_pick)
	_mode_pick = OptionButton.new()
	_mode_pick.focus_mode = Control.FOCUS_NONE
	_mode_pick.add_item("story")
	_mode_pick.add_item("free_play")
	panel.add_child(_mode_pick)
	_form = VBoxContainer.new()
	panel.add_child(_form)
	var buttons := HBoxContainer.new()
	panel.add_child(buttons)
	_start_btn = _button("Iniciar", buttons, _on_start)
	_skip_btn = _button("Pular", buttons, _on_skip)
	_restart_btn = _button("Reiniciar", buttons, _on_restart)
	_filter_check = CheckBox.new()
	_filter_check.text = "Modo stream (content_filter)"
	_filter_check.focus_mode = Control.FOCUS_NONE
	_filter_check.toggled.connect(func(on: bool) -> void:
		if session != null:
			session.bridge.set_stream_mode(on))
	panel.add_child(_filter_check)
	_vars_label = _section(panel, "Variáveis")
	_events_label = _section(panel, "Eventos emitidos")
	_logs_label = _section(panel, "Logs")


func _button(text: String, parent: Node, handler: Callable) -> Button:
	var b := Button.new()
	b.text = text
	b.focus_mode = Control.FOCUS_NONE   # Espaço e Enter pertencem ao minijogo, não ao painel
	b.pressed.connect(handler)
	parent.add_child(b)
	return b


func _section(parent: Node, title: String) -> RichTextLabel:
	var h := Label.new()
	h.text = title
	h.add_theme_color_override("font_color", Color(0.7, 0.8, 1.0))
	parent.add_child(h)
	var r := RichTextLabel.new()
	r.fit_content = true
	r.scroll_active = false
	r.selection_enabled = true
	r.custom_minimum_size = Vector2(0, 24)
	parent.add_child(r)
	return r


func _load_session() -> void:
	if manifest_path.is_empty():
		_status.text = "Defina manifest_path no nó VNSandbox."
		return
	var opts := options.duplicate(true)
	opts["overlay_root"] = _stage
	session = VNPluginSession.new(manifest_path, opts, self)
	if not session.load_error.is_empty():
		_status.text = "Erro: %s" % session.load_error
		return
	_status.text = "%s %s" % [session.manifest.get("name", "plugin"), session.manifest.get("version", "")]
	session.bridge.log_written.connect(func(level: StringName, message: String) -> void:
		_logs_label.append_text("[%s] %s\n" % [level, message]))
	session.bridge.event_emitted.connect(func(name: String, payload: Dictionary) -> void:
		_events_label.append_text("%s %s\n" % [name, JSON.stringify(payload)]))
	session.bridge.state_changed.connect(func(_c: Array[Dictionary]) -> void: _refresh_variables())
	session.activity_finished.connect(_on_finished)
	for a in session.manifest.get("activities", []):
		_activity_pick.add_item(a.id)
		if a.id == activity_id:
			_activity_pick.select(_activity_pick.item_count - 1)
	_rebuild_form()
	_refresh_variables()


func _process(_delta: float) -> void:
	if session != null and session.is_loaded():
		session.bridge.now = Time.get_ticks_msec() / 1000.0
		_skip_btn.disabled = not session.is_running() or not _selected_activity().get("skippable", false)
		_start_btn.disabled = session.is_running()


## Formulário dos params a partir do [code]params_schema[/code]: [code]enum[/code] →
## lista, [code]boolean[/code] → caixa, números → seletor com limites, texto → campo.
func _rebuild_form() -> void:
	for c in _form.get_children():
		c.queue_free()
	_inputs.clear()
	var def := _selected_activity()
	var schema: Dictionary = def.get("params_schema", {})
	var props: Dictionary = schema.get("properties", {})
	for key in props:
		var p: Dictionary = props[key]
		var label := Label.new()
		label.text = "%s%s" % [p.get("title", key), " *" if (schema.get("required", []) as Array).has(key) else ""]
		_form.add_child(label)
		var input: Control
		if p.has("enum"):
			var o := OptionButton.new()
			o.focus_mode = Control.FOCUS_NONE
			for v in p.enum:
				o.add_item(str(v))
			if p.has("default"):
				o.select((p.enum as Array).find(p.default))
			input = o
		elif p.get("type") == "boolean":
			var c := CheckBox.new()
			c.focus_mode = Control.FOCUS_NONE
			c.button_pressed = p.get("default", false)
			input = c
		elif p.get("type") in ["integer", "number"]:
			var s := SpinBox.new()
			s.min_value = p.get("minimum", -1000000)
			s.max_value = p.get("maximum", 1000000)
			s.step = 1.0 if p.type == "integer" else 0.01
			s.value = p.get("default", p.get("minimum", 0))
			input = s
		else:
			var e := LineEdit.new()
			e.text = str(p.get("default", ""))
			input = e
		input.tooltip_text = p.get("description", "")
		_form.add_child(input)
		_inputs[key] = input
	var has_free := def.has("free_play")
	_mode_pick.set_item_disabled(1, not has_free)


func _form_params() -> Dictionary:
	var props: Dictionary = _selected_activity().get("params_schema", {}).get("properties", {})
	var out := {}
	for key in _inputs:
		var p: Dictionary = props[key]
		var input: Control = _inputs[key]
		if input is OptionButton:
			out[key] = p.enum[(input as OptionButton).selected]
		elif input is CheckBox:
			out[key] = (input as CheckBox).button_pressed
		elif input is SpinBox:
			out[key] = int((input as SpinBox).value) if p.type == "integer" else (input as SpinBox).value
		else:
			out[key] = (input as LineEdit).text
	return out


func _selected_activity() -> Dictionary:
	if session == null or not session.is_loaded() or _activity_pick.selected < 0:
		return {}
	return session.manifest.activities[_activity_pick.selected]


func _on_start() -> void:
	if session == null or not session.is_loaded() or session.is_running():
		return
	_last_params = _form_params()
	_last_mode = &"free_play" if _mode_pick.selected == 1 else &"story"
	_logs_label.clear()
	_events_label.clear()
	if session.start_activity(StringName(_selected_activity().id), _last_params, _last_mode):
		_status.text = "Rodando %s (%s)…" % [_selected_activity().id, _last_mode]
	else:
		_on_finished(session.last_result)


func _on_skip() -> void:
	if session != null:
		session.skip()


## Reinicia: cancela o que roda, volta o plugin ao estado inicial e começa de novo
## com os mesmos params.
func _on_restart() -> void:
	if session == null or not session.is_loaded():
		return
	if session.is_running():
		session.cancel()
	session.load_plugin(null)
	_refresh_variables()
	_on_start()


func _on_finished(result: VNActivityResult) -> void:
	_status.text = str(result)
	_refresh_variables()


func _refresh_variables() -> void:
	if session == null:
		return
	_vars_label.clear()
	var ids := session.bridge.definitions.keys()
	ids.sort()
	for id in ids:
		_vars_label.append_text("%s = %s\n" % [id, var_to_str(session.bridge.value_of(id))])
