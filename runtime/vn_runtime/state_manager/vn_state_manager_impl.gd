class_name VNStateManagerImpl
extends VNStateManager
## State Manager real (tarefa M1-06): única porta de escrita do estado narrativo.
##
## Implementa o contrato [VNStateManager] (M0-07). Toda escrita, isolada, em transação ou em lista
## de efeitos, passa pelas verificações do RT §6.2 na ordem de [constant VNErrors.WRITE_CHECK_ORDER]
## e é tudo ou nada (RT §6.1; DM §6.2):
##
## - cada operação é validada e aplicada em sequência, para que o efeito seguinte enxergue o
##   resultado do anterior (DM §6.2); cada valor anterior fica num registro de desfazer;
## - a primeira falha desfaz tudo, na ordem inversa, e devolve só o erro (nenhuma variável muda);
## - [code]expect[/code] compara com o valor de antes da transação (verificação 10) e, se não
##   confere, desfaz também;
## - em sucesso emite [signal VNStateManager.state_changed] uma vez e drena o Event Bus (RT §6.4,
##   §7.2). Uma variável alterada mais de uma vez aparece numa só mudança, do valor de antes ao final;
##   quem acaba no valor de antes não aparece.
##
## Truncamento: [code]number[/code] gravado em [code]integer[/code] vai em direção a zero (DM §6.2).
## [code]min[/code]/[code]max[/code] e [code]max_length[/code] cortam por padrão
## ([code]on_overflow: clamp[/code]); com [code]reject[/code] viram [code]CONSTRAINT_VIOLATION[/code],
## e valor fora de [code]values[/code] é sempre violação.

const MAX_INT := 9007199254740991   ## 2^53 − 1 (RT §12.1)

## Sem log de leituras recusadas (testes). Em debug e em release o log fica ligado (RT §6.1, SDK §5.2).
var quiet: bool = false

var _evaluating: bool = false


func read_value(id: String, fallback: Variant = null, caller: StringName = CALLER_CONTENT) -> Variant:
	if not _on_main_thread():
		if not quiet:
			push_warning("State Manager: leitura de %s fora da thread principal (WRONG_THREAD)" % id)
		return fallback
	var vars := modules().variables
	var err := _check_read(vars, id, caller)
	if err != &"":
		if not quiet:
			push_warning("State Manager: leitura de %s recusada (%s)" % [id, err])
		return fallback
	return vars.read(id, fallback)


func write(op: StringName, id: String, value: Variant = null, caller: StringName = CALLER_CONTENT) -> VNResult:
	var tx := begin_transaction(caller)
	tx.ops.append({"op": op, "variable": id, "value": value})
	return commit_transaction(tx)


func commit_transaction(tx: VNStateTransaction) -> VNResult:
	return _run(tx.ops, tx.expectations, tx.caller, {}, false)


func apply_effects(effects: Array, bindings: Dictionary = {}, caller: StringName = CALLER_CONTENT, extra: Array[Dictionary] = []) -> VNResult:
	var ops: Array[Dictionary] = []
	ops.append_array(effects)
	ops.append_array(extra)
	return _run(ops, [], caller, bindings, true)


func set_system_value(id: String, value: Variant) -> void:
	modules().variables.store(id, value)


func set_evaluating(evaluating: bool) -> void:
	_evaluating = evaluating


# --- Transação ----------------------------------------------------------------------------------

## [param evaluate]: os [code]value[/code] são expressões do conteúdo (DM §6.2), avaliadas pelo
## Condition Evaluator com [param bindings], depois das operações anteriores já aplicadas.
func _run(ops: Array, expectations: Array, caller: StringName, bindings: Dictionary, evaluate: bool) -> VNResult:
	if not _on_main_thread():
		return VNResult.failure(VNErrors.WRONG_THREAD, "escrita fora da thread principal")
	var m := modules()
	var vars := m.variables
	var undo: Array[Dictionary] = []   # [{ variable, old }] na ordem de aplicação
	var originals := {}                # variável → valor antes da transação
	var order: Array[String] = []      # variáveis na ordem da primeira alteração

	for op in ops:
		var id := String(op.get("variable", ""))
		var gate := _check_write_target(vars, id, caller)
		if gate != &"":
			_rollback(vars, undo)
			return VNResult.failure(gate, id)
		var kind := StringName(op.get("op", ""))
		var raw: Variant = op.get("value")
		if evaluate and op.has("value"):
			var target := StringName(vars.get_definition(id).get("type", ""))
			var ev := m.conditions.evaluate_expression(raw, bindings, &"string" if target == &"enum" else target, true)
			if not ev.ok:
				_rollback(vars, undo)
				return VNResult.failure(ev.error, ev.message)
			raw = ev.value
		var old: Variant = vars.read(id)
		var computed := _compute(vars.get_definition(id), kind, old, raw, op.has("value"))
		if not computed.ok:
			_rollback(vars, undo)
			return VNResult.failure(computed.error, "%s: %s" % [id, computed.message])
		if not originals.has(id):
			originals[id] = old
			order.append(id)
		undo.append({"variable": id, "old": old})
		vars.store(id, computed.value)

	for x in expectations:
		var xid := String(x.variable)
		if not vars.has(xid):
			_rollback(vars, undo)
			return VNResult.failure(VNErrors.VARIABLE_NOT_FOUND, xid)
		var before: Variant = originals[xid] if originals.has(xid) else vars.read(xid)
		if not _same(before, x.value):
			_rollback(vars, undo)
			return VNResult.failure(VNErrors.CONFLICT, "%s mudou antes do commit" % xid)

	var changes: Array[Dictionary] = []
	for id in order:
		var now: Variant = vars.read(id)
		if not _same(originals[id], now):
			changes.append({"variable": id, "old": originals[id], "new": now})
	if not changes.is_empty():
		last_caller = caller
		state_changed.emit(changes)
	if m.events != null:
		m.events.drain()
	return VNResult.success(changes)


func _rollback(vars: VNVariableManager, undo: Array[Dictionary]) -> void:
	for i in range(undo.size() - 1, -1, -1):
		vars.store(undo[i].variable, undo[i].old)


# --- Verificações 1–6 ---------------------------------------------------------------------------

## Verificações 2 a 6 de uma escrita (a 1 é feita antes, em [method _run]).
func _check_write_target(vars: VNVariableManager, id: String, caller: StringName) -> StringName:
	var m := modules()
	if _evaluating:
		return VNErrors.INVALID_STATE
	if m.engine != null and m.engine.phase() in [VNPhase.LOAD_GAME, VNPhase.GAME_END]:
		return VNErrors.INVALID_STATE
	if not vars.has(id):
		return VNErrors.VARIABLE_NOT_FOUND
	if vars.is_read_only(id):
		return VNErrors.READ_ONLY
	if not vars.is_scope_active(id):
		return VNErrors.SCOPE_INACTIVE
	if not _may_write(id, caller):
		return VNErrors.PERMISSION_DENIED
	return &""


func _check_read(vars: VNVariableManager, id: String, caller: StringName) -> StringName:
	if not vars.has(id):
		return VNErrors.VARIABLE_NOT_FOUND
	if not vars.is_scope_active(id):
		return VNErrors.SCOPE_INACTIVE
	var plugin := caller_plugin(caller)
	if plugin != &"" and not _is_own(plugin, id) and not modules().plugins.can_read_variable(plugin, id):
		return VNErrors.PERMISSION_DENIED
	return &""


## Permissão de escrita (verificação 6; DM §4.6): plugins pelo Plugin Host; conteúdo e telas nunca
## escrevem em [code]plugin.*[/code] (variáveis do plugin são só leitura para o projeto).
func _may_write(id: String, caller: StringName) -> bool:
	var plugin := caller_plugin(caller)
	if plugin != &"":
		return _is_own(plugin, id) or modules().plugins.can_write_variable(plugin, id)
	if caller in [CALLER_CONTENT, CALLER_UI]:
		return not id.begins_with("plugin.")
	return true


static func _is_own(plugin: StringName, id: String) -> bool:
	return id.begins_with("plugin.%s." % plugin)


static func _on_main_thread() -> bool:
	return OS.get_thread_caller_id() == OS.get_main_thread_id()


# --- Verificações 7 a 9 -------------------------------------------------------------------------

## Calcula o novo valor de uma operação. Devolve [code]{ok, value}[/code] ou [code]{ok: false, error, message}[/code].
func _compute(def: Dictionary, op: StringName, old: Variant, operand: Variant, has_value: bool) -> Dictionary:
	var type := StringName(def.get("type", ""))
	var value: Variant
	match op:
		&"reset":
			return _ok(def.get("default", VNValue.default_of(type)))
		&"toggle":
			if type != &"boolean":
				return _fail(VNErrors.TYPE_MISMATCH, "toggle exige boolean, a variável é %s" % type)
			return _ok(not bool(old))
		&"set":
			if not has_value:
				return _fail(VNErrors.TYPE_MISMATCH, "set exige value")
			value = operand
		&"add", &"subtract", &"multiply":
			if type not in [&"integer", &"number"]:
				return _fail(VNErrors.TYPE_MISMATCH, "%s exige integer ou number, a variável é %s" % [op, type])
			if not has_value or not _is_numeric(operand):
				return _fail(VNErrors.TYPE_MISMATCH, "%s exige valor numérico" % op)
			var arith := _arith(op, old, operand)
			if not arith.ok:
				return arith
			value = arith.value
		_:
			return _fail(VNErrors.TYPE_MISMATCH, "operação desconhecida: %s" % op)

	var typed := _coerce(type, value)
	if not typed.ok:
		return typed
	return _constrain(def.get("constraints", {}), type, typed.value)


## Aritmética de [code]add[/code], [code]subtract[/code] e [code]multiply[/code] (RT §12.1): inteiro com
## inteiro fica inteiro e confere o intervalo; qualquer [code]number[/code] faz o resultado ser real.
static func _arith(op: StringName, a: Variant, b: Variant) -> Dictionary:
	if typeof(a) == TYPE_INT and typeof(b) == TYPE_INT:
		var wide: float
		match op:
			&"add": wide = float(a) + float(b)
			&"subtract": wide = float(a) - float(b)
			_: wide = float(a) * float(b)
		if absf(wide) > float(MAX_INT):
			return _fail(VNErrors.OUT_OF_RANGE, "resultado fora de ±(2^53 − 1)")
		match op:
			&"add": return _ok(a + b)
			&"subtract": return _ok(a - b)
			_: return _ok(a * b)
	var x := float(a)
	var y := float(b)
	var r: float
	match op:
		&"add": r = x + y
		&"subtract": r = x - y
		_: r = x * y
	if is_nan(r) or is_inf(r):
		return _fail(VNErrors.OUT_OF_RANGE, "resultado não finito")
	return _ok(r)


## Leva o valor ao tipo da variável (verificações 7 e 8).
static func _coerce(type: StringName, v: Variant) -> Dictionary:
	match type:
		&"integer":
			if not _is_numeric(v):
				return _fail(VNErrors.TYPE_MISMATCH, "esperava integer")
			if typeof(v) == TYPE_INT:
				if absi(v) > MAX_INT:
					return _fail(VNErrors.OUT_OF_RANGE, "fora de ±(2^53 − 1)")
				return _ok(v)
			var f := float(v)
			if is_nan(f) or is_inf(f) or absf(f) > float(MAX_INT):
				return _fail(VNErrors.OUT_OF_RANGE, "conversão de number para integer fora do intervalo")
			return _ok(int(f))   # int() trunca em direção a zero
		&"number":
			if not _is_numeric(v):
				return _fail(VNErrors.TYPE_MISMATCH, "esperava number")
			var g := float(v)
			if is_nan(g) or is_inf(g):
				return _fail(VNErrors.OUT_OF_RANGE, "number não finito")
			return _ok(g)
		&"boolean":
			if typeof(v) != TYPE_BOOL:
				return _fail(VNErrors.TYPE_MISMATCH, "esperava boolean")
			return _ok(v)
		&"string", &"enum":
			if typeof(v) != TYPE_STRING and typeof(v) != TYPE_STRING_NAME:
				return _fail(VNErrors.TYPE_MISMATCH, "esperava %s" % type)
			return _ok(String(v))
	return _fail(VNErrors.TYPE_MISMATCH, "tipo de variável desconhecido: %s" % type)


## Restrições (verificação 9; DM §4.2, §6.2).
static func _constrain(c: Dictionary, type: StringName, v: Variant) -> Dictionary:
	var reject: bool = String(c.get("on_overflow", "clamp")) == "reject"
	match type:
		&"integer", &"number":
			var lo: Variant = c.get("min")
			var hi: Variant = c.get("max")
			if lo != null and v < lo:
				if reject:
					return _fail(VNErrors.CONSTRAINT_VIOLATION, "abaixo do mínimo (%s)" % lo)
				v = _coerce(type, lo).value
			elif hi != null and v > hi:
				if reject:
					return _fail(VNErrors.CONSTRAINT_VIOLATION, "acima do máximo (%s)" % hi)
				v = _coerce(type, hi).value
		&"string":
			var limit: Variant = c.get("max_length")
			if limit != null and String(v).length() > int(limit):
				if reject:
					return _fail(VNErrors.CONSTRAINT_VIOLATION, "texto acima de max_length (%s)" % limit)
				v = String(v).substr(0, int(limit))
		&"enum":
			var allowed: Array = c.get("values", [])
			if not allowed.has(v):
				return _fail(VNErrors.CONSTRAINT_VIOLATION, "valor fora de values: %s" % v)
	return _ok(v)


# --- Utilitários --------------------------------------------------------------------------------

static func _is_numeric(v: Variant) -> bool:
	return typeof(v) == TYPE_INT or typeof(v) == TYPE_FLOAT


## Igualdade de valores de variável: inteiro e real se comparam pelo valor.
static func _same(a: Variant, b: Variant) -> bool:
	if _is_numeric(a) and _is_numeric(b):
		return float(a) == float(b)
	return a == b


static func _ok(v: Variant) -> Dictionary:
	return {"ok": true, "value": v}


static func _fail(code: StringName, message: String) -> Dictionary:
	return {"ok": false, "error": code, "message": message}
