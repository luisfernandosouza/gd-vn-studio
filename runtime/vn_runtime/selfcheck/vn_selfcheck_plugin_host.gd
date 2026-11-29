extends VNPluginHostImpl
## Plugin Host do selfcheck (BS §12 passo 4): igual ao real, menos as atividades.
##
## Uma atividade da história completa na hora com o [code]default_outcome[/code]
## (ou o primeiro de [code]outcomes[/code]) e payload vazio, sem rodar o plugin
## (o jogador não está lá para jogá-la). Sem [code]class_name[/code] de propósito.

## Atividades completadas na hora.
var activities_run := 0


func start_activity(activity: StringName, _params: Dictionary, _mode: StringName = MODE_STORY) -> VNResult:
	var ns := StringName(String(activity).get_slice(".", 0))
	if not is_loaded(ns):
		return VNResult.failure(VNErrors.INVALID_STATE, "plugin %s não carregado" % ns)
	var decl := _activity_decl(ns, String(activity).get_slice(".", 1))
	if decl.is_empty():
		return VNResult.failure(VNErrors.INVALID_STATE, "atividade %s não declarada" % activity)
	var outcome := String(decl.get("default_outcome", ""))
	if outcome.is_empty():
		var outcomes: Array = decl.get("outcomes", [])
		outcome = String(outcomes[0]) if not outcomes.is_empty() else ""
	activities_run += 1
	(func(): activity_ended.emit(STATUS_COMPLETED, StringName(outcome), {})).call_deferred()
	return VNResult.success()
