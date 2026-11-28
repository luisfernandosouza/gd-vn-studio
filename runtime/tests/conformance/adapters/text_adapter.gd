extends VNCaseAdapter
## [code]text[/code] (spec 08 §2.2; DM §6.1.1, §9; RT §12.1; SDK §9.1): [code]concat[/code] (conversão
## para texto, sem idioma), [code]interpolation[/code] (número pela tabela do idioma e por
## [code]number_formats[/code]) e [code]record[/code] (marca de recorde pelo [code]format[/code] do quadro).
## Chama o [VNTextFormatter] direto: o formatador é um serviço, não um módulo trocável. O
## [code]value[/code] é um literal ([code]2[/code] é integer, [code]2.5[/code] é number) ou
## [code]{type, value}[/code], que força o tipo ([code]number[/code] com valor inteiro).


func kinds() -> PackedStringArray:
	return ["text"]


func run(c: Dictionary) -> Dictionary:
	var f := VNTextFormatter.new()
	f.locale = String(c.get("locale", "en"))
	f.number_formats = c.get("number_formats", {})
	var value: Variant = _value(c.get("value"))
	match String(c.get("mode", "")):
		"concat":
			return result({"text": VNTextFormatter.concat_text(value)})
		"interpolation":
			return result({"text": f.format_value(value)})
		"record":
			return result({"text": f.format_record(value, String(c.get("format", "")))})
	return skip("modo de text desconhecido: %s" % c.get("mode"))


static func _value(v: Variant) -> Variant:
	if v is Dictionary and v.has("type"):
		var raw: Variant = v.get("value")
		return float(raw) if String(v["type"]) == "number" and (raw is int or raw is float) else raw
	return v
