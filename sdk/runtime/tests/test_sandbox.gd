extends VNSdkTest
## VNSandbox (Plugin SDK §2.4): monta a cena de desenvolvimento sobre o plugin de
## teste e roda uma atividade com relógio e input reais do motor.

const MANIFEST := "res://tests/fixtures/probe/plugin.json"


func _sandbox() -> VNSandbox:
	var sb := VNSandbox.new()
	sb.manifest_path = MANIFEST
	sb.activity_id = "wait"
	Engine.get_main_loop().root.add_child(sb)
	return sb


func test_formulario_gerado_do_params_schema() -> void:
	var sb := _sandbox()
	await Engine.get_main_loop().process_frame
	check(sb.session != null and sb.session.is_loaded(), "carregou o plugin")
	eq(sb._inputs.keys(), ["seconds", "level", "rounds"], "um campo por propriedade")
	check(sb._inputs["level"] is OptionButton, "enum vira lista")
	check(sb._inputs["seconds"] is SpinBox, "número vira seletor")
	sb.free()


func test_inicia_e_termina_a_atividade_pelo_painel() -> void:
	var sb := _sandbox()
	var loop := Engine.get_main_loop() as SceneTree
	await loop.process_frame
	(sb._inputs["seconds"] as SpinBox).value = 1.0
	sb._on_start()
	check(sb.session.is_running(), "rodando")
	var frames := 0
	while sb.session.is_running() and frames < 600:
		await loop.process_frame
		frames += 1
	check(not sb.session.is_running(), "terminou sozinha")
	eq(sb.session.last_result.outcome, &"done", "outcome")
	check(sb._status.text.contains("done"), "o status mostra o resultado: %s" % sb._status.text)
	check(sb._events_label.get_parsed_text().contains("probe.done"), "o evento aparece no painel")
	sb.free()


func test_pular_pelo_painel() -> void:
	var sb := _sandbox()
	var loop := Engine.get_main_loop() as SceneTree
	await loop.process_frame
	(sb._inputs["seconds"] as SpinBox).value = 90.0
	sb._on_start()
	await loop.process_frame
	sb._on_skip()
	eq(sb.session.last_result.outcome, &"late", "default_outcome")
	check(sb.session.last_result.skipped, "pulada")
	sb.free()


func test_reiniciar_recomeca_com_os_mesmos_params() -> void:
	var sb := _sandbox()
	var loop := Engine.get_main_loop() as SceneTree
	await loop.process_frame
	(sb._inputs["seconds"] as SpinBox).value = 90.0
	sb._on_start()
	await loop.process_frame
	sb._on_restart()
	check(sb.session.is_running(), "rodando de novo")
	eq(sb.session.handle.params.seconds, 90.0, "mesmos params")
	sb.free()
