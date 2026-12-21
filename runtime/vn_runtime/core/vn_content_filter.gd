class_name VNContentFilter
extends RefCounted
## Modo stream (RT §5.5): o valor efetivo e o repasse aos módulos. O boot do jogo
## e o Preview usam o mesmo caminho, para nenhum módulo ficar com o valor antigo.


## Modo stream efetivo: sempre ligado na edição censurada (BS §5.4); senão a
## configuração do jogador, senão [code]project.content_filter.default[/code].
static func is_enabled(modules: VNModules, project: Dictionary) -> bool:
	var cf: Dictionary = project.get("content_filter", {})
	if String(cf.get("edition", "standard")) == "censored":
		return true
	var v: Variant = modules.ui.get_setting(&"content_filter") if modules.ui != null else null
	if v is bool:
		return v
	return bool(cf.get("default", false))


## Passa o valor atual a todos os módulos, sem evento (boot e [code]preview.load[/code]).
static func apply(modules: VNModules, enabled: bool) -> void:
	_apply_presentation(modules, enabled)
	modules.engine.content_filter_changed(enabled)


## O jogador ligou ou desligou o modo: palco, áudio e assets mudam, sai
## [code]sys.content_filter_changed[/code] (RT §7.1) e a fala atual reaparece no
## novo modo. Vale em qualquer fase: um jogo começado depois usa o valor novo.
static func change(modules: VNModules, enabled: bool) -> void:
	_apply_presentation(modules, enabled)
	modules.events.emit("sys.content_filter_changed", {"enabled": enabled}, VNEventBus.SOURCE_SYS)
	modules.events.drain()
	modules.engine.content_filter_changed(enabled)


## Os assets antes do palco: o palco redesenha com a resolução nova.
static func _apply_presentation(modules: VNModules, enabled: bool) -> void:
	modules.state.set_system_value("sys.ui.content_filter", enabled)
	modules.assets.set_content_filter(enabled)
	modules.stage.set_content_filter(enabled)
	modules.audio.set_content_filter(enabled)
