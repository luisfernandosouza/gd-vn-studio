extends VNRuntimeStage
## Palco do selfcheck (BS §12 passo 4): não desenha nada e joga sozinho.
##
## Falas avançam, escolhas pegam a primeira opção habilitada e [code]interact[/code]
## pega o primeiro hotspot habilitado ainda não usado (depois, a saída). As respostas
## saem pelos mesmos sinais do palco real ([signal VNStage.advanced],
## [signal VNStage.option_selected]), uma frame depois, para o Narrative Engine
## nunca ser chamado de dentro dele mesmo. Não tem [code]class_name[/code] de
## propósito: não é um módulo do jogo e não deve ser achado como o Stage real.

## Falas mostradas.
var lines_shown := 0
## Escolhas e hotspots respondidos.
var choices_made := 0
## O selfcheck terminou: o palco para de responder.
var stopped := false
## Causa de falha de uma escolha que não dá para responder (vazia se está tudo bem).
var failure := ""
## Emitido quando o palco não consegue responder ([member failure] preenchido).
signal stuck()

var _picked := {}   # "cena/hotspot" → true


func show_line(_line: Dictionary) -> void:
	lines_shown += 1
	_later(func(): advanced.emit())


func show_choices(_prompt: String, options: Array[Dictionary]) -> void:
	for o in options:
		if bool(o.get("enabled", true)):
			_answer(String(o.id))
			return
	_give_up("escolha sem nenhuma opção habilitada")


func show_hotspots(hotspots: Array[Dictionary], exit_option: Dictionary = {}, _prompt: String = "") -> void:
	var scene := String(modules().engine.current_scene())
	for h in hotspots:
		var key := "%s/%s" % [scene, h.id]
		if bool(h.get("enabled", true)) and not _picked.has(key):
			_picked[key] = true
			_answer(String(h.id))
			return
	if not exit_option.is_empty():
		_answer(String(exit_option.id))
		return
	_give_up("interact sem hotspot habilitado nem saída")


func clear_interaction() -> void:
	pass


func _answer(option_id: String) -> void:
	choices_made += 1
	_later(func(): option_selected.emit(option_id))


func _give_up(cause: String) -> void:
	failure = cause
	stuck.emit()


func _later(action: Callable) -> void:
	var tree := Engine.get_main_loop() as SceneTree
	if tree == null:
		return
	tree.process_frame.connect(func():
		if not stopped:
			action.call(), CONNECT_ONE_SHOT)
