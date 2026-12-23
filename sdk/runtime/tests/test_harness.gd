extends VNSdkTest
## VNTestHarness e VNPluginSession contra o plugin de teste tests/fixtures/probe
## (Plugin SDK §12.1). Precisa do relógio virtual: godot --fixed-fps 60.

const MANIFEST := "res://tests/fixtures/probe/plugin.json"


func _h(opts: Dictionary = {}) -> VNTestHarness:
	return VNTestHarness.new(MANIFEST, opts)


func _probe(h: VNTestHarness) -> Node:
	return h.session().plugin


func test_relogio_virtual_roda_60_s_em_poucos_ms() -> void:
	var h := _h()
	var t0 := Time.get_ticks_msec()
	var r := await h.run_activity(&"wait", {"seconds": 60})
	var wall := Time.get_ticks_msec() - t0
	check(not r.failed, "terminou: %s" % r.reason)
	eq(r.outcome, &"done", "outcome")
	check(absf(r.seconds - 60.0) < 0.1, "60 s virtuais, veio %s" % r.seconds)
	eq(r.payload.ticks, 3601, "um _process por quadro de 1/60 s (3600 + o quadro do início)")
	check(wall < 3000, "60 s de jogo em %d ms de relógio real" % wall)


func test_timer_da_arvore_anda_com_o_relogio_virtual() -> void:
	var h := _h()
	var r := await h.run_activity(&"timer", {"seconds": 5})
	eq(r.outcome, &"done", "o create_timer terminou")
	check(absf(r.seconds - 5.0) < 0.1, "5 s virtuais, veio %s" % r.seconds)


func test_params_com_defaults_e_validacao() -> void:
	var h := _h()
	var r := await h.run_activity(&"wait", {"seconds": 0.5})
	eq(r.payload.level, "easy", "default do enum")
	eq(r.payload.rounds, 2, "default inteiro")
	eq(r.payload.mode, "story", "modo")
	var bad := await h.run_activity(&"wait", {})
	check(bad.failed and bad.reason.contains("seconds"), "falta obrigatório: %s" % bad.reason)
	bad = await h.run_activity(&"wait", {"seconds": 0.5, "level": "insane"})
	check(bad.failed and bad.reason.contains("level"), "fora do enum: %s" % bad.reason)
	bad = await h.run_activity(&"wait", {"seconds": 500})
	check(bad.failed and bad.reason.contains("acima"), "acima do máximo: %s" % bad.reason)
	bad = await h.run_activity(&"wait", {"seconds": 1, "extra": 1})
	check(bad.failed and bad.reason.contains("extra"), "propriedade desconhecida: %s" % bad.reason)
	bad = await h.run_activity(&"nao_existe", {})
	check(bad.failed and bad.reason.contains("desconhecida"), "atividade desconhecida")


func test_fail_e_outcome_invalido_viram_falha() -> void:
	var h := _h()
	var r := await h.run_activity(&"fail", {})
	check(r.failed and r.reason == "quebrou", "fail(reason)")
	r = await h.run_activity(&"bad", {})
	check(r.failed and r.reason.contains("nope"), "outcome fora de outcomes: %s" % r.reason)


func test_estouro_do_tempo_maximo_cancela_a_atividade() -> void:
	var h := _h()
	var r := await h.run_activity(&"never", {}, null, 2.0)
	check(r.failed and r.reason.contains("não terminou"), "falha por tempo: %s" % r.reason)
	eq(_probe(h).cancelled, 1, "_vn_cancel_activity chamado")


func test_pular_fecha_o_handle_antes_do_cancel() -> void:
	var h := _h()
	var r := await h.skip_activity_after(&"wait", {"seconds": 50}, 1.0)
	check(not r.failed, "não falhou")
	check(r.skipped, "marcada como pulada")
	eq(r.outcome, &"late", "default_outcome")
	eq(r.payload, {}, "sem payload")
	eq(_probe(h).cancelled, 1, "cancel chamado uma vez (o assert do plugin confere o handle inativo)")
	check(absf(r.seconds - 1.0) < 0.05, "pulou em 1 s")
	check(not h.emitted("probe.done"), "o plugin não concluiu")


func test_nao_skippable_nao_pula() -> void:
	var h := _h()
	var r := await h.skip_activity_after(&"timer", {"seconds": 3}, 1.0)
	eq(r.outcome, &"done", "rodou até o fim")
	check(not r.skipped, "não pulou")
	check(h.logs().any(func(l: Dictionary) -> bool: return String(l.message).contains("não pode ser pulada")), "avisou no log")


func test_input_roteirizado_chega_como_input_e_como_estado() -> void:
	var h := _h()
	var input := VNScriptedInput.new().tap(&"vn_confirm", 0.5, 0.2).repeat(&"vn_confirm", 1.0, 1.0, 3.0)
	await h.run_activity(&"wait", {"seconds": 5}, input)
	var p := _probe(h)
	eq(p.presses, 4, "toques: 0,5 + 1,0 + 2,0 + 3,0")
	check(p.held_at_press, "Input.is_action_pressed vale no quadro do evento")
	check(not Input.is_action_pressed(&"vn_confirm"), "o harness solta o que ficou pressionado")


func test_input_pressionado_e_solto_ao_fim() -> void:
	var h := _h()
	await h.run_activity(&"wait", {"seconds": 1}, VNScriptedInput.new().press(&"vn_up", 0.0))
	check(not Input.is_action_pressed(&"vn_up"), "vn_up solto")


func test_eventos_do_plugin() -> void:
	var h := _h()
	await h.run_activity(&"wait", {"seconds": 1})
	check(h.emitted("probe.done"), "emitiu")
	check(h.emitted("probe.*"), "padrão com *")
	check(not h.emitted("other.done"), "outro nome")
	eq(h.events().size(), 1, "um evento")
	check(h.events()[0].at >= 1.0, "carimbo no relógio virtual")


func test_sem_capacidade_o_evento_e_recusado() -> void:
	var h := _h({"grants": ["save.data"]})
	await h.run_activity(&"wait", {"seconds": 1})
	check(not h.emitted("probe.done"), "não emitiu")
	eq(h.denied().size(), 1, "uma recusa")
	eq(h.denied()[0].capability, &"events.emit", "capacidade que faltou")


func test_ouvir_eventos_do_jogo() -> void:
	var h := _h({"config": {"listen": true}})
	h.send_event("sys.scene_ended", {"scene": "a"})
	h.send_event("story.other", {})
	eq(_probe(h).heard, ["sys.scene_ended"], "só o padrão sys.*")


func test_assinatura_sem_declaracao_e_recusada() -> void:
	var h := _h({"config": {"listen": true}})
	check(h.plugin_context().narrative.events.on("story.*", func(_n, _p, _s): pass) == 0, "story.* não está em events.subscribes")


func test_modo_stream_e_idioma() -> void:
	var h := _h({"content_filter": true, "locale": "pt-BR", "config": {"listen": true}})
	check(h.plugin_context().content_filter, "ctx.content_filter vem da opção")
	eq(h.plugin_context().i18n.text("runtime/hello", "Hi {name}", {"name": "Ana"}), "Olá Ana", "tradução do idioma")
	eq(h.plugin_context().i18n.text("runtime/only_en", "x"), "Only English", "cai no idioma-fonte")
	eq(h.plugin_context().i18n.text("runtime/none", "Fallback"), "Fallback", "cai no código")
	h.set_content_filter(false)
	check(not h.plugin_context().content_filter, "desligou")
	check(_probe(h).heard.has("sys.content_filter_changed"), "o plugin foi avisado")
	h.set_locale("en")
	eq(h.plugin_context().i18n.locale, "en", "idioma trocado")


func test_ciclo_de_vida_e_shutdown() -> void:
	var h := _h()
	var lifecycle: Array = _probe(h).lifecycle
	eq(lifecycle, ["init", "ready", "started:true"], "init → ready → game_started")
	h.shutdown()
	eq(lifecycle, ["init", "ready", "started:true", "ended", "shutdown"], "encerrou")


func test_harness_solto_encerra_o_plugin_no_quadro_seguinte() -> void:
	var lifecycle: Array = []
	var h := _h()
	var p := _probe(h)
	lifecycle = p.lifecycle
	h = null
	await Engine.get_main_loop().process_frame
	await Engine.get_main_loop().process_frame
	check(lifecycle.has("shutdown"), "o VNPluginHostNode encerrou o plugin: %s" % [lifecycle])


func test_save_load_e_migracao_em_cadeia() -> void:
	var h := _h()
	_probe(h).save_blob = {"n": 7}
	var data = h.save_plugin()
	eq(data, {"n": 7}, "_vn_save")
	var h2 := _h()
	h2.load_plugin(data)
	eq(h2.save_plugin(), {"n": 7}, "carregou na versão atual")
	h2.load_plugin({"n": 1}, 1)
	eq(h2.save_plugin(), {"n": 1, "migrated_from_1": true, "migrated_from_2": true}, "1 → 2 → 3")
	h2.load_plugin(null)
	eq(h2.save_plugin(), {"n": 0}, "save sem dados do plugin")
	eq(_probe(h2).loaded_from.back(), null, "_vn_load(null)")
	eq(_probe(h2).lifecycle.count("ended"), 3, "game_ended antes de cada carga")


func test_save_sem_capacidade() -> void:
	var h := _h({"grants": []})
	eq(h.save_plugin(), null, "sem save.data")
	eq(h.denied()[0].capability, &"save.data", "recusa registrada")


func test_seed_reproduz_e_separa_os_fluxos() -> void:
	var a := _h({"seed": 42}).plugin_context().rng
	var b := _h({"seed": 42}).plugin_context().rng
	var c := _h({"seed": 43}).plugin_context().rng
	var seq_a: Array[float] = [a.randf(), a.randf(), a.randf()]
	var seq_b: Array[float] = [b.randf(), b.randf(), b.randf()]
	var seq_c: Array[float] = [c.randf(), c.randf(), c.randf()]
	eq(seq_a, seq_b, "mesma semente, mesma sequência")
	check(seq_a != seq_c, "outra semente, outra sequência")
	var bridge := _h({"seed": 42}).session().bridge
	check(bridge.stream(&"activity:a:1").randf() != bridge.stream(&"plugin:probe").randf(), "fluxos independentes")


func test_config_com_defaults_do_schema() -> void:
	var h := _h({"config": {"lives": 5}})
	eq(h.plugin_context().config, {"greeting": "oi", "lives": 5, "listen": false}, "defaults + opção")


func test_modo_livre_exige_free_play_e_usa_os_params_dele() -> void:
	var h := _h()
	var r := await h.run_activity(&"wait", {"rounds": 4}, null, 600.0, &"free_play")
	eq(r.outcome, &"done", "completou")
	eq(r.payload.mode, "free_play", "handle.mode")
	check(absf(r.seconds - 1.0) < 0.1, "seconds de free_play.params (1 s)")
	eq(r.payload.rounds, 4, "params passados valem sobre os do free_play")
	var no := await h.run_activity(&"timer", {}, null, 600.0, &"free_play")
	check(no.failed and no.reason.contains("free_play"), "sem free_play no manifesto: %s" % no.reason)
	check(not h.emitted("probe.done"), "no modo livre o emit é recusado")


func test_plugin_que_nao_carrega() -> void:
	var h := VNTestHarness.new("res://tests/fixtures/nao_existe/plugin.json")
	check(h.load_error().contains("não encontrado"), "motivo: %s" % h.load_error())
	var r := await h.run_activity(&"wait", {})
	check(r.failed and r.reason.contains("não encontrado"), "falha em vez de travar: %s" % r.reason)
