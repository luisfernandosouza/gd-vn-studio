class_name VNRecordBoard
extends RefCounted
## Regra dos quadros de recordes (Plugin SDK §9.1): lista ordenada de marcas
## [code]{ score, at, meta? }[/code]. Funções puras, usadas pelo Save Manager e
## pelo adaptador de conformidade ([code]records.json[/code]).


## Insere [param score] em [param entries] (já ordenada) e devolve a posição
## alcançada (1…[param keep]) ou 0 se a marca não entra. Empate fica com a mais
## antiga: a nova entra depois das iguais. [param at] é a data UTC da marca.
static func insert(entries: Array, order: StringName, keep: int, score: float, at: String, meta: Dictionary = {}) -> int:
	var asc := order == &"asc"
	var pos := entries.size()
	for i in entries.size():
		var s: float = entries[i].score
		if (asc and score < s) or (not asc and score > s):
			pos = i
			break
	if pos >= keep:
		return 0
	var entry := {"score": score, "at": at}
	if not meta.is_empty():
		entry["meta"] = meta
	entries.insert(pos, entry)
	while entries.size() > keep:
		entries.pop_back()
	return pos + 1


## Reordena (estável: iguais ficam na ordem de antes) e corta em [param keep];
## serve quando o [code]order[/code] ou o [code]keep[/code] do quadro mudam no manifesto.
static func normalize(entries: Array, order: StringName, keep: int) -> void:
	var asc := order == &"asc"
	var sorted: Array = []
	for e in entries:
		if not e is Dictionary or not (e.get("score") is float or e.get("score") is int):
			continue
		var pos := sorted.size()
		for i in sorted.size():
			var s: float = sorted[i].score
			if (asc and e.score < s) or (not asc and e.score > s):
				pos = i
				break
		sorted.insert(pos, e)
	while sorted.size() > keep:
		sorted.pop_back()
	entries.assign(sorted)
