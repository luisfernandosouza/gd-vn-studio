class_name VNPluginTest
extends RefCounted
## Base dos testes de runtime de um plugin (Plugin SDK §12.1). Os testes ficam em
## [code]tests/runtime/[/code], em scripts [code]test_*.gd[/code] que estendem esta
## classe; cada método [code]test_*[/code] é um caso, pode usar [code]await[/code] e
## roda com o [VNPluginTestRunner] ([code]vnplugin test[/code]).
##
## [codeblock]
## extends VNPluginTest
##
## func test_perde_sem_input() -> void:
##     var h := VNTestHarness.new("res://vn_plugins/fishing/plugin.json", {"seed": 42})
##     var r := await h.run_activity(&"fishing_game", {"difficulty": "easy"})
##     assert_eq(r.outcome, &"lost")
## [/codeblock]
##
## As verificações não interrompem o método: registram a falha e o teste segue,
## para o relatório mostrar tudo o que quebrou de uma vez.

## Falhas do caso em curso, uma linha cada.
var failures: Array[String] = []


## Chamado antes de cada [code]test_*[/code].
func before_each() -> void:
	pass


## Chamado depois de cada [code]test_*[/code], mesmo com falhas.
func after_each() -> void:
	pass


## Igualdade por valor: números comparam por valor ([code]3 == 3.0[/code]),
## [String] e [StringName] se equivalem, e dicionários e listas comparam o conteúdo.
func assert_eq(got: Variant, want: Variant, message: String = "") -> void:
	if not _equal(got, want):
		_fail("esperado %s, veio %s" % [_show(want), _show(got)], message)


func assert_ne(got: Variant, unwanted: Variant, message: String = "") -> void:
	if _equal(got, unwanted):
		_fail("esperado algo diferente de %s" % _show(unwanted), message)


func assert_true(cond: bool, message: String = "") -> void:
	if not cond:
		_fail("esperado true", message)


func assert_false(cond: bool, message: String = "") -> void:
	if cond:
		_fail("esperado false", message)


func assert_null(value: Variant, message: String = "") -> void:
	if value != null:
		_fail("esperado null, veio %s" % _show(value), message)


func assert_not_null(value: Variant, message: String = "") -> void:
	if value == null:
		_fail("esperado um valor, veio null", message)


## Valores reais iguais com a tolerância [param epsilon].
func assert_almost_eq(got: float, want: float, epsilon: float = 0.0001, message: String = "") -> void:
	if absf(got - want) > epsilon:
		_fail("esperado %s ± %s, veio %s" % [want, epsilon, got], message)


## Falha o caso incondicionalmente.
func fail(message: String) -> void:
	_fail(message, "")


func _fail(what: String, message: String) -> void:
	failures.append("%s: %s" % [message, what] if not message.is_empty() else what)


static func _show(value: Variant) -> String:
	return "%s (%s)" % [var_to_str(value), type_string(typeof(value))]


static func _equal(a: Variant, b: Variant) -> bool:
	var ta := typeof(a)
	var tb := typeof(b)
	if ta in [TYPE_STRING, TYPE_STRING_NAME] and tb in [TYPE_STRING, TYPE_STRING_NAME]:
		return str(a) == str(b)
	if ta in [TYPE_INT, TYPE_FLOAT] and tb in [TYPE_INT, TYPE_FLOAT]:
		return a == b
	if ta == TYPE_DICTIONARY and tb == TYPE_DICTIONARY:
		if (a as Dictionary).size() != (b as Dictionary).size():
			return false
		for k in a:
			if not (b as Dictionary).has(k) or not _equal(a[k], b[k]):
				return false
		return true
	if ta == TYPE_ARRAY and tb == TYPE_ARRAY:
		if (a as Array).size() != (b as Array).size():
			return false
		for i in (a as Array).size():
			if not _equal(a[i], b[i]):
				return false
		return true
	if ta != tb:
		return false
	return a == b
