extends SceneTree
## Testes do preset `classic` completo (tarefa M2-09; UI Spec §2.1).
##
##   python3 docs/specs/tools/compile_bundle.py <demo com os 9 idiomas> <saída> docs/specs/examples/fishing-plugin
##   godot --headless --path runtime --script res://tests/ui_manager/test_preset_classic.gd -- --bundle <saída>
##
## A demo só define title, credits e extras: pausa, salvar, carregar, configurações,
## galeria, HUD, backlog e minijogos vêm do preset. O bundle de teste traz os 9
## idiomas do produto. Cada tela é aberta em cada idioma (nenhum texto fica com a
## chave crua nem vazio) e o idioma troca em tempo de jogo por [code]set_setting[/code].
## Sai com 1 se algo falhar.

const LANGS := ["pt-BR", "en", "de", "es", "fr", "it", "ja", "zh-Hans", "zh-Hant"]
const PRESET_SCREENS := ["pause", "save", "load", "settings", "gallery", "credits", "hud", "backlog", "minigames"]

var _passed := 0
var _failed := 0
var _bundle: Dictionary = {}
var _licenses: Dictionary = {}
var _host: Node


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	var i := args.find("--bundle")
	if i < 0 or i + 1 >= args.size():
		printerr("uso: -- --bundle <pasta do bundle compilado, com os 9 idiomas>")
		quit(2)
		return
	var dir: String = args[i + 1]
	_bundle = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join("bundle.json")))
	var locales := {}
	for lang in LANGS:
		locales[lang] = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join("locales/%s.json" % lang)))
	_bundle["locales"] = locales
	_licenses = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join("licenses.json")))
	_main.call_deferred()


func _main() -> void:
	for t in ["telas_do_preset_no_bundle", "telas_nos_9_idiomas", "idioma_em_tempo_de_jogo",
			"idioma_na_pausa_e_hud", "preset_nao_sobrescreve_demo"]:
		await _run(t)
	print("%d/%d testes do preset classic passaram." % [_passed, _passed + _failed])
	quit(1 if _failed > 0 else 0)


func _run(test: String) -> void:
	_host = Control.new()
	_host.set_anchors_preset(Control.PRESET_FULL_RECT)
	root.add_child(_host)
	var err: String = await call("test_" + test)
	if err.is_empty():
		_passed += 1
		print("ok      ", test)
	else:
		_failed += 1
		print("FALHOU  ", test, ": ", err)
	_host.queue_free()
	await process_frame


func _setup() -> Array:
	var m := VNFakeModules.create()
	var ui := VNRuntimeUIManager.new()
	ui.auto_quit = false
	m.ui = ui
	m.bind_all()
	var vars: FakeVariableManager = m.variables
	for id in ["sys.ui.has_save", "sys.ui.in_game", "sys.ui.activity", "sys.ui.activity_skippable",
			"sys.ui.has_minigames", "sys.ui.has_gallery", "sys.ui.gallery_endings", "sys.ui.gallery_images",
			"sys.ui.gallery_music", "sys.ui.content_filter", "sys.ui.content_filter_available"]:
		vars.define(id, &"boolean", true)
	vars.define("sys.ui.platform", &"string", "linux")
	vars.define("sys.ui.last_activity_outcome", &"string", "")
	m.load_bundle(_bundle.duplicate(true))
	ui.settings_model().system_locale = "pt-BR"
	ui.set_licenses(_licenses)
	ui.load_settings()
	m.attach_all(_host)
	return [m, ui]


## Todos os textos visíveis da tela (botões, rótulos, caixas de rolagem).
func _texts(node: Node, out: PackedStringArray = PackedStringArray()) -> PackedStringArray:
	if node is RichTextLabel or node is Label or node is BaseButton:
		var t := String(node.get("text"))
		if not t.is_empty():
			out.append(t)
	for c in node.get_children():
		_texts(c, out)
	return out


func _raw_keys(texts: PackedStringArray) -> String:
	for t in texts:
		if t.begins_with("ui/") or t.begins_with("runtime/") or t.begins_with("$"):
			return t
	return ""


func test_telas_do_preset_no_bundle() -> String:
	for id in PRESET_SCREENS:
		if not _bundle.ui.has(id):
			return "a demo deveria receber %s do preset" % id
	for id in ["title", "credits", "extras"]:
		if not _bundle.ui.has(id):
			return "falta %s" % id
	return ""


func test_telas_nos_9_idiomas() -> String:
	for lang in LANGS:
		var r := _setup()
		var m: VNModules = r[0]
		var ui: VNRuntimeUIManager = r[1]
		(m.engine as FakeNarrativeEngine).set_phase(VNPhase.TITLE)
		ui.set_setting(&"locale", lang)
		await process_frame
		for id in PRESET_SCREENS:
			if id == "hud":
				continue   # a HUD só aparece no jogo; testada abaixo
			var res := ui.open_screen(id)
			if not res.ok:
				return "%s em %s: %s" % [id, lang, res.error_detail]
			var texts := _texts(ui.top_screen())
			if texts.is_empty():
				return "%s em %s sem textos" % [id, lang]
			if texts.size() < 2:
				return "%s em %s com poucos textos: %s" % [id, lang, texts]
			var raw := _raw_keys(texts)
			if not raw.is_empty():
				return "%s em %s com chave crua: %s" % [id, lang, raw]
			ui.close_screen()
	return ""


func test_idioma_em_tempo_de_jogo() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.NEW_GAME)
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.SCENE_RUNNING)
	ui.set_setting(&"locale", "en")
	ui.open_screen("pause")
	var seen := {}
	for lang in LANGS:
		var res := ui.set_setting(&"locale", lang)
		if not res.ok:
			return "set_setting %s: %s" % [lang, res.error_detail]
		if ui.top_screen() == null or ui.top_screen().screen_id != "pause":
			return "a pausa deve continuar aberta ao trocar para %s" % lang
		var want: String = _bundle.locales[lang].strings.get("ui/pause/lbl_title", "")
		var got := _texts(ui.top_screen())
		if want.is_empty() or not got.has(want):
			return "pausa em %s deveria mostrar '%s': %s" % [lang, want, got]
		seen[want] = true
	if seen.size() < 8:
		return "os idiomas deveriam dar textos distintos: %s" % seen.keys()
	return ""


func test_idioma_na_pausa_e_hud() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.NEW_GAME)
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.SCENE_RUNNING)
	await process_frame
	for lang in LANGS:
		ui.set_setting(&"locale", lang)
		var raw := _raw_keys(_texts(_host))
		if not raw.is_empty():
			return "HUD/jogo em %s com chave crua: %s" % [lang, raw]
	return ""


func test_preset_nao_sobrescreve_demo() -> String:
	# Tela do projeto substitui inteira a do preset (UI §2.1); as que a demo não define vêm do preset.
	var dir := ProjectSettings.globalize_path("res://").path_join("../docs/specs/presets/classic/ui/")
	var title: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir + "title.json"))
	if JSON.stringify(_bundle.ui.title.elements) == JSON.stringify(title.elements):
		return "a title da demo deveria vencer a do preset"
	for id in ["pause", "save", "load", "backlog", "hud"]:
		var p: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir + id + ".json"))
		var ids := []
		for e in _bundle.ui[id].elements:
			ids.append(e.id)
		for e in p.elements:
			if not ids.has(e.id):
				return "%s: o elemento %s do preset sumiu" % [id, e.id]
	return ""
