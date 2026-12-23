extends SceneTree
## Perfil e recordes por plugin ponta a ponta (tarefa M3-06; Plugin SDK §6.1, §9.1).
##
## Plugin Host, Save Manager, State e Variable Manager reais, com o Runtime SDK de verdade e um
## plugin gravado em user:// que usa [code]ctx.profile[/code]. Como em
## [code]test_activity_flow.gd[/code], o addon é copiado antes do import:
##
##   mkdir -p runtime/addons && cp -r sdk/runtime/addons/vn_runtime_sdk runtime/addons/
##   rm runtime/addons/vn_runtime_sdk/vn_result.gd*
##   godot --headless --path runtime --import
##   godot --headless --path runtime --script res://tests/plugin_host/test_profile.gd

const ROOT := "user://profile_test/vn_plugins/"

const SRC := """extends VNRuntimePlugin
var ctx: VNPluginContext
var first_data: Variant = "não lido"
var migrations := []
func _vn_init(c: VNPluginContext) -> void:
	ctx = c
	first_data = c.profile.get_data()
func _vn_migrate_profile_data(data, from_version: int):
	migrations.append(from_version)
	if data.has("espera"):
		await Engine.get_main_loop().process_frame
	if data.has("veneno") and from_version == data["veneno"]:
		var n = null
		n.boom()
	var d: Dictionary = data.duplicate()
	d["v"] = from_version + 1
	return d
"""

var _passed := 0
var _failed := 0
var _case_modules: VNCaseModules


func _init() -> void:
	var found := false
	for c in ProjectSettings.get_global_class_list():
		found = found or c.get("class", &"") == &"VNPluginBridge"
	if not found:
		print("FALHOU  addon vn_runtime_sdk ausente em runtime/addons/ (veja o cabeçalho deste teste)")
		quit(1)
		return
	_case_modules = VNCaseModules.discover()
	for t in ["quadros_e_posicao", "sem_capacidade", "quadro_nao_declarado", "dados_persistem_entre_sessoes",
			"migracao_em_cadeia", "migracao_com_erro_preserva_o_perfil",
			"quadro_removido_e_ordem_nova", "ranking_no_modo_livre", "reset_perfil",
			"recordes_nao_vao_para_o_save"]:
		_run(t)
	print("%d/%d testes de perfil passaram." % [_passed, _passed + _failed])
	quit(1 if _failed > 0 else 0)


func _run(test: String) -> void:
	var ret: Variant = call("test_" + test)
	var err: String = ret if ret is String else "o teste parou num erro de script"
	if err.is_empty():
		_passed += 1
		print("ok      ", test)
	else:
		_failed += 1
		print("FALHOU  ", test, ": ", err)


func _write_plugin(capabilities: Array, boards: Array, data_version := 1) -> void:
	var dir := ROOT + "fishing/"
	DirAccess.make_dir_recursive_absolute(dir + "runtime/src")
	var m := {
		"manifest_version": 1, "id": "test.fishing", "namespace": "fishing", "name": "fishing", "version": "1.2.0",
		"default_locale": "en", "license": "MIT", "sdk": {"runtime": "^1.0.0"},
		"compatibility": {"runtime": "^1.0.0"}, "targets": ["runtime"],
		"entrypoints": {"runtime": "runtime/src/main.gd"},
		"profile": {"data_version": data_version}, "records": boards,
		"activities": [{"id": "fishing_game", "outcomes": ["won"], "free_play": {}}],
	}
	var f := FileAccess.open(dir + "plugin.json", FileAccess.WRITE)
	f.store_string(JSON.stringify(m))
	f.close()
	f = FileAccess.open(dir + "runtime/src/main.gd", FileAccess.WRITE)
	f.store_string(SRC)
	f.close()


func _boards() -> Array:
	return [
		{"id": "high_scores", "name": "High", "order": "desc", "keep": 3, "format": "integer"},
		{"id": "best_time", "name": "Time", "order": "asc", "keep": 2, "format": "time_ms"},
	]


## Sobe os módulos com o Save Manager sobre o [param storage] dado (para simular outra sessão).
func _boot(capabilities: Array, boards: Array, storage: VNStorage = null, data_version := 1) -> VNModules:
	_write_plugin(capabilities, boards, data_version)
	var m := VNFakeModules.create()
	for id in [&"engine", &"conditions", &"state", &"variables", &"events"]:
		m.set(id, (_case_modules.implementations[id] as Script).new())
	var saves := VNRuntimeSaveManager.new()
	m.saves = saves
	m.storage = storage if storage != null else VNMemoryStorage.new()
	var host := VNPluginHostImpl.new()
	host.plugins_root = ROOT
	m.plugins = host
	m.bind_all()
	var bundle := VNCaseModules.empty_bundle()
	bundle.project["start_chapter"] = "ch1"
	VNCaseModules.ensure_chapter(bundle, {"id": "ch1"})
	VNCaseModules.ensure_scene(bundle, {"id": "s1", "chapter": "ch1", "nodes": []})
	VNCaseModules.add_variables(bundle, {}, "ch1", "s1")
	saves.load_bundle(bundle)
	m.variables.load_bundle(bundle)
	m.state.load_bundle(bundle)
	saves.load_profile()
	host.load_plugins({"plugins": {"test.fishing": {
		"id": "test.fishing", "namespace": "fishing", "version": "1.2.0", "path": ROOT + "fishing/",
		"trust": "local", "embedded": true, "capabilities": capabilities,
		"variables": {"read": [], "write": []}, "scenes": [], "config": {},
	}}})
	return m


func _ctx(m: VNModules) -> VNPluginContext:
	return (m.plugins as VNPluginHostImpl).plugin_instance(&"fishing").ctx


func test_quadros_e_posicao() -> String:
	var m := _boot(["runtime:profile.data"], _boards())
	var p := _ctx(m).profile
	if p.submit_record(&"high_scores", 500.0) != 1 or p.submit_record(&"high_scores", 300.0) != 2:
		return "posições"
	if p.submit_record(&"high_scores", 400.0, {"d": "hard"}) != 2:
		return "inserção no meio"
	if p.submit_record(&"high_scores", 100.0) != 0:
		return "fora do keep"
	if p.submit_record(&"best_time", 61000.0) != 1 or p.submit_record(&"best_time", 59990.0) != 1:
		return "asc"
	var r := p.get_records(&"high_scores")
	if r.map(func(e): return e.score) != [500.0, 400.0, 300.0] or r[1].meta.d != "hard" or not r[0].has("at"):
		return "quadro: %s" % [r]
	var entry: Dictionary = m.saves.profile().plugins.fishing
	if entry.get("plugin_version") != "1.2.0":
		return "plugin_version no perfil: %s" % [entry]
	return ""


func test_sem_capacidade() -> String:
	var m := _boot([], _boards())
	var p := _ctx(m).profile
	if p.submit_record(&"high_scores", 5.0) != 0 or p.get_records(&"high_scores") != [] or p.get_data() != null:
		return "sem profile.data deveria negar"
	if p.set_data({"a": 1}).ok:
		return "set_data deveria negar"
	return "" if not m.saves.profile().plugins.has("fishing") else "nada deveria ser gravado"


func test_quadro_nao_declarado() -> String:
	var m := _boot(["runtime:profile.data"], _boards())
	var p := _ctx(m).profile
	if p.submit_record(&"outro", 5.0) != 0 or not p.get_records(&"outro").is_empty():
		return "quadro não declarado deveria ser recusado"
	return ""


func test_dados_persistem_entre_sessoes() -> String:
	var storage := VNMemoryStorage.new()
	var m := _boot(["runtime:profile.data"], _boards(), storage)
	var p := _ctx(m).profile
	if p.get_data() != null:
		return "get_data antes de gravar deveria ser null"
	p.set_data({"rod": 2})
	p.submit_record(&"high_scores", 42.0)
	m.saves.flush_profile()
	var m2 := _boot(["runtime:profile.data"], _boards(), storage)
	var plugin2 = (m2.plugins as VNPluginHostImpl).plugin_instance(&"fishing")
	if not plugin2.first_data is Dictionary or plugin2.first_data.get("rod") != 2:
		return "dados na sessão seguinte: %s" % [plugin2.first_data]
	var r: Array = plugin2.ctx.profile.get_records(&"high_scores")
	return "" if r.size() == 1 and r[0].score == 42.0 else "recordes: %s" % [r]


func test_migracao_em_cadeia() -> String:
	var storage := VNMemoryStorage.new()
	var m := _boot(["runtime:profile.data"], _boards(), storage)
	_ctx(m).profile.set_data({"rod": 1})
	m.saves.flush_profile()
	var m2 := _boot(["runtime:profile.data"], _boards(), storage, 3)
	var plugin2 = (m2.plugins as VNPluginHostImpl).plugin_instance(&"fishing")
	if plugin2.migrations != [1, 2]:
		return "migrações: %s" % [plugin2.migrations]
	if not plugin2.first_data is Dictionary or plugin2.first_data.get("rod") != 1 or plugin2.first_data.get("v") != 3:
		return "o primeiro get_data deveria ver o dado migrado: %s" % [plugin2.first_data]
	if m2.saves.profile().plugins.fishing.get("data_version") != 3:
		return "data_version no perfil: %s" % [m2.saves.profile().plugins.fishing]
	return ""


func test_migracao_com_erro_preserva_o_perfil() -> String:
	for crash_at in [1, 2, 0]:  # erro na primeira, no meio da cadeia e migração com await
		var storage := VNMemoryStorage.new()
		var m := _boot(["runtime:profile.data"], _boards(), storage)
		var poison := {"trofeus": 12, "veneno": crash_at} if crash_at > 0 else {"trofeus": 12, "espera": true}
		_ctx(m).profile.set_data(poison)
		m.saves.flush_profile()
		var m2 := _boot(["runtime:profile.data"], _boards(), storage, 3)
		var p := _ctx(m2).profile
		if p.get_data() != null or p.set_data({"trofeus": 0}).ok:
			return "o plugin não deveria ler nem sobrescrever o dado que não migrou"
		var entry: Dictionary = m2.saves.profile().plugins.fishing
		if entry.get("data_version") != 1 or entry.get("data", {}).get("trofeus") != 12:
			return "perfil alterado: %s" % [entry]
		# reset_profile apaga o dado: a retenção acaba, e o que for gravado leva a versão nova
		if not m2.saves.reset_profile().ok or not p.set_data({"trofeus": 0}).ok:
			return "depois do reset o plugin deveria voltar a gravar"
		if m2.saves.profile().plugins.fishing.get("data_version") != 3:
			return "data_version depois do reset: %s" % [m2.saves.profile().plugins.fishing]
	return ""


func test_quadro_removido_e_ordem_nova() -> String:
	var storage := VNMemoryStorage.new()
	var m := _boot(["runtime:profile.data"], _boards(), storage)
	var p := _ctx(m).profile
	for s in [500.0, 400.0, 300.0]:
		p.submit_record(&"high_scores", s)
	p.submit_record(&"best_time", 5.0)
	m.saves.flush_profile()
	var boards := [{"id": "high_scores", "name": "High", "order": "asc", "keep": 2, "format": "integer"}]
	var m2 := _boot(["runtime:profile.data"], boards, storage)
	var r: Array = _ctx(m2).profile.get_records(&"high_scores")
	if r.map(func(e): return e.score) != [300.0, 400.0]:
		return "order novo deveria reordenar e cortar em keep: %s" % [r]
	if not _ctx(m2).profile.get_records(&"best_time").is_empty():
		return "quadro removido do manifesto deveria ser descartado"
	return ""


func test_ranking_no_modo_livre() -> String:
	var m := _boot(["runtime:profile.data"], _boards())
	var host := m.plugins as VNPluginHostImpl
	if not m.variables.has("sys.ui.last_record_rank"):
		return "sys.ui.last_record_rank não definida neste cenário"
	var p := _ctx(m).profile
	p.submit_record(&"high_scores", 100.0)
	if m.variables.read("sys.ui.last_record_rank") != 0:
		return "fora do modo livre não grava o ranking"
	if not host.start_activity(&"fishing.fishing_game", {}, VNPluginHost.MODE_FREE_PLAY).ok:
		return "modo livre não iniciou"
	p.submit_record(&"high_scores", 200.0)
	return "" if m.variables.read("sys.ui.last_record_rank") == 1 else "rank: %s" % m.variables.read("sys.ui.last_record_rank")


func test_reset_perfil() -> String:
	var m := _boot(["runtime:profile.data"], _boards())
	var p := _ctx(m).profile
	p.submit_record(&"high_scores", 100.0)
	p.set_data({"a": 1})
	if not m.saves.reset_profile().ok:
		return "reset_profile recusado"
	if p.get_data() != null or not p.get_records(&"high_scores").is_empty():
		return "o perfil inteiro deveria sumir"
	return "" if p.submit_record(&"high_scores", 7.0) == 1 else "o quadro continua declarado depois do reset"


func test_recordes_nao_vao_para_o_save() -> String:
	var m := _boot(["runtime:profile.data", "runtime:save.data"], _boards())
	_ctx(m).profile.submit_record(&"high_scores", 100.0)
	return "" if not JSON.stringify(m.plugins.save_data()).contains("high_scores") else "recorde apareceu no save de partida"
