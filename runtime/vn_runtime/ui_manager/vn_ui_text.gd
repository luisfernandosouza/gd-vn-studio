class_name VNUIText
extends RefCounted
## Textos das telas: caminho de tradução, interpolação e marcação (UI Spec
## §3.3; Data Model §9, §9.1; RT §12.1).
##
## O texto de um elemento vem de [code]locales/<idioma>.json[/code] pelo
## caminho [code]ui/<tela>/<elemento>…[/code]; sem tradução, vale o texto do
## bundle (idioma-fonte). A interpolação [code]{global.x}[/code] acontece antes
## da marcação e o valor interpolado é escapado. [code]{{[/code] e
## [code]}}[/code] são chaves literais.

## A formatação de números, a interpolação e a marcação são do [VNTextFormatter] (M1-07); esta
## classe só junta isso às traduções da tela.

## Traduções do idioma atual: caminho → texto.
var strings: Dictionary = {}
## Idioma atual (tag BCP 47).
var locale: String = "en"
## [code]project.json → settings.number_formats[/code].
var number_formats: Dictionary = {}
## Lê uma variável para a interpolação: [code]func(id: String) -> Variant[/code].
var reader: Callable = Callable()


## Texto do caminho, ou [param fallback] sem tradução; já interpolado.
func text(path: String, fallback: String = "") -> String:
	var raw: String = strings.get(path, fallback)
	return interpolate(raw)


## Texto cru (sem interpolação) do caminho.
func raw(path: String, fallback: String = "") -> String:
	return strings.get(path, fallback)


## Troca [code]{variavel}[/code] pelo valor formatado e escapado para a marcação.
func interpolate(s: String) -> String:
	return _formatter().interpolate(s, reader)


## Valor de variável como texto: inteiros sem casa decimal, números no formato do idioma.
func format_value(v: Variant) -> String:
	return _formatter().format_value(v)


## Marca de recorde pelo [code]format[/code] do quadro (SDK §9.1).
func format_record(v: Variant, format: String) -> String:
	return _formatter().format_record(v, format)


## Número com até 2 casas, sem zeros à direita, separadores do idioma (RT §12.1).
func format_number(x: float) -> String:
	return _formatter().format_number(x)


func _formatter() -> VNTextFormatter:
	var f := VNTextFormatter.new()
	f.locale = locale
	f.number_formats = number_formats
	return f


## Escapa colchetes vindos de variável ([code][[[/code], [code]]][/code]).
static func escape_markup(s: String) -> String:
	return VNTextFormatter.escape_markup(s)


## Converte a marcação do Data Model §9.1 em BBCode do [RichTextLabel].
static func to_bbcode(s: String) -> String:
	return VNTextFormatter.to_bbcode(s)


## Texto puro, sem marcação (botões e rótulos de controles).
static func strip_markup(s: String) -> String:
	return VNTextFormatter.strip_markup(s)
