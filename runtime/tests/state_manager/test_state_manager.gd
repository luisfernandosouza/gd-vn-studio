extends SceneTree
## Testes unitários do State Manager real (tarefa M1-06).
##
##   godot --headless --path runtime --script res://tests/state_manager/test_state_manager.gd
##
## Cobrem a ordem das verificações (RT §6.2), tudo-ou-nada com rollback, [code]expect[/code]
## (RT §6.1), truncamento e restrições (DM §6.2), WRONG_THREAD e a notificação de mudanças (RT §6.4).
## O módulo roda com o Variable Manager e o Condition Evaluator reais e dublês nos demais.
## Sai com 1 se algo falhar.

const CH1 := "01930001-0000-7000-8000-0000000000c1"
const SC1 := "01930001-0000-7000-8000-0000000000a1"

var _passed := 0
var _failed := 0
var _err := ""
var _registries: Array[VNModules] = []
var _signals: Array = []


func _init() -> void:
	for t in [
		"set_e_mudancas", "sequencia_enxerga_anterior", "mudancas_agregadas_por_variavel",
		"sem_mudanca_sem_sinal", "um_sinal_por_transacao", "rollback_total", "expect_confere",
		"expect_conflito_desfaz", "expect_usa_valor_de_antes", "ordem_das_verificacoes",
		"invalid_state_por_fase", "invalid_state_avaliando", "somente_leitura", "escopo_inativo",
		"permissao_plugin", "permissao_conteudo_plugin_ns", "tipos", "fora_do_intervalo",
		"restricoes", "truncamento", "reset_e_toggle", "bindings_e_extra", "erro_de_expressao",
		"wrong_thread", "leitura", "sistema_sem_sinal", "drena_eventos", "transacao_encerrada",
	]:
		_run(t)
	print("%d/%d testes do State Manager passaram." % [_passed, _passed + _failed])
	quit(1 if _failed > 0 else 0)


func _run(test: String) -> void:
	_err = ""
	_signals.clear()
	call("test_" + test)
	_registries.clear()
	if _err.is_empty():
		_passed += 1
		print("ok      ", test)
	else:
		_failed += 1
		print("FALHOU  ", test, ": ", _err)


func _eq(actual: Variant, expected: Variant, what: String) -> bool:
	if _err.is_empty() and not (typeof(actual) == typeof(expected) and actual == expected):
		_err = "%s: esperado %s (%s), veio %s (%s)" % [what, var_to_str(expected), type_string(typeof(expected)), var_to_str(actual), type_string(typeof(actual))]
	return _err.is_empty()


func _ok(cond: bool, what: String) -> bool:
	if _err.is_empty() and not cond:
		_err = what
	return _err.is_empty()


func _bundle() -> Dictionary:
	return {
		"project": {"default_locale": "pt-BR", "endings": [], "gallery": {"sections": []}},
		"variables": {
			"global.money": {"key": "money", "type": "integer", "default": 30, "persistence": "save",
				"constraints": {"min": 0, "max": 100, "on_overflow": "reject"}},
			"global.energy": {"key": "energy", "type": "integer", "default": 10, "persistence": "save",
				"constraints": {"min": 0, "max": 10}},
			"global.speed": {"key": "speed", "type": "number", "default": 1.5, "persistence": "save"},
			"global.flag": {"key": "flag", "type": "boolean", "persistence": "save"},
			"global.mood": {"key": "mood", "type": "enum", "default": "calm", "persistence": "save",
				"constraints": {"values": ["calm", "angry"]}},
			"global.nick": {"key": "nick", "type": "string", "default": "Al", "persistence": "save",
				"constraints": {"max_length": 5}},
			"global.tag": {"key": "tag", "type": "string", "default": "", "persistence": "save",
				"constraints": {"max_length": 3, "on_overflow": "reject"}},
			"global.rich": {"key": "rich", "type": "integer", "derived": {"var": "global.money"}},
			"plugin.fishing.best": {"key": "best", "type": "integer", "default": 0, "persistence": "profile"},
		},
		"aliases": {},
		"chapters": {CH1: {"id": CH1, "variables": [{"key": "days", "type": "integer", "default": 0, "persistence": "save"}]}},
		"scenes": {SC1: {"id": SC1, "chapter": CH1, "variables": []}},
	}


## Registro com o State Manager, o Variable Manager e o Condition Evaluator reais.
func _sm() -> VNStateManagerImpl:
	var m := VNFakeModules.create()
	var sm := VNStateManagerImpl.new()
	var vm := VNVariableManagerImpl.new()
	vm.quiet = true
	m.state = sm
	m.variables = vm
	m.conditions = VNConditionEvaluatorImpl.new()
	m.bind_all()
	m.load_bundle(_bundle())
	vm.reset_game()
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.SCENE_RUNNING)
	sm.quiet = true
	sm.state_changed.connect(func(c): _signals.append(c))
	_registries.append(m)
	return sm


func _read(sm: VNStateManagerImpl, id: String) -> Variant:
	return sm.modules().variables.read(id)


func _setop(id: String, value: Variant) -> Dictionary:
	return {"op": "set", "variable": id, "value": value}


# --- Mudanças e notificação ------------------------------------------------

func test_set_e_mudancas() -> void:
	var sm := _sm()
	var r := sm.write(&"add", "global.money", 10)
	_ok(r.ok, "add deveria passar")
	_eq(r.changes, [{"variable": "global.money", "old": 30, "new": 40}] as Array[Dictionary], "mudanças")
	_eq(_read(sm, "global.money"), 40, "valor gravado")
	_eq(_signals.size(), 1, "um sinal")


func test_sequencia_enxerga_anterior() -> void:
	var sm := _sm()
	var r := sm.apply_effects([
		{"op": "add", "variable": "global.money", "value": 10},
		{"op": "set", "variable": "global.energy", "value": {"fn": "div", "args": [{"var": "global.money"}, 10]}},
	])
	_ok(r.ok, "efeitos deveriam passar: %s" % r.message)
	_eq(_read(sm, "global.energy"), 4, "energy lê o money já somado")


func test_mudancas_agregadas_por_variavel() -> void:
	var sm := _sm()
	var r := sm.apply_effects([
		{"op": "add", "variable": "global.money", "value": 5},
		{"op": "add", "variable": "global.money", "value": 5},
		{"op": "add", "variable": "global.energy", "value": -1},
		{"op": "add", "variable": "global.energy", "value": 1},
	])
	_ok(r.ok, "passa")
	_eq(r.changes, [{"variable": "global.money", "old": 30, "new": 40}] as Array[Dictionary], "uma mudança por variável; quem volta ao valor some")


func test_sem_mudanca_sem_sinal() -> void:
	var sm := _sm()
	var r := sm.write(&"set", "global.money", 30)
	_ok(r.ok and r.changes.is_empty(), "sem mudanças")
	_eq(_signals.size(), 0, "nenhum sinal")


func test_um_sinal_por_transacao() -> void:
	var sm := _sm()
	var tx := sm.begin_transaction()
	tx.add("global.money", 1).add("global.energy", -1).set_value("global.flag", true)
	var r := tx.commit()
	_ok(r.ok, "passa")
	_eq(_signals.size(), 1, "um sinal")
	_eq((_signals[0] as Array).size(), 3, "com as três mudanças")


# --- Tudo ou nada -----------------------------------------------------------

func test_rollback_total() -> void:
	var sm := _sm()
	var r := sm.apply_effects([
		{"op": "add", "variable": "global.energy", "value": -1},
		{"op": "add", "variable": "global.money", "value": 100},
	])
	_eq(r.error, VNErrors.CONSTRAINT_VIOLATION, "reject")
	_eq(_read(sm, "global.energy"), 10, "energy desfeito")
	_eq(_read(sm, "global.money"), 30, "money intacto")
	_eq(_signals.size(), 0, "sem sinal em falha")


func test_expect_confere() -> void:
	var sm := _sm()
	var r := sm.begin_transaction().expect("global.money", 30).add("global.money", 5).commit()
	_ok(r.ok, "expect confere")
	_eq(_read(sm, "global.money"), 35, "aplicado")


func test_expect_conflito_desfaz() -> void:
	var sm := _sm()
	var tx := sm.begin_transaction()
	tx.expect("global.money", 30).add("global.energy", -2).add("global.money", 1)
	sm.write(&"set", "global.money", 31)   # alguém escreveu entre begin e commit
	_signals.clear()
	var r := tx.commit()
	_eq(r.error, VNErrors.CONFLICT, "conflito")
	_eq(_read(sm, "global.energy"), 10, "nada aplicado")
	_eq(_read(sm, "global.money"), 31, "valor do outro escritor preservado")
	_eq(_signals.size(), 0, "sem sinal")


func test_expect_usa_valor_de_antes() -> void:
	var sm := _sm()
	var r := sm.begin_transaction().add("global.money", 5).expect("global.money", 30).commit()
	_ok(r.ok, "expect olha o valor de antes da transação, não o das próprias operações")


func test_transacao_encerrada() -> void:
	var sm := _sm()
	var tx := sm.begin_transaction()
	tx.add("global.money", 1)
	_ok(tx.commit().ok, "primeiro commit")
	_eq(tx.commit().error, VNErrors.INVALID_STATE, "segundo commit")
	var tx2 := sm.begin_transaction()
	tx2.add("global.money", 1)
	tx2.rollback()
	_eq(tx2.commit().error, VNErrors.INVALID_STATE, "commit após rollback")
	_eq(_read(sm, "global.money"), 31, "só o primeiro foi aplicado")


# --- Verificações 1 a 6 -----------------------------------------------------

func test_ordem_das_verificacoes() -> void:
	var sm := _sm()
	var eng := sm.modules().engine as FakeNarrativeEngine
	eng.set_phase(VNPhase.GAME_END)
	# INVALID_STATE (2) vem antes de VARIABLE_NOT_FOUND (3)
	_eq(sm.write(&"set", "global.nada", 1).error, VNErrors.INVALID_STATE, "2 antes de 3")
	eng.set_phase(VNPhase.SCENE_RUNNING)
	_eq(sm.write(&"set", "global.nada", 1).error, VNErrors.VARIABLE_NOT_FOUND, "3")
	# READ_ONLY (4) antes de TYPE_MISMATCH (7)
	_eq(sm.write(&"set", "global.rich", "x").error, VNErrors.READ_ONLY, "4 antes de 7")
	# SCOPE_INACTIVE (5) antes de PERMISSION_DENIED (6)
	_eq(sm.write(&"set", "chapter.days", 1, VNStateManager.plugin_caller(&"x")).error, VNErrors.SCOPE_INACTIVE, "5 antes de 6")
	# TYPE_MISMATCH (7) antes de CONSTRAINT_VIOLATION (9)
	_eq(sm.write(&"set", "global.mood", 3).error, VNErrors.TYPE_MISMATCH, "7 antes de 9")
	# OUT_OF_RANGE (8) antes de CONSTRAINT_VIOLATION (9)
	_eq(sm.write(&"multiply", "global.money", 9007199254740991).error, VNErrors.OUT_OF_RANGE, "8 antes de 9")
	# erro de operação (7) antes de CONFLICT (10)
	var r := sm.begin_transaction().expect("global.money", 99).add("global.flag", 1).commit()
	_eq(r.error, VNErrors.TYPE_MISMATCH, "7 antes de 10")


func test_invalid_state_por_fase() -> void:
	var sm := _sm()
	var eng := sm.modules().engine as FakeNarrativeEngine
	for p in [VNPhase.LOAD_GAME, VNPhase.GAME_END]:
		eng.set_phase(p)
		_eq(sm.write(&"add", "global.money", 1).error, VNErrors.INVALID_STATE, "fase %s" % p)
	eng.set_phase(VNPhase.TITLE)
	_ok(sm.write(&"add", "global.money", 1).ok, "TITLE permite")
	_eq(_read(sm, "global.money"), 31, "só a escrita permitida")


func test_invalid_state_avaliando() -> void:
	var sm := _sm()
	sm.set_evaluating(true)
	_eq(sm.write(&"add", "global.money", 1).error, VNErrors.INVALID_STATE, "durante avaliação")
	sm.set_evaluating(false)
	_ok(sm.write(&"add", "global.money", 1).ok, "depois da avaliação")


func test_somente_leitura() -> void:
	var sm := _sm()
	_eq(sm.write(&"set", "global.rich", 1).error, VNErrors.READ_ONLY, "derivada")
	_eq(sm.write(&"set", "sys.locale", "en").error, VNErrors.READ_ONLY, "sys.*")


func test_escopo_inativo() -> void:
	var sm := _sm()
	_eq(sm.write(&"set", "chapter.days", 1).error, VNErrors.SCOPE_INACTIVE, "sem capítulo")
	sm.modules().variables.enter_chapter(CH1)
	_ok(sm.write(&"set", "chapter.days", 1).ok, "com capítulo")


func test_permissao_plugin() -> void:
	var sm := _sm()
	var host := sm.modules().plugins as FakePluginHost
	host.writable[&"fishing"] = ["global.money"]
	host.readable[&"fishing"] = ["global.money"]
	var who := VNStateManager.plugin_caller(&"fishing")
	_ok(sm.write(&"add", "global.money", 1, who).ok, "variável concedida")
	_eq(sm.write(&"add", "global.energy", -1, who).error, VNErrors.PERMISSION_DENIED, "variável não concedida")
	_ok(sm.write(&"set", "plugin.fishing.best", 7, who).ok, "namespace próprio")
	_eq(sm.write(&"set", "plugin.fishing.best", 8, VNStateManager.plugin_caller(&"other")).error, VNErrors.PERMISSION_DENIED, "namespace de outro plugin")
	_eq(sm.read_value("global.money", -1, who), 31, "leitura concedida")
	_eq(sm.read_value("global.energy", -1, who), -1, "leitura negada devolve o fallback")


func test_permissao_conteudo_plugin_ns() -> void:
	var sm := _sm()
	_eq(sm.write(&"set", "plugin.fishing.best", 3).error, VNErrors.PERMISSION_DENIED, "conteúdo")
	_eq(sm.write(&"set", "plugin.fishing.best", 3, VNStateManager.CALLER_UI).error, VNErrors.PERMISSION_DENIED, "tela")
	_ok(sm.write(&"set", "plugin.fishing.best", 3, VNStateManager.CALLER_PREVIEW).ok, "preview")
	_ok(sm.write(&"set", "plugin.fishing.best", 4, VNStateManager.CALLER_RUNTIME).ok, "runtime")


# --- Tipos, intervalo, restrições -------------------------------------------

func test_tipos() -> void:
	var sm := _sm()
	_eq(sm.write(&"add", "global.flag", 1).error, VNErrors.TYPE_MISMATCH, "add em boolean")
	_eq(sm.write(&"toggle", "global.money").error, VNErrors.TYPE_MISMATCH, "toggle em integer")
	_eq(sm.write(&"set", "global.nick", 5).error, VNErrors.TYPE_MISMATCH, "string recebe número")
	_eq(sm.write(&"set", "global.money", "10").error, VNErrors.TYPE_MISMATCH, "integer recebe texto")
	_eq(sm.write(&"set", "global.flag", 1).error, VNErrors.TYPE_MISMATCH, "boolean recebe número")
	_eq(sm.write(&"add", "global.money", "1").error, VNErrors.TYPE_MISMATCH, "add com texto")
	_eq(sm.write(&"add", "global.money", true).error, VNErrors.TYPE_MISMATCH, "add com boolean")
	_eq(sm.write(&"jump", "global.money", 1).error, VNErrors.TYPE_MISMATCH, "operação desconhecida")
	var r := sm.write(&"set", "global.speed", 2)
	_eq(r.changes[0].new, 2.0, "integer em number vira number")


func test_fora_do_intervalo() -> void:
	var sm := _sm()
	_eq(sm.write(&"set", "global.speed", INF).error, VNErrors.OUT_OF_RANGE, "infinito")
	_eq(sm.write(&"set", "global.speed", NAN).error, VNErrors.OUT_OF_RANGE, "NaN")
	_eq(sm.write(&"multiply", "global.speed", 1e308 * 10.0).error, VNErrors.OUT_OF_RANGE, "operando infinito")
	_eq(sm.write(&"set", "global.energy", 1.0e20).error, VNErrors.OUT_OF_RANGE, "number grande demais para integer")
	_eq(sm.write(&"add", "global.energy", 9007199254740991).error, VNErrors.OUT_OF_RANGE, "soma fora do intervalo")
	_eq(_read(sm, "global.energy"), 10, "nada mudou")


func test_restricoes() -> void:
	var sm := _sm()
	_eq(sm.write(&"set", "global.money", -1).error, VNErrors.CONSTRAINT_VIOLATION, "reject abaixo do mínimo")
	_eq(sm.write(&"set", "global.money", 101).error, VNErrors.CONSTRAINT_VIOLATION, "reject acima do máximo")
	_ok(sm.write(&"set", "global.money", 100).ok, "limite exato passa")
	_eq(sm.write(&"set", "global.mood", "sad").error, VNErrors.CONSTRAINT_VIOLATION, "enum fora de values")
	_eq(sm.write(&"set", "global.tag", "abcd").error, VNErrors.CONSTRAINT_VIOLATION, "max_length com reject")
	_eq(sm.write(&"add", "global.energy", 5).changes.size(), 0, "clamp no máximo = sem mudança (10 → 10)")
	_eq(sm.write(&"set", "global.energy", -5).changes[0].new, 0, "clamp no mínimo")
	_eq(sm.write(&"set", "global.nick", "Alexandra").changes[0].new, "Alexa", "max_length corta")


func test_truncamento() -> void:
	var sm := _sm()
	_eq(sm.write(&"set", "global.energy", 3.9).changes[0].new, 3, "positivo em direção a zero")
	_eq(sm.write(&"set", "global.energy", -2.7).changes[0].new, 0, "negativo trunca para -2 e o mínimo corta em 0")
	var r := sm.apply_effects([{"op": "set", "variable": "global.energy", "value": {"fn": "div", "args": [7, 2]}}])
	_eq(r.changes[0].new, 3, "div 7/2 em integer")


func test_reset_e_toggle() -> void:
	var sm := _sm()
	sm.write(&"set", "global.energy", 2)
	var r := sm.apply_effects([{"op": "toggle", "variable": "global.flag"}, {"op": "reset", "variable": "global.energy"}])
	_ok(r.ok, "passa")
	_eq(r.changes, [
		{"variable": "global.flag", "old": false, "new": true},
		{"variable": "global.energy", "old": 2, "new": 10},
	] as Array[Dictionary], "toggle e reset")


func test_bindings_e_extra() -> void:
	var sm := _sm()
	var extra: Array[Dictionary] = [_setop("global.mood", "angry")]
	var r := sm.apply_effects([{"op": "set", "variable": "global.energy", "value": {"result": "hits"}}], {"result": {"hits": 4}}, VNStateManager.CALLER_CONTENT, extra)
	_ok(r.ok, "passa: %s" % r.message)
	_eq(_read(sm, "global.energy"), 4, "binding result")
	_eq(_read(sm, "global.mood"), "angry", "extra na mesma transação")
	var bad: Array[Dictionary] = [_setop("global.mood", "furious")]
	var r2 := sm.apply_effects([{"op": "add", "variable": "global.energy", "value": -1}], {}, VNStateManager.CALLER_CONTENT, bad)
	_eq(r2.error, VNErrors.CONSTRAINT_VIOLATION, "extra inválido")
	_eq(_read(sm, "global.energy"), 4, "efeito desfeito junto com o extra")


func test_erro_de_expressao() -> void:
	var sm := _sm()
	var r := sm.apply_effects([
		{"op": "add", "variable": "global.energy", "value": -1},
		{"op": "set", "variable": "global.energy", "value": {"fn": "div", "args": [1, 0]}},
	])
	_eq(r.error, VNErrors.OUT_OF_RANGE, "divisão por zero")
	_eq(_read(sm, "global.energy"), 10, "desfeito")


# --- Thread, leitura, sys, eventos ------------------------------------------

func test_wrong_thread() -> void:
	var sm := _sm()
	var out := [null, null]
	var th := Thread.new()
	th.start(func():
		out[0] = sm.write(&"add", "global.money", 1)
		out[1] = sm.read_value("global.money", -7))
	th.wait_to_finish()
	_ok(out[0] != null and out[0].error == VNErrors.WRONG_THREAD, "escrita recusada com WRONG_THREAD")
	_eq(out[1], -7, "leitura devolve o fallback")
	_eq(_read(sm, "global.money"), 30, "nada mudou")


func test_leitura() -> void:
	var sm := _sm()
	_eq(sm.read_value("global.money"), 30, "leitura")
	_eq(sm.read_value("global.nada", "fb"), "fb", "inexistente")
	_eq(sm.read_value("chapter.days", "fb"), "fb", "escopo inativo")
	_eq(sm.read_value("global.rich"), 30, "derivada")


func test_sistema_sem_sinal() -> void:
	var sm := _sm()
	sm.set_system_value("sys.save_modified", true)
	_eq(_signals.size(), 0, "sys.* não emite state_changed")
	_eq(_read(sm, "sys.save_modified"), true, "valor gravado")


func test_drena_eventos() -> void:
	var sm := _sm()
	var bus := sm.modules().events as FakeEventBus
	bus.emit("game.ping", {})
	_ok(bus.delivered.is_empty(), "fila ainda não entregue")
	sm.write(&"add", "global.money", 1)
	_eq(bus.delivered.size(), 1, "fim do commit drena a fila")
