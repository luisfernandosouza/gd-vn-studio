class_name VNActivityResult
extends RefCounted
## Resultado de uma atividade rodada pelo [VNTestHarness] ou pela [VNSandbox]
## (Plugin SDK §12.1): [code]{ outcome, payload, failed, reason, seconds }[/code].
##
## - [member outcome]: o outcome do [code]complete[/code]; no pulo, o
##   [code]default_outcome[/code] da atividade (o payload é vazio e o
##   [code]on_result.effects[/code] não se aplica, SDK §6); na saída do jogador
##   (modo livre), [code]&"cancelled"[/code]; se [member failed], vazio.
## - [member failed]: o plugin chamou [code]fail[/code], completou com um outcome
##   que a atividade não declara, não carregou, ou a atividade estourou o tempo
##   máximo do teste. [member reason] diz qual.
## - [member seconds]: segundos de relógio virtual desde o início da atividade.

var outcome: StringName = &""
var payload: Dictionary = {}
var failed: bool = false
var reason: String = ""
var seconds: float = 0.0
## A atividade terminou por pulo ([code]skip_activity_after[/code] ou o botão Pular).
var skipped: bool = false


static func completed(p_outcome: StringName, p_payload: Dictionary, p_seconds: float) -> VNActivityResult:
	var r := VNActivityResult.new()
	r.outcome = p_outcome
	r.payload = p_payload
	r.seconds = p_seconds
	return r


static func failure(p_reason: String, p_seconds: float = 0.0) -> VNActivityResult:
	var r := VNActivityResult.new()
	r.failed = true
	r.reason = p_reason
	r.seconds = p_seconds
	return r


func _to_string() -> String:
	if failed:
		return "VNActivityResult(failed: %s, %.2fs)" % [reason, seconds]
	return "VNActivityResult(%s %s, %.2fs%s)" % [outcome, payload, seconds, ", pulada" if skipped else ""]
