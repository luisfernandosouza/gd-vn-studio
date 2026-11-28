extends VNSdkTest
## VNScriptedInput: quando cada evento vence (Plugin SDK §12.1).


func _names(events: Array[InputEvent]) -> Array[String]:
	var out: Array[String] = []
	for ev in events:
		var a := ev as InputEventAction
		out.append("%s%s" % ["+" if a.pressed else "-", a.action])
	return out


func test_press_e_release_so_vencem_no_tempo() -> void:
	var input := VNScriptedInput.new().press(&"vn_confirm", 1.0).release(&"vn_confirm", 2.0)
	eq(input.pop_due(0.5).size(), 0, "nada antes de 1 s")
	eq(_names(input.pop_due(1.0)), ["+vn_confirm"], "press em 1 s")
	eq(input.pop_due(1.5).size(), 0, "já entregue")
	eq(_names(input.pop_due(5.0)), ["-vn_confirm"], "release em 2 s")


func test_tap_solta_depois_da_duracao() -> void:
	var input := VNScriptedInput.new().tap(&"vn_cancel", 0.0, 0.2)
	eq(_names(input.pop_due(0.0)), ["+vn_cancel"], "toque em 0")
	eq(_names(input.pop_due(0.1)), [], "ainda pressionado")
	eq(_names(input.pop_due(0.2)), ["-vn_cancel"], "solta aos 0,2 s")


func test_repeat_gera_toques_ate_o_limite() -> void:
	var input := VNScriptedInput.new().repeat(&"vn_confirm", 0.5, 1.0, 2.0)
	var all: Array[String] = []
	for t in [0.0, 0.5, 1.0, 1.04, 1.06, 1.5, 1.6, 2.0, 2.1, 9.0]:
		all.append_array(_names(input.pop_due(t)))
	# toques em 1.0, 1.5 e 2.0 (até 2.0 inclusive); cada um solta 50 ms depois
	eq(all, ["+vn_confirm", "-vn_confirm", "+vn_confirm", "-vn_confirm", "+vn_confirm", "-vn_confirm"], "três toques")


func test_eventos_do_mesmo_instante_mantem_a_ordem_escrita() -> void:
	var input := VNScriptedInput.new().press(&"vn_up", 1.0).press(&"vn_down", 1.0).press(&"vn_left", 0.5)
	eq(_names(input.pop_due(1.0)), ["+vn_left", "+vn_up", "+vn_down"], "por tempo, depois por escrita")


func test_event_aceita_qualquer_input_event() -> void:
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.pressed = true
	var input := VNScriptedInput.new().event(click, 0.3)
	eq(input.pop_due(0.2).size(), 0, "antes")
	var due := input.pop_due(0.3)
	check(due.size() == 1 and due[0] is InputEventMouseButton, "clique entregue")


func test_reset_recomeca_o_roteiro() -> void:
	var input := VNScriptedInput.new().tap(&"vn_confirm", 0.0).repeat(&"vn_cancel", 1.0)
	input.pop_due(10.0)
	eq(input.pop_due(10.0).size(), 0, "esgotado")
	input.reset()
	check(input.pop_due(0.0).size() >= 2, "voltou ao início")
