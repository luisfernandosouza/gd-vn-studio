extends VNCaseAdapter
## [code]record[/code] (spec 08 §2.2; Plugin SDK §9.1): insere a marca no quadro com
## [VNRecordBoard] e, se o caso traz [code]display[/code], formata cada marca com
## [method VNTextFormatter.format_record] no idioma do caso.


func kinds() -> PackedStringArray:
	return ["record"]


func run(c: Dictionary) -> Dictionary:
	var board: Dictionary = c.get("board", {})
	var entries: Array = []
	for e in c.get("entries", []):
		entries.append((e as Dictionary).duplicate(true))
	var sub: Dictionary = c.get("submit", {})
	var rank := VNRecordBoard.insert(entries, StringName(board.get("order", "desc")), int(board.get("keep", 10)),
		float(sub.get("score", 0)), String(sub.get("at", "")), sub.get("meta", {}))
	var out := {"rank": rank, "entries": entries}
	if (c.get("expect", {}) as Dictionary).has("display"):
		var f := VNTextFormatter.new()
		f.locale = String(c.get("locale", "en"))
		var shown: Array = []
		for e in entries:
			shown.append(f.format_record(e.score, String(board.get("format", "integer"))))
		out["display"] = shown
	return result(out)
