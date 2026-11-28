class_name VNFlowStage
extends VNRuntimeStage
## Stage dos casos [code]flow[/code] (spec 08 §2.2): o [VNRuntimeStage] real, sem árvore, que além de
## guardar o palco registra o que o Narrative Engine mostra (fala, opções, hotspots) em [member log],
## na ordem, para o adaptador montar o traço. Não desenha botões: a entrada do jogador vem do
## adaptador, que chama [method VNNarrativeEngine.advance] e [method VNNarrativeEngine.choose].

## Registro: [code]{"text": s}[/code], [code]{"options": [{id, enabled}]}[/code].
var log: Array[Dictionary] = []
## O que o Engine espera do jogador: [code]line[/code], [code]choice[/code], [code]interact[/code] ou vazio.
var pending: String = ""


func show_line(line: Dictionary) -> void:
	super.show_line(line)
	log.append({"text": String(line.get("text", ""))})
	pending = "line"


func show_choices(_prompt: String, options: Array[Dictionary]) -> void:
	var out: Array = []
	for o in options:
		out.append({"id": String(o.id), "enabled": bool(o.enabled)})
	log.append({"options": out})
	pending = "choice"


func show_hotspots(hotspots: Array[Dictionary], exit_option: Dictionary = {}, _prompt: String = "") -> void:
	var out: Array = []
	for h in hotspots:
		out.append({"id": String(h.id), "enabled": bool(h.enabled)})
	if not exit_option.is_empty():
		out.append({"id": String(exit_option.id), "enabled": bool(exit_option.enabled)})
	log.append({"options": out})
	pending = "interact"
