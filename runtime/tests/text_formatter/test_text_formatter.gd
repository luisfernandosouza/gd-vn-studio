extends SceneTree
## Testes unitários do formatador de texto (M1-07; RT §12.1, DM §9, §9.1, SDK §9.1):
##   godot --headless --path runtime --script res://tests/text_formatter/test_text_formatter.gd
## Os vetores de text.json cobrem a tabela; aqui ficam os casos de borda e a marcação. Sai com 1 se algo falhar.

var _fails := 0
var _checks := 0


func _init() -> void:
	_test_concat()
	_test_numbers()
	_test_format_resolution()
	_test_records()
	_test_interpolation()
	_test_markup()
	print("%d/%d verificações do formatador passaram" % [_checks - _fails, _checks])
	quit(1 if _fails > 0 else 0)


func _eq(got: Variant, want: Variant, what: String) -> void:
	_checks += 1
	if typeof(got) != typeof(want) or got != want:
		_fails += 1
		print("FALHOU %s: esperava %s, veio %s" % [what, want, got])


func _fmt(tag: String, formats: Dictionary = {}) -> VNTextFormatter:
	var f := VNTextFormatter.new()
	f.locale = tag
	f.number_formats = formats
	return f


func _test_concat() -> void:
	_eq(VNTextFormatter.concat_text(2), "2", "int")
	_eq(VNTextFormatter.concat_text(2.0), "2", "number sem fração")
	_eq(VNTextFormatter.concat_text(1.0 / 3.0), "0.3333333333333333", "menor representação")
	_eq(VNTextFormatter.concat_text(1234567.5), "1234567.5", "sem milhar")
	_eq(VNTextFormatter.concat_text(-0.5), "-0.5", "negativo")
	_eq(VNTextFormatter.concat_text(false), "false", "bool")
	_eq(VNTextFormatter.concat_text("oi"), "oi", "texto")
	_eq(VNTextFormatter.concat_text(1e21), "1e+21", "fora do intervalo de inteiros vai a notação científica")


func _test_numbers() -> void:
	var en := _fmt("en")
	_eq(en.format_number(0), "0", "zero")
	_eq(en.format_number(999), "999", "3 dígitos sem milhar")
	_eq(en.format_number(1000), "1,000", "4 dígitos com milhar")
	_eq(en.format_number(-1000.999), "-1,001", "arredonda 2 casas e limpa zero")
	_eq(en.format_number(0.999), "1", "999 vira 1")
	_eq(en.format_number(9999.999), "10,000", "vai-um atravessa o milhar")
	_eq(en.format_number(0.005), "0.01", "meio sobe")
	_eq(en.format_number(-0.005), "-0.01", "meio desce no negativo")
	_eq(en.format_number(9007199254740991), "9,007,199,254,740,991", "maior inteiro")
	_eq(_fmt("fr").format_number(1234.5), "1 234,5", "francês: espaço fino inseparável")
	_eq(_fmt("es").format_number(1234), "1234", "es: 4 dígitos")
	_eq(_fmt("es").format_number(-12345.5), "-12.345,5", "es: 5 dígitos")
	_eq(en.format_value(null), "", "variável ausente")
	_eq(en.format_value(true), "true", "bool")
	_eq(en.format_value("a [b]"), "a [b]", "texto passa como está (o escape é da interpolação)")
	_eq(en.format_number(INF), "Infinity", "não finito não quebra")


func _test_format_resolution() -> void:
	var over := {"pt": {"decimal": ",", "group": " "}, "pt-BR": {"decimal": "·", "group": "'", "min_grouping": 5}}
	_eq(_fmt("pt-BR", over).format_number(1234.5), "1234·5", "tag completa de number_formats vence a tabela")
	_eq(_fmt("pt-BR", over).format_number(12345.5), "12'345·5", "min_grouping do override")
	_eq(_fmt("pt-PT", over).format_number(1234.5), "1 234,5", "idioma-base de number_formats")
	_eq(_fmt("pt-PT").format_number(1234.5), "1,234.5", "idioma fora da tabela usa o inglês")
	_eq(_fmt("de-AT").format_number(1234.5), "1.234,5", "idioma-base da tabela")
	_eq(_fmt("ru", {"ru": {"decimal": ","}}).format_number(1234567.5), "1234567,5", "group ausente é vazio")
	_eq(_fmt("en").format_number(1234.5, "de"), "1.234,5", "tag explícita")


func _test_records() -> void:
	var en := _fmt("en")
	_eq(en.format_record(59999, "time_ms"), "0:59.99", "centésimos truncados")
	_eq(en.format_record(3600000, "time_ms"), "1:00:00.00", "uma hora")
	_eq(en.format_record(-5, "time_ms"), "0:00.00", "negativo vira zero")
	_eq(_fmt("de").format_record(62345, "time_ms"), "1:02,34", "separador decimal do idioma")
	_eq(en.format_record(1234567, "integer"), "1,234,567", "integer")
	_eq(en.format_record(12.345, "number"), "12.35", "number com 2 casas")
	_eq(en.format_record(7, "formato_novo"), "7", "formato desconhecido cai em número")


func _test_interpolation() -> void:
	var vars := {"global.money": 1234567, "global.rate": 2.5, "global.name": "A[b]", "global.flag": false}
	var reader := func(id: String) -> Variant: return vars.get(id)
	var pt := _fmt("pt-BR")
	_eq(pt.interpolate("R$ {global.money} a {global.rate}", reader), "R$ 1.234.567 a 2,5", "números pelo idioma")
	_eq(pt.interpolate("{ global.flag }", reader), "false", "espaços dentro das chaves")
	_eq(pt.interpolate("{global.name}", reader), "A[[b]]", "valor escapado para a marcação")
	_eq(pt.interpolate("{{global.money}}", reader), "{global.money}", "chaves literais")
	_eq(pt.interpolate("a {{ b }} c", reader), "a { b } c", "duplas")
	_eq(pt.interpolate("sem fechar {x", reader), "sem fechar {x", "abertura sem fechamento passa")
	_eq(pt.interpolate("{x}"), "", "sem leitor é vazio")
	_eq(pt.interpolate("sem nada"), "sem nada", "sem chaves")
	_eq(pt.interpolate_args("Peixes: {count}/{max}", {"count": 3, "max": 1500}), "Peixes: 3/1.500", "args do ctx.i18n.text")


func _test_markup() -> void:
	_eq(VNTextFormatter.escape_markup("[b]x[/b]"), "[[b]]x[[/b]]", "escape")
	_eq(VNTextFormatter.strip_markup("[b]Oi[/b] [[x]] [pause=1]!"), "Oi [x] !", "strip")
	_eq(VNTextFormatter.to_bbcode("[b]a[/b][pause=1][color=#ff0000]b[/color][[c]]"), "[b]a[/b][color=#ff0000]b[/color][lb]c[rb]", "bbcode")
	_eq(VNTextFormatter.to_bbcode("[speed=2]a[/speed][shake]b"), "ab", "marcas de digitação e desconhecidas somem")
	for ok in ["", "oi", "[b]a[/b]", "[i][b]a[/b][/i]", "[color=#aBc012]x[/color]", "[pause=0.5]", "[pause=0]", "[speed=2]x[/speed]", "[speed=0.1]x[/speed]", "[[ ]]", "[b]a[[b]]c[/b]"]:
		_eq(VNTextFormatter.validate_markup(ok), "", "válida: " + ok)
	for bad in ["[b]oi", "oi[/b]", "[b]a[/i]", "[shake]x[/shake]", "[color=azul]x[/color]", "[color]x[/color]", "[color=#fff]x[/color]", "[pause=abc]", "[pause=11]", "[speed=0.05]x[/speed]", "[speed=11]x[/speed]", "[b=1]x[/b]", "[pause", "[b][i]x[/b][/i]", "[]"]:
		_eq(VNTextFormatter.validate_markup(bad) != "", true, "inválida: " + bad)
