extends VNSdkTest
## VNTestBridge: variáveis na ordem do RT §6.2, modo livre (SDK §6.1), perfil e
## recordes (SDK §9.1), vistos pelas fachadas do contexto.

const MANIFEST := "res://tests/fixtures/probe/plugin.json"


func _h(opts: Dictionary = {}) -> VNTestHarness:
	return VNTestHarness.new(MANIFEST, opts)


func test_variaveis_do_plugin_nao_pedem_capacidade() -> void:
	var h := _h({"grants": []})
	var v := h.plugin_context().narrative.variables
	check(v.add_value("~counter", 3).ok, "escreve na própria")
	eq(h.get_value("plugin.probe.counter"), 3, "valor")
	eq(v.get_value("~counter"), 3, "lê a própria")
	check(h.denied().is_empty(), "sem recusas")


func test_restricoes_clamp_e_reject() -> void:
	var h := _h()
	var v := h.plugin_context().narrative.variables
	check(v.add_value("~counter", 99).ok, "clamp aceita")
	eq(h.get_value("plugin.probe.counter"), 10, "ajustado ao máximo")
	check(v.subtract_value("~counter", 99).ok, "clamp aceita")
	eq(h.get_value("plugin.probe.counter"), 0, "ajustado ao mínimo")
	var r := v.set_value("~strict", 9)
	check(not r.ok and r.error == VNRuntimeSDK.CONSTRAINT_VIOLATION, "reject: CONSTRAINT_VIOLATION")
	eq(h.get_value("plugin.probe.strict"), 0, "nada foi aplicado")


func test_ordem_dos_erros_do_state_manager() -> void:
	var h := _h({"variables": {"global.money": 5}, "grants": ["variables.read"]})
	var v := h.plugin_context().narrative.variables
	eq(v.set_value("~nao_existe", 1).error, VNRuntimeSDK.VARIABLE_NOT_FOUND, "3: não existe")
	eq(v.set_value("global.money", 9).error, VNRuntimeSDK.PERMISSION_DENIED, "6: sem variables.write")
	eq(v.set_value("~counter", "x").error, VNRuntimeSDK.TYPE_MISMATCH, "7: tipo")
	eq(v.toggle("~counter").error, VNRuntimeSDK.TYPE_MISMATCH, "7: toggle em inteiro")
	check(v.toggle("~flag").ok, "toggle em booleano")
	eq(h.get_value("plugin.probe.flag"), true, "alternou")
	check(h.denied().any(func(d: Dictionary) -> bool: return d.capability == &"variables.write"), "recusa registrada")


func test_leitura_de_variavel_do_projeto_com_a_capacidade() -> void:
	var h := _h({"variables": {"global.money": 5}})
	eq(h.plugin_context().narrative.variables.get_value("global.money", -1), 5, "variables.read concedida")
	var h2 := _h({"variables": {"global.money": 5}, "grants": []})
	eq(h2.plugin_context().narrative.variables.get_value("global.money", -1), -1, "sem capacidade: fallback")


func test_transacao_e_tudo_ou_nada() -> void:
	var h := _h({"grants": ["transactions", "events.emit"]})
	var tx := h.plugin_context().narrative.begin_transaction()
	tx.add("~counter", 2).set_value("~strict", 99)
	var r := tx.commit()
	check(not r.ok, "falhou")
	eq(h.get_value("plugin.probe.counter"), 0, "a primeira operação não ficou")
	tx = h.plugin_context().narrative.begin_transaction()
	tx.add("~counter", 2).expect("~counter", 0)
	check(tx.commit().ok, "aplicou")
	tx = h.plugin_context().narrative.begin_transaction()
	tx.add("~counter", 1).expect("~counter", 0)
	eq(tx.commit().error, VNRuntimeSDK.CONFLICT, "expect não confere")


func test_modo_livre_a_historia_nao_muda_mas_o_perfil_sim() -> void:
	var h := _h({"scene_grants": ["cena"]})
	var bridge := h.session().bridge
	h.set_value("~counter", 4)
	bridge.mode = &"free_play"
	var v := h.plugin_context().narrative.variables
	eq(v.get_value("~counter"), 0, "leitura devolve o padrão, não o estado da partida")
	eq(v.add_value("~counter", 1).error, VNRuntimeSDK.INVALID_STATE, "escrita recusada")
	eq(h.get_value("plugin.probe.counter"), 4, "estado intacto")
	check(v.set_value("~best", 77).ok, "variável de perfil do plugin é gravável")
	eq(v.get_value("~best"), 77, "e legível")
	eq(h.plugin_context().narrative.events.emit("probe.done").error, VNRuntimeSDK.INVALID_STATE, "emit recusado")
	eq(h.plugin_context().scenes.request("cena").error, VNRuntimeSDK.INVALID_STATE, "scenes.request recusado")
	bridge.mode = &"story"
	eq(v.get_value("~counter"), 4, "de volta à história")


func test_mudancas_chegam_ao_sinal() -> void:
	var h := _h()
	var got: Array = []
	h.plugin_context().narrative.variables.changed.connect(func(c: Array[Dictionary]) -> void: got.append_array(c))
	h.plugin_context().narrative.variables.set_value("~counter", 2)
	eq(got, [{"variable": "plugin.probe.counter", "old": 0, "new": 2}], "old/new")


func test_recordes_ordem_keep_e_empate() -> void:
	var h := _h()
	var p := h.plugin_context().profile
	eq(p.submit_record(&"high", 100), 1, "primeiro")
	eq(p.submit_record(&"high", 300), 1, "novo topo")
	eq(p.submit_record(&"high", 200), 2, "no meio")
	eq(p.submit_record(&"high", 200), 3, "empate fica atrás da mais antiga")
	eq(p.submit_record(&"high", 50), 0, "fora das 3 melhores")
	var scores: Array = p.get_records(&"high").map(func(r: Dictionary) -> float: return r.score)
	eq(scores, [300.0, 200.0, 200.0], "ordenado, keep = 3")
	eq(p.submit_record(&"fast", 5000), 1, "asc: primeiro")
	eq(p.submit_record(&"fast", 4000), 1, "asc: menor é melhor")
	eq(p.submit_record(&"fast", 9000, {"d": "x"}), 0, "asc: fora de keep = 2")
	eq(p.submit_record(&"nao_existe", 1), 0, "quadro desconhecido")
	eq(h.records(&"fast")[0].score, 4000.0, "h.records")
	check(h.records(&"high")[0].at.ends_with("Z"), "data em UTC")


func test_dados_de_perfil() -> void:
	var h := _h({"profile": {"data": {"x": 1}}})
	var p := h.plugin_context().profile
	eq(p.get_data(), {"x": 1}, "perfil inicial")
	check(p.set_data({"y": 2}).ok, "grava")
	eq(h.profile_data(), {"y": 2}, "h.profile_data")
	check(not p.set_data({"big": "x".repeat(70000)}).ok, "mais de 64 KB é recusado")
	var h2 := _h({"grants": []})
	eq(h2.plugin_context().profile.get_data(), null, "sem profile.data")
	eq(h2.plugin_context().profile.submit_record(&"high", 1), 0, "sem profile.data")


func test_overlays_dentro_da_resolucao_do_projeto() -> void:
	var h := _h({"resolution": Vector2i(1280, 720)})
	var scene := PackedScene.new()
	var c := Control.new()
	scene.pack(c)
	c.free()
	var node := h.plugin_context().ui.push_overlay(scene) as Control
	check(node != null, "overlay criado")
	eq(node.size, Vector2(1280, 720), "ancorado à resolução base")
	h.plugin_context().ui.pop_overlay(node)
	check(h.session().bridge.overlays.is_empty(), "removido")


func test_sons_e_filtro_de_stream() -> void:
	var h := _h({"hidden_assets": ["bad_sfx"], "assets": {"ok_img": null}})
	var audio := h.plugin_context().audio
	check(audio.play("good_sfx") != null, "toca")
	check(audio.play("bad_sfx") != null, "fora do modo stream, o asset toca")
	h.set_content_filter(true)
	check(audio.play("bad_sfx") == null, "com o modo stream, o asset oculto não toca")
	eq(h.sounds().size(), 2, "dois sons registrados")
