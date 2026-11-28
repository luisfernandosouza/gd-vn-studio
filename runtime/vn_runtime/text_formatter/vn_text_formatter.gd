class_name VNTextFormatter
extends RefCounted
## Formatador de texto e interpolação (RT §12.1; DM §9, §9.1; SDK §9.1; tarefa M1-07).
##
## Serviço sem estado de jogo e sem dublê (como o [VNGameRng]): converte valores em texto
## ([method concat_text]), formata números pela tabela por idioma e por
## [code]project.json → settings.number_formats[/code] ([method format_number]), interpola
## [code]{variavel}[/code] com [code]{{[/code] e [code]}}[/code] literais ([method interpolate]),
## mostra as marcas dos recordes ([method format_record]) e trata a marcação mínima do DM §9.1
## ([method escape_markup], [method to_bbcode], [method strip_markup], [method validate_markup]).
## Não depende de ICU nem de [code]Intl[/code]: a tabela é do runtime e vale igual no nativo e na Web.
##
## O arredondamento e a conversão numérica ficam em [VNValue] ([method VNValue.round_decimal],
## [method VNValue.to_text]), a mesma base do Condition Evaluator; aqui só entram os separadores.

## Formato de número por idioma (RT §12.1): decimal, milhar e mínimo de dígitos da parte inteira
## para usar o separador de milhar. Idioma fora da tabela usa o do inglês.
const NUMBER_FORMATS := {
	"en": {"decimal": ".", "group": ",", "min_grouping": 4},
	"ja": {"decimal": ".", "group": ",", "min_grouping": 4},
	"zh-Hans": {"decimal": ".", "group": ",", "min_grouping": 4},
	"zh-Hant": {"decimal": ".", "group": ",", "min_grouping": 4},
	"pt-BR": {"decimal": ",", "group": ".", "min_grouping": 4},
	"it": {"decimal": ",", "group": ".", "min_grouping": 4},
	"de": {"decimal": ",", "group": ".", "min_grouping": 4},
	"es": {"decimal": ",", "group": ".", "min_grouping": 5},
	"fr": {"decimal": ",", "group": " ", "min_grouping": 4},
}

## Casas decimais máximas na interpolação (RT §12.1).
const DECIMAL_PLACES := 2

## Idioma usado por [method format_number], [method interpolate] e [method format_record] (tag BCP 47).
var locale: String = "en"
## [code]project.json → settings.number_formats[/code]: tag → [code]{decimal, group, min_grouping}[/code].
## Tem precedência sobre [constant NUMBER_FORMATS].
var number_formats: Dictionary = {}


# --- Números -------------------------------------------------------------------

## Formato (decimal, group, min_grouping) do idioma [param tag]: [code]number_formats[/code] pela tag
## completa, a tabela pela tag completa, [code]number_formats[/code] pelo idioma-base (antes do
## primeiro [code]-[/code]), a tabela pelo idioma-base e por fim o inglês.
func format_for(tag: String) -> Dictionary:
	if number_formats.has(tag):
		return _with_defaults(number_formats[tag])
	if NUMBER_FORMATS.has(tag):
		return NUMBER_FORMATS[tag]
	var base := tag.get_slice("-", 0)
	if number_formats.has(base):
		return _with_defaults(number_formats[base])
	return NUMBER_FORMATS.get(base, NUMBER_FORMATS["en"])


## Número com até [constant DECIMAL_PLACES] casas, sem zeros à direita, meio-para-longe-do-zero sobre a
## representação decimal mais curta, com os separadores do idioma ([param tag], padrão [member locale]).
func format_number(v: Variant, tag: String = "") -> String:
	var fmt := format_for(locale if tag.is_empty() else tag)
	var base := VNValue.round_decimal(v, DECIMAL_PLACES)
	if base == "NaN" or base.ends_with("Infinity"):
		return base
	var neg := base.begins_with("-")
	if neg:
		base = base.substr(1)
	var dot := base.find(".")
	var digits := base if dot < 0 else base.left(dot)
	var frac := "" if dot < 0 else base.substr(dot + 1)
	var group := String(fmt["group"])
	if not group.is_empty() and digits.length() >= int(fmt["min_grouping"]):
		var grouped := ""
		for k in range(digits.length()):
			if k > 0 and (digits.length() - k) % 3 == 0:
				grouped += group
			grouped += digits[k]
		digits = grouped
	var out := digits
	if not frac.is_empty():
		out += String(fmt["decimal"]) + frac
	return ("-" + out) if neg else out


## Valor de variável para a interpolação: números pela tabela do idioma, booleanos como
## [code]true[/code]/[code]false[/code], texto como está, ausente como vazio.
func format_value(v: Variant) -> String:
	match typeof(v):
		TYPE_NIL:
			return ""
		TYPE_BOOL:
			return "true" if v else "false"
		TYPE_INT, TYPE_FLOAT:
			return format_number(v)
	return str(v)


## Conversão usada por [code]concat[/code] (DM §6.1.1, RT §12.1): sem formatação por idioma. Inteiros sem
## casa decimal, [code]number[/code] com parte fracionária zero também, os demais na menor representação
## que volta ao mesmo valor ([code]Number.prototype.toString[/code]), booleanos como [code]true[/code]/[code]false[/code].
static func concat_text(v: Variant) -> String:
	match typeof(v):
		TYPE_NIL:
			return ""
		TYPE_BOOL:
			return "true" if v else "false"
		TYPE_INT:
			return str(v)
		TYPE_FLOAT:
			var x: float = v
			if x == floorf(x) and absf(x) <= VNValue.INT_MAX:
				return str(int(x))
			return VNValue.shortest_repr(x)
	return str(v)


## Marca de recorde pelo [param format] do quadro (SDK §9.1): [code]integer[/code] e [code]number[/code]
## como na interpolação; [code]time_ms[/code] como [code]m:ss.cc[/code] ([code]h:mm:ss.cc[/code] a partir de uma
## hora), centésimos truncados e o separador decimal do idioma.
func format_record(value: Variant, format: String, tag: String = "") -> String:
	match format:
		"time_ms":
			return _format_time_ms(int(value), format_for(locale if tag.is_empty() else tag)["decimal"])
		"integer":
			return format_number(int(value), tag)
	return format_number(value, tag)


static func _format_time_ms(ms: int, decimal: String) -> String:
	ms = maxi(ms, 0)
	var cs := (ms % 1000) / 10
	var total_s := ms / 1000
	var s := total_s % 60
	var m := (total_s / 60) % 60
	var h := total_s / 3600
	if h > 0:
		return "%d:%02d:%02d%s%02d" % [h, m, s, decimal, cs]
	return "%d:%02d%s%02d" % [m, s, decimal, cs]


# --- Interpolação --------------------------------------------------------------

## Troca [code]{id}[/code] pelo valor formatado e escapado para a marcação; [code]{{[/code] e [code]}}[/code]
## viram chaves literais. [param reader] é [code]func(id: String) -> Variant[/code]; sem leitor, vazio.
## [code]{[/code] sem fechamento passa como está.
func interpolate(s: String, reader: Callable = Callable()) -> String:
	if not s.contains("{") and not s.contains("}"):
		return s
	var out := ""
	var i := 0
	var n := s.length()
	while i < n:
		var c := s[i]
		if c == "{" and i + 1 < n and s[i + 1] == "{":
			out += "{"
			i += 2
		elif c == "}" and i + 1 < n and s[i + 1] == "}":
			out += "}"
			i += 2
		elif c == "{":
			var close := s.find("}", i)
			if close < 0:
				out += s.substr(i)
				break
			var id := s.substr(i + 1, close - i - 1).strip_edges()
			var v: Variant = reader.call(id) if reader.is_valid() else null
			out += escape_markup(format_value(v))
			i = close + 1
		else:
			out += c
			i += 1
	return out


## Interpolação com os [param args] de [code]ctx.i18n.text[/code] (SDK §5.7): [code]{count}[/code] lê
## [code]args["count"][/code], com a mesma formatação.
func interpolate_args(s: String, args: Dictionary) -> String:
	return interpolate(s, func(id: String) -> Variant: return args.get(id))


# --- Marcação (DM §9.1) --------------------------------------------------------

## Escapa colchetes vindos de variável ([code][[/code], [code]]][/code]).
static func escape_markup(s: String) -> String:
	return s.replace("[", "[[").replace("]", "]]")


## Converte a marcação do DM §9.1 em BBCode do [RichTextLabel]. [code]pause[/code] e [code]speed[/code] só
## valem na digitação e somem aqui.
static func to_bbcode(s: String) -> String:
	var out := ""
	var i := 0
	var n := s.length()
	while i < n:
		if s.substr(i, 2) == "[[":
			out += "[lb]"
			i += 2
		elif s.substr(i, 2) == "]]":
			out += "[rb]"
			i += 2
		elif s[i] == "[":
			var close := s.find("]", i)
			if close < 0:
				out += "[lb]"
				i += 1
				continue
			var tag := s.substr(i + 1, close - i - 1)
			var name := tag.get_slice("=", 0).trim_prefix("/")
			if name in ["b", "i"] or (name == "color" and (tag.begins_with("/") or tag.contains("="))):
				out += "[%s]" % tag
			# pause, speed e marcas desconhecidas não aparecem
			i = close + 1
		elif s[i] == "]":
			out += "[rb]"
			i += 1
		else:
			out += s[i]
			i += 1
	return out


## Texto puro, sem marcação (botões e rótulos de controles).
static func strip_markup(s: String) -> String:
	var out := ""
	var i := 0
	var n := s.length()
	while i < n:
		if s.substr(i, 2) == "[[":
			out += "["
			i += 2
		elif s.substr(i, 2) == "]]":
			out += "]"
			i += 2
		elif s[i] == "[":
			var close := s.find("]", i)
			if close < 0:
				out += s.substr(i)
				break
			i = close + 1
		else:
			out += s[i]
			i += 1
	return out


## Confere a marcação do DM §9.1 como o validador (R018): marca desconhecida, parâmetro inválido
## ([code]color[/code] só [code]#rrggbb[/code]; [code]pause[/code] de 0 a 10; [code]speed[/code] de 0,1 a 10) ou
## abertura sem fechamento. Devolve a primeira mensagem de erro, ou vazio se estiver certa.
static func validate_markup(s: String) -> String:
	var stack: Array[String] = []
	var i := 0
	var n := s.length()
	while i < n:
		if s.substr(i, 2) == "[[" or s.substr(i, 2) == "]]":
			i += 2
			continue
		if s[i] != "[":
			i += 1
			continue
		var close_at := s.find("]", i)
		if close_at < 0:
			return "[ sem ]"
		var body := s.substr(i + 1, close_at - i - 1)
		i = close_at + 1
		var closing := body.begins_with("/")
		if closing:
			body = body.substr(1)
		var eq := body.find("=")
		var tag := body if eq < 0 else body.left(eq)
		var param: Variant = null if eq < 0 else body.substr(eq + 1)
		if not tag in ["b", "i", "color", "pause", "speed"]:
			return "marcação desconhecida [%s%s]" % ["/" if closing else "", tag]
		if not closing and not _param_ok(tag, param):
			return "parâmetro inválido em [%s]" % body
		if tag == "pause":
			continue
		if not closing:
			stack.append(tag)
		elif stack.is_empty() or stack.pop_back() != tag:
			return "[/%s] sem abertura correspondente" % tag
	if not stack.is_empty():
		return "[%s] sem fechamento" % stack.back()
	return ""


static func _param_ok(tag: String, p: Variant) -> bool:
	match tag:
		"b", "i":
			return p == null
		"color":
			if p == null or String(p).length() != 7 or not String(p).begins_with("#"):
				return false
			return String(p).substr(1).is_valid_hex_number()
	if p == null or not String(p).is_valid_float():
		return false
	var v := String(p).to_float()
	return (v >= 0.0 and v <= 10.0) if tag == "pause" else (v >= 0.1 and v <= 10.0)


static func _with_defaults(f: Dictionary) -> Dictionary:
	return {"decimal": f.get("decimal", "."), "group": f.get("group", ""), "min_grouping": int(f.get("min_grouping", 4))}
