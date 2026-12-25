extends SceneTree
## Testes do UI Manager (tarefa M2-06; UI Spec §2–§4, §8, §12).
##
##   python3 docs/specs/tools/compile_bundle.py docs/specs/examples/demo-project <saída> docs/specs/examples/fishing-plugin
##   godot --headless --path runtime --script res://tests/ui_manager/test_ui_manager.gd -- --bundle <saída>
##
## Usa as telas title, settings, credits e extras da demo (critério de aceite
## da M2-06) e o theme.json da demo (critério de aceite da M2-07: estilos,
## fontes por idioma, auto_shrink, alto contraste, animações e sons), mais telas pequenas montadas aqui para as ações do UI Spec §4. Os
## outros módulos são os dublês de tests/fakes/, com um avaliador de condições
## que entende as condições simples do Data Model §5. Sai com 1 se algo falhar.

var _passed := 0
var _failed := 0
var _bundle_dir := ""
var _bundle: Dictionary = {}
var _strings: Dictionary = {}   # idioma → strings
var _licenses: Dictionary = {}
var _host: Node


## Avaliador com as condições simples { variable, operator, value } do Data
## Model §5.1, lidas do Variable Manager do registro.
class SimpleConditions extends FakeConditionEvaluator:
	func evaluate_conditions(conditions: Variant, bindings: Dictionary = {}) -> VNEvalResult:
		_rec(&"evaluate_conditions", [conditions, bindings])
		for c in conditions:
			var id := String(c.get("variable", ""))
			if not modules().variables.has(id):
				return VNEvalResult.failure(VNErrors.VARIABLE_NOT_FOUND, id)
			var v: Variant = modules().variables.read(id)
			var want: Variant = c.get("value")
			var ok: bool
			match String(c.get("operator", "equals")):
				"equals": ok = v == want
				"not_equals": ok = v != want
				"greater_than": ok = v > want
				"less_than": ok = v < want
				_: ok = false
			if not ok:
				return VNEvalResult.of(false, &"boolean")
		return VNEvalResult.of(true, &"boolean")


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	var i := args.find("--bundle")
	if i < 0 or i + 1 >= args.size():
		printerr("uso: -- --bundle <pasta do bundle compilado da demo>")
		quit(2)
		return
	_bundle_dir = args[i + 1]
	_bundle = JSON.parse_string(FileAccess.get_file_as_string(_bundle_dir.path_join("bundle.json")))
	for lang in ["pt-BR", "en"]:
		_strings[lang] = JSON.parse_string(FileAccess.get_file_as_string(_bundle_dir.path_join("locales/%s.json" % lang))).strings
	_licenses = JSON.parse_string(FileAccess.get_file_as_string(_bundle_dir.path_join("licenses.json")))
	_main.call_deferred()


func _main() -> void:
	for t in [
		"contrato", "titulo_condicoes", "titulo_novo_jogo", "titulo_musica_some_ao_iniciar", "titulo_carregar_mantem_musica_do_save", "musica_da_pilha_de_telas", "galeria_uma_faixa_por_vez", "titulo_continuar", "titulo_foco_teclado",
		"titulo_on_open_set", "titulo_set_composto", "asset_assincrono_refaz_tela", "titulo_sair_confirma", "pilha_e_voltar", "settings_controles",
		"settings_arquivo_invalido", "settings_sobrevivem_reinicio", "settings_legado_fullscreen",
		"fps_novel_e_atividade", "settings_traducao", "nome_do_idioma", "rotulo_do_slider_com_contorno", "credits_licencas", "extras_modo_livre",
		"extras_recusado_no_jogo", "acoes_if_else", "acoes_confirm_then_else", "acoes_effects_titulo",
		"acoes_effects_e_emit_no_jogo", "acoes_elementos", "appear_em_container", "pausa_pausa_o_engine", "hud_durante_atividade",
		"textos_interpolacao", "reset_profile",
		"acess_acoes_input", "acess_contraste", "acess_text_scale", "acess_foco_visivel",
		"acess_alto_contraste_dialogo", "acess_vn_menu_cancel",
		"tema_extends", "tema_botoes_da_demo", "tema_demais_elementos", "tema_auto_shrink",
		"tema_fonte_por_idioma", "tema_alto_contraste", "tema_animacoes_e_sons", "tema_dialogo", "tema_legendas",
		"tema_foco_e_escala_com_acessibilidade",
	]:
		await _run(t)
	print("%d/%d testes do UI Manager passaram." % [_passed, _passed + _failed])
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


# --- Montagem ---------------------------------------------------------------

func _setup(extra_ui: Dictionary = {}) -> Array:
	var m := VNFakeModules.create()
	m.conditions = SimpleConditions.new()
	var ui := VNRuntimeUIManager.new()
	ui.auto_quit = false
	m.ui = ui
	m.bind_all()
	var vars: FakeVariableManager = m.variables
	for id in ["sys.ui.has_save", "sys.ui.in_game", "sys.ui.activity", "sys.ui.activity_skippable",
			"sys.ui.has_minigames", "sys.ui.has_gallery", "sys.ui.gallery_endings", "sys.ui.gallery_images",
			"sys.ui.gallery_music", "sys.ui.content_filter", "sys.ui.content_filter_available", "sys.endings.festival_ending"]:
		vars.define(id, &"boolean", false)
	vars.define("sys.ui.platform", &"string", "linux")
	vars.define("sys.ui.last_activity_outcome", &"string", "")
	vars.define("global.player_money", &"integer", 30)
	vars.define("global.flag", &"boolean", false)
	vars.define("global.endings_seen", &"integer", 0, &"profile")
	var b: Dictionary = _bundle.duplicate(true)
	for k in extra_ui:
		b.ui[k] = extra_ui[k]
	m.load_bundle(b)
	ui.settings_model().system_locale = "pt-BR"
	ui.set_locale_strings(_strings["pt-BR"], "pt-BR")
	ui.set_licenses(_licenses)
	ui.load_settings()
	m.attach_all(_host)
	(m.plugins as FakePluginHost).load_plugins({"plugins": {"fishing": {}}})
	return [m, ui]


func _to_title(m: VNModules) -> void:
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.TITLE)


func _to_game(m: VNModules) -> void:
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.NEW_GAME)
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.SCENE_RUNNING)


func _press(ui: VNRuntimeUIManager, action: StringName) -> bool:
	var ev := InputEventAction.new()
	ev.action = action
	ev.pressed = true
	return ui.handle_input(ev)


func _click(ui: VNRuntimeUIManager, element: String) -> String:
	var s := ui.top_screen()
	if s == null or not s.elements.has(element):
		return "elemento %s não está na tela do topo" % element
	if not s.is_element_enabled(element):
		return "elemento %s desabilitado" % element
	var fc := VNUIElements.focus_control(s.elements[element])
	if fc is BaseButton:
		fc.pressed.emit()
	else:
		s.activate(element)
	return ""


func _focused() -> String:
	var f := root.gui_get_focus_owner()
	return String(f.get_meta(&"vn_id", f.get_parent().get_meta(&"vn_id", ""))) if f != null else ""


func _vis(ui: VNRuntimeUIManager, element: String) -> bool:
	return ui.top_screen().is_element_visible(element)


# --- Testes -----------------------------------------------------------------

func test_contrato() -> String:
	var base: GDScript = load("res://vn_runtime/ui_manager/vn_ui_manager.gd")
	var impl: GDScript = load("res://vn_runtime/ui_manager/vn_runtime_ui_manager.gd")
	if impl.get_base_script() != base or impl.is_abstract():
		return "VNRuntimeUIManager deve estender VNUIManager e ser concreto"
	var x := VNRuntimeUIManager.new()
	if x.module_id() != &"ui":
		return "module_id"
	return ""


func test_titulo_condicoes() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	await process_frame
	if ui.screen_stack() != PackedStringArray(["title"]):
		return "a fase TITLE deve abrir a tela title: %s" % ui.screen_stack()
	if _vis(ui, "btn_continue"):
		return "Continuar sem save deveria estar oculto"
	if ui.top_screen().is_element_enabled("btn_load"):
		return "Carregar sem save deveria estar desabilitado"
	if _vis(ui, "btn_extras"):
		return "Minijogos só aparece depois do final do festival"
	if not _vis(ui, "btn_quit") or not _vis(ui, "btn_new_game") or not _vis(ui, "btn_credits"):
		return "botões fixos do título"
	m.state.set_system_value("sys.ui.has_save", true)
	m.state.set_system_value("sys.endings.festival_ending", true)
	m.state.set_system_value("sys.ui.platform", "web")
	ui.refresh()
	if not _vis(ui, "btn_continue") or not ui.top_screen().is_element_enabled("btn_load"):
		return "Continuar/Carregar com save"
	if not _vis(ui, "btn_extras"):
		return "Minijogos depois do final"
	if _vis(ui, "btn_quit"):
		return "Sair escondido no Web"
	var btn: Button = ui.top_screen().elements["btn_new_game"]
	if btn.text != "Novo jogo":
		return "texto do botão: %s" % btn.text
	var cred: Button = ui.top_screen().elements["btn_credits"]
	if cred.tooltip_text != "Créditos":
		return "tooltip do botão de créditos"
	return ""


func test_titulo_novo_jogo() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	var e := _click(ui, "btn_new_game")
	if not e.is_empty():
		return e
	if (m.engine as FakeNarrativeEngine).count_calls(&"new_game") != 1:
		return "new_game não chamou o Narrative Engine"
	if not ui.screen_stack().is_empty():
		return "o título deve fechar: %s" % ui.screen_stack()
	if not ui.is_hud_visible():
		return "a hud deve aparecer no jogo"
	# new_game fora do título é recusado.
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.SCENE_RUNNING)
	if ui.run_actions([{"do": "new_game"}]).ok:
		return "new_game durante o jogo deveria ser recusado"
	return ""


func test_titulo_musica_some_ao_iniciar() -> String:
	# #403: a música do título é música de tela (não toca junto com a da história) e
	# não pode sobrar ao entrar no jogo.
	var r := _setup()
	var m: VNModules = r[0]
	var a: FakeAudioManager = m.audio
	_to_title(m)
	if a.screen_music() != "music/waves" or a.count_calls(&"play") != 0:
		return "o título deveria tocar a música dele como música de tela: %s" % [a.calls]
	var e := _click(r[1], "btn_new_game")
	if not e.is_empty():
		return e
	if not a.screen_music().is_empty():
		return "a música do título deveria parar ao iniciar o jogo: %s" % a.screen_music()
	return ""


func test_titulo_carregar_mantem_musica_do_save() -> String:
	# O Save Manager restaura o áudio e só depois o Engine entra em LOAD_GAME: a música da cena fica.
	var r := _setup()
	var m: VNModules = r[0]
	var a: FakeAudioManager = m.audio
	_to_title(m)
	a.restore({"music": {"asset": "bgm/historia", "loop": true}})
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.LOAD_GAME)
	if not a.screen_music().is_empty():
		return "a música do título deveria parar ao carregar"
	return "" if a.playing.has(VNAudioManager.MUSIC) else "carregar do título calou a música do save"


func test_musica_da_pilha_de_telas() -> String:
	# UI Spec §3: vale a música da tela mais alta que tem uma; ao fechar, volta a de baixo.
	var r := _setup({
		"com": {"id": "com", "kind": "custom", "music": "music/outra", "elements": []},
		"sem": {"id": "sem", "kind": "custom", "elements": []},
	})
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	var a: FakeAudioManager = m.audio
	_to_title(m)
	ui.open_screen("sem")
	if a.screen_music() != "music/waves":
		return "tela sem música continua com a atual: %s" % a.screen_music()
	ui.open_screen("com")
	if a.screen_music() != "music/outra":
		return "a tela com música toca a dela: %s" % a.screen_music()
	ui.close_screen()
	if a.screen_music() != "music/waves":
		return "ao fechar a tela a música de baixo deveria voltar: %s" % a.screen_music()
	# Durante o jogo: fechar a última tela devolve a música da história.
	ui.close_screen()
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.NEW_GAME)
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.SCENE_RUNNING)
	a.run_audio_node({"action": "play", "channel": "music", "asset": "bgm/historia"})
	ui.open_screen("com")
	if a.screen_music() != "music/outra" or a.playing[VNAudioManager.MUSIC].asset != "bgm/historia":
		return "a tela não mexe na música da história: %s" % a.playing
	ui.close_screen()
	return "" if a.screen_music().is_empty() else "a música da tela deveria parar ao fechar"


func test_galeria_uma_faixa_por_vez() -> String:
	var r := _setup({"gal": {"id": "gal", "kind": "gallery", "elements": []}})
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	var a: FakeAudioManager = m.audio
	_to_title(m)
	ui.open_screen("gal")
	var s := ui.get_screen("gal")
	for asset in ["bgm/um", "bgm/dois"]:
		ui.gallery_pressed(s, {"id": asset, "kind": "music", "asset": asset, "unlocked": true})
		if a.screen_music() != asset:
			return "a faixa escolhida toca no lugar da anterior: %s" % a.screen_music()
	if a.count_calls(&"play") != 0:
		return "a galeria não toca faixas como som avulso, umas por cima das outras"
	ui.gallery_pressed(s, {"id": "bgm/dois", "kind": "music", "asset": "bgm/dois", "unlocked": true})
	if a.screen_music() != "music/waves":
		return "escolher de novo a mesma faixa a para: %s" % a.screen_music()
	ui.gallery_pressed(s, {"id": "bgm/um", "kind": "music", "asset": "bgm/um", "unlocked": true})
	a.screen_music_finished.emit()
	if a.screen_music() != "music/waves":
		return "no fim da faixa a música da tela volta: %s" % a.screen_music()
	ui.gallery_pressed(s, {"id": "bgm/um", "kind": "music", "asset": "bgm/um", "unlocked": true})
	ui.close_screen()
	return "" if a.screen_music() == "music/waves" else "sair da galeria para a faixa: %s" % a.screen_music()


func test_titulo_continuar() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	m.storage.write_json("saves/auto_1.json", {"created_at": "2026-11-01T00:00:00Z", "state": {"chapter": {"id": "c"}, "scene": {"id": "s", "node": "n"}}})
	m.storage.write_json("saves/slot_2.json", {"created_at": "2026-11-20T00:00:00Z", "state": {"chapter": {"id": "c"}, "scene": {"id": "s2", "node": "n2"}}})
	_to_title(m)
	ui.refresh_sys_ui()
	if m.variables.read("sys.ui.has_save") != true:
		return "refresh_sys_ui deveria ligar sys.ui.has_save"
	var e := _click(ui, "btn_continue")
	if not e.is_empty():
		return e
	var loads := (m.saves as FakeSaveManager).calls.filter(func(c): return c.method == &"load_slot")
	if loads.size() != 1 or loads[0].args[0] != &"slot_2":
		return "Continuar deve abrir o save mais recente: %s" % [loads]
	if (m.engine as FakeNarrativeEngine).current_scene() != "s2" or not ui.screen_stack().is_empty():
		return "depois de Continuar a pilha fica vazia e o jogo retoma"
	return ""


func test_titulo_foco_teclado() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	await process_frame
	if _focused() != "btn_new_game":
		return "focus_start: foco em %s" % _focused()
	# Sem save, Carregar está desabilitado e o vn_down pula para a Galeria
	# (a demo tem galeria); Minijogos está oculto, então o próximo é Configurações.
	_press(ui, &"vn_down")
	if _focused() != "btn_gallery":
		return "vn_down: foco em %s" % _focused()
	_press(ui, &"vn_down")
	if _focused() != "btn_settings":
		return "vn_down 2: foco em %s" % _focused()
	_press(ui, &"vn_up")
	_press(ui, &"vn_up")
	if _focused() != "btn_new_game":
		return "vn_up: foco em %s" % _focused()
	_press(ui, &"vn_down")
	_press(ui, &"vn_down")
	_press(ui, &"vn_confirm")
	if ui.screen_stack() != PackedStringArray(["title", "settings"]):
		return "vn_confirm em Configurações: %s" % ui.screen_stack()
	await process_frame
	if _focused() != "sl_master":
		return "focus_start das configurações: %s" % _focused()
	_press(ui, &"vn_cancel")
	await process_frame
	if ui.screen_stack() != PackedStringArray(["title"]):
		return "vn_cancel fecha as configurações"
	if _focused() != "btn_settings":
		return "o foco volta para onde estava: %s" % _focused()
	_press(ui, &"vn_cancel")
	if ui.screen_stack() != PackedStringArray(["title"]):
		return "vn_cancel no título não faz nada"
	return ""


func test_titulo_on_open_set() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	var got := []
	ui.set_target_action.connect(func(scope, target, action, args): got.append([scope, target, action, args]))
	_to_title(m)
	if not got.is_empty():
		return "sem o final, o céu não muda"
	ui.close_all()
	m.state.set_system_value("sys.endings.festival_ending", true)
	ui.open_screen("title")
	if got != [[&"set", "sky", &"set_state", {"state": "night"}]]:
		return "on_open com set_state: %s" % [got]
	got.clear()
	var e := _click(ui, "shell")
	if not e.is_empty():
		return e
	if got.size() != 1 or got[0][2] != &"play_animation":
		return "hotspot da concha: %s" % [got]
	if (m.audio as FakeAudioManager).calls.filter(func(c): return c.method == &"play" and c.args[0] == "sfx/shell").size() != 1:
		return "play_sfx da concha"
	return ""


func _tex(size: Vector2i) -> Texture2D:
	var img := Image.create_empty(size.x, size.y, false, Image.FORMAT_RGBA8)
	img.fill(Color.WHITE)
	return ImageTexture.create_from_image(img)


## Painel (assets em modo URL): a textura pedida antes de o arquivo chegar
## aparece quando o Assets emite asset_ready (issue #285).
func test_asset_assincrono_refaz_tela() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	var fa := m.assets as FakeAssets
	var tex := {}
	for id in ["bg/sky_day", "bg/sky_night", "bg/sea"]:
		tex[id] = _tex(Vector2i(1920, 1080))
	for id in ["obj/lamp_off", "obj/lamp_on"]:
		tex[id] = _tex(Vector2i(220, 420))
	tex["obj/shell"] = _tex(Vector2i(140, 120))
	m.state.set_system_value("sys.endings.festival_ending", true)
	_to_title(m)
	await process_frame
	var early := ui.top_screen().set_view
	if early == null or early.layer_node("sea") != null:
		return "antes de o arquivo chegar a camada fica sem textura"
	for id: String in tex:
		fa.resources[id] = tex[id]
		fa.asset_ready.emit(id)
	await process_frame
	await process_frame
	var view := ui.top_screen().set_view
	if view == null or view.layer_node("sea") == null or (view.layer_node("sea") as Sprite2D).texture != tex["bg/sea"]:
		return "a camada devia ganhar a textura depois de asset_ready"
	# um id que a interface nunca pediu não refaz a tela
	var before := ui.top_screen()
	fa.asset_ready.emit("bg/desconhecido")
	await process_frame
	await process_frame
	return "" if ui.top_screen() == before else "asset_ready de id não pedido não deve refazer a tela"


## O set beach_title atrás do título (M2-08): camadas, on_open, hotspot da
## lâmpada com o mouse e com o teclado.
func test_titulo_set_composto() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	var fa := m.assets as FakeAssets
	for id in ["bg/sky_day", "bg/sky_night", "bg/sea"]:
		fa.resources[id] = _tex(Vector2i(1920, 1080))
	for id in ["obj/lamp_off", "obj/lamp_on"]:
		fa.resources[id] = _tex(Vector2i(220, 420))
	fa.resources["obj/shell"] = _tex(Vector2i(140, 120))
	m.state.set_system_value("sys.endings.festival_ending", true)
	_to_title(m)
	await process_frame
	var screen := ui.top_screen()
	var view := screen.set_view
	if view == null or view.set_id != "beach_title":
		return "a tela title tem o set beach_title atrás"
	if view.layer_ids().size() != 4 or view.state_of("sky") != "night":
		return "on_open com set_state:set:sky muda o céu do set da tela: %s" % view.states()
	if (view.layer_node("sky") as Sprite2D).texture != fa.resources["bg/sky_night"]:
		return "céu da noite"
	var lamp := view.hotspot_node("lamp_click")
	if lamp == null or lamp.focus_mode != Control.FOCUS_ALL:
		return "hotspot da lâmpada alcançável por teclado"
	if not screen.focusables().has(lamp):
		return "o hotspot do set entra na navegação da tela"
	lamp.activated.emit()
	if view.state_of("lamp") != "on":
		return "clicar acende a lâmpada"
	if (m.audio as FakeAudioManager).calls.filter(func(c): return c.method == &"play" and c.args[0] == "sfx/click").size() != 1:
		return "play_sfx da lâmpada"
	lamp.grab_focus()
	if not _press(ui, &"vn_confirm") or view.state_of("lamp") != "default":
		return "vn_confirm no hotspot focado apaga a lâmpada"
	var got := []
	ui.set_target_action.connect(func(scope, target, action, args): got.append([scope, target]))
	ui.run_actions([{"do": "toggle_state", "target": "set:lamp", "states": ["default", "on"]}], {"screen": "title"})
	if view.state_of("lamp") != "on" or got != [[&"set", "lamp"]]:
		return "ação set: da tela chega ao set: %s" % view.states()
	ui.run_actions([{"do": "set_state", "target": "set:nao_existe", "state": "on"}], {"screen": "title"})
	ui.set_setting(&"show_hotspots", true)
	if not lamp.show_always:
		return "show_hotspots destaca os hotspots do set"
	return ""


func test_titulo_sair_confirma() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	var quits := [0]
	ui.quit_requested.connect(func(): quits[0] += 1)
	_to_title(m)
	_click(ui, "btn_quit")
	if ui.open_dialogs().size() != 1 or quits[0] != 0:
		return "Sair pede confirmação antes"
	var text: String = ui.open_dialogs()[0].label.text
	if not text.contains("Sair"):
		return "texto da confirmação: %s" % text
	_press(ui, &"vn_cancel")
	if quits[0] != 0 or not ui.open_dialogs().is_empty():
		return "vn_cancel responde não"
	_click(ui, "btn_quit")
	ui.answer_dialog(true)
	if quits[0] != 1:
		return "Sim fecha o jogo"
	ui.platform = "web"
	if ui.run_actions([{"do": "quit", "confirm": false}]).ok:
		return "quit recusado no Web"
	return ""


func test_pilha_e_voltar() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	var changes := []
	ui.screens_changed.connect(func(s): changes.append(s))
	_click(ui, "btn_credits")
	if ui.screen_stack() != PackedStringArray(["title", "credits"]):
		return "créditos empilha sobre o título"
	_click(ui, "btn_back")
	if ui.screen_stack() != PackedStringArray(["title"]):
		return "back desempilha"
	if changes.size() != 2:
		return "screens_changed: %s" % [changes]
	if ui.open_screen("nao_existe").ok:
		return "tela inexistente deveria falhar"
	# Galeria: a demo tem galeria; o botão abre a tela.
	m.state.set_system_value("sys.ui.has_gallery", true)
	ui.refresh()
	_click(ui, "btn_gallery")
	if ui.screen_stack()[-1] != "gallery":
		return "galeria"
	ui.close_all()
	if not ui.screen_stack().is_empty():
		return "close_all"
	return ""


func test_settings_controles() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	ui.open_screen("settings")
	await process_frame
	var s := ui.top_screen()
	var changed := []
	ui.setting_changed.connect(func(k, v): changed.append([k, v]))
	var master: HSlider = VNUIElements.focus_control(s.elements["sl_master"])
	if not is_equal_approx(master.value, 0.8):
		return "volume geral começa no padrão 0,8: %s" % master.value
	master.value = 0.5
	var saved: Dictionary = m.storage.read_json("settings.json")
	if saved.get("volume", {}).get("master") != 0.5:
		return "settings.json: %s" % saved
	# vn_right no slider muda o valor pelo step.
	master.grab_focus()
	_press(ui, &"vn_right")
	if not is_equal_approx(float(ui.get_setting(&"volume.master")), 0.55):
		return "vn_right no slider: %s" % ui.get_setting(&"volume.master")
	var music: HSlider = VNUIElements.focus_control(s.elements["sl_music"])
	music.value = 0.25
	if not is_equal_approx((m.audio as FakeAudioManager).get_channel_volume(VNAudioManager.MUSIC), 0.25):
		return "volume da música vai ao Audio Manager"
	var fps: OptionButton = VNUIElements.focus_control(s.elements["sel_fps_vn"])
	if fps.item_count != 5 or fps.get_item_text(fps.selected) != "60":
		return "FPS na história: %d opções, %s" % [fps.item_count, fps.get_item_text(fps.selected)]
	fps.select(4)
	fps.item_selected.emit(4)
	if ui.get_setting(&"fps_limit_vn") != 0:
		return "Sem limite = 0: %s" % ui.get_setting(&"fps_limit_vn")
	var loc: OptionButton = VNUIElements.focus_control(s.elements["sel_locale"])
	if loc.item_count != 2:
		return "idiomas do jogo: %d" % loc.item_count
	var mode: OptionButton = VNUIElements.focus_control(s.elements["sel_mode"])
	if mode.item_count != 3 or mode.get_item_text(0) != "Janela":
		return "modo de tela com textos do preset: %s" % mode.get_item_text(0)
	var cf: CheckButton = VNUIElements.focus_control(s.elements["tg_content_filter"])
	cf.button_pressed = true
	if ui.get_setting(&"content_filter") != true or not changed.has([&"content_filter", true]):
		return "modo stream: %s" % [changed]
	if ui.set_setting(&"volume.sfx", 2.0).ok or ui.set_setting(&"vsync", 1).ok or ui.set_setting(&"locale", "ja").ok:
		return "valores fora do schema devem dar TYPE_MISMATCH"
	if ui.set_setting(&"text_speed", "rápido").error != VNErrors.TYPE_MISMATCH:
		return "código do erro"
	# set_setting por ação atualiza o controle aberto.
	ui.run_actions([{"do": "set_setting", "setting": "volume.master", "value": 1}])
	if not is_equal_approx(master.value, 1.0):
		return "controle ligado acompanha a configuração"
	if _vis(ui, "sel_mode") == false:
		return "Modo de tela aparece fora do Web"
	m.state.set_system_value("sys.ui.platform", "web")
	ui.refresh()
	if _vis(ui, "sel_mode") or _vis(ui, "sel_fps_vn") or not _vis(ui, "tg_vsync"):
		return "controles escondidos no Web"
	saved = m.storage.read_json("settings.json")
	if saved.has("vsync") or saved.has("text_speed"):
		return "só o que o jogador mudou vai para settings.json: %s" % saved
	return ""


func test_settings_arquivo_invalido() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	m.storage.write_text("settings.json", "{ quebrado")
	ui.load_settings()
	if not m.storage.exists("settings.json.bad") or m.storage.exists("settings.json"):
		return "arquivo ilegível vira settings.json.bad"
	m.storage.write_json("settings.json", {"text_speed": -3})
	ui.load_settings()
	if not m.storage.exists("settings.json.bad") or ui.get_setting(&"text_speed") != 40.0:
		return "valor fora do schema: padrões"
	m.storage.write_json("settings.json", {"text_speed": 80, "volume": {"music": 0.1}, "locale": "en"})
	ui.load_settings()
	if ui.get_setting(&"text_speed") != 80.0 or ui.get_setting(&"volume.music") != 0.1 or ui.get_setting(&"locale") != "en":
		return "settings.json válido"
	if ui.get_setting(&"auto_delay") != 1.5 or ui.get_setting(&"fps_limit_activity") != 0 or ui.get_setting(&"display_mode") != "windowed":
		return "padrões do projeto"
	return ""


func test_settings_sobrevivem_reinicio() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	ui.set_setting(&"volume.music", 0.25)
	ui.set_setting(&"display_mode", "borderless")
	ui.set_setting(&"fps_limit_vn", 30)
	ui.set_setting(&"fps_limit_activity", 144)
	ui.set_setting(&"locale", "en")
	# Novo processo: outro UI Manager lendo o mesmo armazenamento.
	var r2 := _setup()
	var m2: VNModules = r2[0]
	var ui2: VNRuntimeUIManager = r2[1]
	m2.storage = m.storage
	ui2.load_settings()
	for pair in [["volume.music", 0.25], ["display_mode", "borderless"], ["fps_limit_vn", 30], ["fps_limit_activity", 144], ["locale", "en"]]:
		if ui2.get_setting(StringName(pair[0])) != pair[1]:
			return "%s não sobreviveu: %s" % [pair[0], ui2.get_setting(StringName(pair[0]))]
	if ui2.get_setting(&"volume.sfx") != 0.8 or ui2.get_setting(&"vsync") != true:
		return "o que o jogador não mudou continua com o padrão"
	var saved: Dictionary = m.storage.read_json("settings.json")
	return "" if saved.keys().size() == 4 + 1 and not saved.has("vsync") else "só o que mudou: %s" % saved


func test_settings_legado_fullscreen() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	m.storage.write_json("settings.json", {"fullscreen": true, "text_speed": 80})
	ui.load_settings()
	if m.storage.exists("settings.json.bad") or ui.get_setting(&"display_mode") != "fullscreen" or ui.get_setting(&"text_speed") != 80.0:
		return "fullscreen:true deveria virar display_mode fullscreen"
	var saved: Dictionary = m.storage.read_json("settings.json")
	if saved.has("fullscreen") or saved.get("display_mode") != "fullscreen":
		return "arquivo regravado no formato novo: %s" % saved
	m.storage.write_json("settings.json", {"fullscreen": true, "display_mode": "borderless"})
	ui.load_settings()
	if ui.get_setting(&"display_mode") != "borderless":
		return "display_mode gravado vence"
	m.storage.write_json("settings.json", {"fullscreen": false})
	ui.load_settings()
	return "" if ui.get_setting(&"display_mode") == "windowed" and not m.storage.read_json("settings.json").has("fullscreen") else "fullscreen:false"


func test_fps_novel_e_atividade() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	var model := ui.settings_model()
	# Padrões: 60 na novel, sem limite nas atividades.
	if ui.fps_limit_now() != 60 or model.activity_fps_limit(30) != 0:
		return "padrões 60 / 0"
	# Limite do padrão do projeto sobe até o min_fps; o do jogador vale como está.
	model.project = model.project.duplicate(true)
	model.project.settings.display["fps_limit_activity"] = 30
	if model.activity_fps_limit(60) != 60 or model.activity_fps_limit(0) != 30 or model.activity_fps_below_min(60):
		return "limite do projeto sobe até min_fps"
	ui.set_setting(&"fps_limit_activity", 30)
	if model.activity_fps_limit(60) != 30 or not model.activity_fps_below_min(60) or model.activity_fps_below_min(24):
		return "a escolha do jogador vence, com aviso"
	# A troca acompanha a fase do jogo.
	ui.set_setting(&"fps_limit_vn", 30)
	ui.set_setting(&"fps_limit_activity", 120)
	var e: FakeNarrativeEngine = m.engine
	e.set_phase(VNPhase.SCENE_RUNNING)
	if Engine.max_fps != 30:
		return "novel: %d" % Engine.max_fps
	e.set_phase(VNPhase.ACTIVITY)
	if Engine.max_fps != 120:
		return "atividade: %d" % Engine.max_fps
	e.set_phase(VNPhase.SCENE_RUNNING)
	return "" if Engine.max_fps == 30 else "volta à novel: %d" % Engine.max_fps


func test_settings_traducao() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	ui.open_screen("credits")
	var back: Button = ui.top_screen().elements["btn_back"]
	if back.text != "Voltar":
		return "pt-BR: %s" % back.text
	ui.set_locale_strings(_strings["en"], "en")
	back = ui.top_screen().elements["btn_back"]
	if back.text != "Back":
		return "trocar de idioma refaz as telas: %s" % back.text
	if ui.screen_stack() != PackedStringArray(["title", "credits"]):
		return "a pilha continua a mesma"
	return ""


func test_credits_licencas() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	ui.open_screen("credits")
	var s := ui.top_screen()
	var list: Control = s.elements["licenses"]
	var base := VNRuntimeUIManager.engine_notice_entries().size()
	if int(list.get_meta(&"vn_count", 0)) != base + 1:
		return "aviso do motor (%d) e o plugin de pesca: %d" % [base, list.get_meta(&"vn_count", 0)]
	var text := ""
	for l in list.get_child(0).get_children():
		text += l.text
	if not text.contains("Godot Engine") or not text.contains("Fishing Minigame"):
		return "conteúdo da lista"
	var lbl: RichTextLabel = s.elements["text"]
	if lbl.text != "Roteiro: Seaside Team":
		return "label: %s" % lbl.text
	# Só engine: o aviso do motor aparece mesmo assim, o plugin não.
	var only := VNUIElements.build(s, {"id": "x", "type": "licenses_list", "include": ["fonts"]})
	if int(only.get_meta(&"vn_count")) != base:
		return "include sem plugins: %d" % only.get_meta(&"vn_count")
	only.free()
	return ""


func test_licencas_aviso_do_motor_e_creditos() -> String:
	# Pasta de licenças no formato gerado por sync_generated_copies.py.
	var dir := "user://vn_test_licenses/"
	DirAccess.make_dir_recursive_absolute(dir)
	var files := {
		"vn_runtime-LICENSE.txt": "MIT runtime text",
		"OFL-NotoSans.txt": "OFL text",
		"index.json": JSON.stringify({"licenses": [
			{"kind": "runtime", "name": "VN Studio runtime", "license": "MIT", "file": "vn_runtime-LICENSE.txt"},
			{"kind": "font", "name": "Noto Sans", "license": "OFL-1.1", "file": "OFL-NotoSans.txt"},
			{"kind": "font", "name": "Noto Sans JP", "license": "OFL-1.1", "file": "OFL-NotoSans.txt"},
		]}),
	}
	for f in files:
		var fa := FileAccess.open(dir + f, FileAccess.WRITE)
		fa.store_string(files[f])
		fa.close()
	var notice := VNRuntimeUIManager.engine_notice_entries(dir)
	for e in notice:
		if e.kind != "engine":
			return "aviso do motor tem kind engine"
	var titles: Array = notice.map(func(e): return e.title)
	if not titles.has("Godot Engine") or not titles.has("Visual Novel Studio runtime"):
		return "Godot e runtime: %s" % [titles]
	if not titles.has("Noto Sans, Noto Sans JP"):
		return "fontes do preset agrupadas por licença: %s" % [titles]
	for e in notice:
		if e.title == "Visual Novel Studio runtime" and e.get("text", "") != "MIT runtime text":
			return "texto do runtime"
		if e.title == "Noto Sans, Noto Sans JP" and e.get("text", "") != "OFL text":
			return "texto da OFL"
	for f in files:
		DirAccess.remove_absolute(dir + f)
	DirAccess.remove_absolute(dir)
	# Créditos de assets (Noraneko e sutemo) aparecem na lista, e o aviso do motor com include vazio.
	var r := _setup()
	var ui: VNRuntimeUIManager = r[1]
	_to_title(r[0])
	ui.open_screen("credits")
	ui.set_licenses({"entries": [
		{"kind": "asset", "title": "Noraneko Games", "author": "Noraneko Games", "license": "Noraneko terms"},
		{"kind": "asset", "title": "sutemo", "author": "sutemo", "license": "sutemo terms"},
	]})
	var list := VNUIElements.build(ui.top_screen(), {"id": "x", "type": "licenses_list", "include": ["assets"]})
	var text := ""
	for l in list.get_child(0).get_children():
		text += l.text
	list.free()
	if not text.contains("Noraneko Games") or not text.contains("sutemo") or not text.contains("Godot Engine"):
		return "créditos e aviso do motor: %s" % text
	return ""


func test_extras_modo_livre() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	m.state.set_system_value("sys.endings.festival_ending", true)
	ui.refresh()
	_click(ui, "btn_extras")
	if ui.screen_stack() != PackedStringArray(["title", "extras"]):
		return "Minijogos abre extras: %s" % ui.screen_stack()
	var records: Control = ui.top_screen().elements["records"]
	var first: RichTextLabel = records.get_child(0).get_child(0)
	if first.text != "Nenhum recorde ainda.":
		return "empty_text: %s" % first.text
	var e := _click(ui, "btn_fishing_hard")
	if not e.is_empty():
		return e
	var host: FakePluginHost = m.plugins
	var starts := host.calls.filter(func(c): return c.method == &"start_activity")
	if starts.size() != 1 or starts[0].args != [&"fishing.fishing_game", {"difficulty": "hard"}, VNPluginHost.MODE_FREE_PLAY]:
		return "play_activity: %s" % [starts]
	m.saves.record_formats["fishing/high_scores"] = &"number"
	m.saves.submit_record(&"fishing", &"high_scores", 1234.5)
	host.finish_activity(VNPluginHost.STATUS_COMPLETED, &"won")
	if m.variables.read("sys.ui.last_activity_outcome") != "won":
		return "last_activity_outcome: %s" % m.variables.read("sys.ui.last_activity_outcome")
	if ui.screen_stack() != PackedStringArray(["title", "extras"]):
		return "volta à tela que abriu"
	ui.close_screen()
	ui.open_screen("extras")
	records = ui.top_screen().elements["records"]
	if int(records.get_meta(&"vn_count")) != 1 or not records.get_child(0).get_child(0).text.contains("1.234,5"):
		return "recorde com número formatado: %s" % records.get_child(0).get_child(0).text
	# vn_menu no modo livre pergunta se sai do minijogo.
	_click(ui, "btn_fishing")
	ui.close_all()
	_press(ui, &"vn_menu")
	if ui.open_dialogs().size() != 1:
		return "vn_menu no modo livre pede confirmação"
	ui.answer_dialog(true)
	if m.variables.read("sys.ui.last_activity_outcome") != "cancelled":
		return "sair do minijogo: %s" % m.variables.read("sys.ui.last_activity_outcome")
	return ""


func test_extras_recusado_no_jogo() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_game(m)
	ui.open_screen("extras")
	var res := ui.run_actions([{"do": "play_activity", "activity": "fishing.fishing_game"}], {"screen": "extras"})
	if res.ok or (m.plugins as FakePluginHost).count_calls(&"start_activity") != 0:
		return "play_activity com partida em andamento é recusada"
	return ""


func test_acoes_if_else() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	var cond := [{"variable": "global.flag", "operator": "equals", "value": true}]
	ui.run_actions([
		{"do": "open_screen", "screen": "credits", "if": cond, "else": [{"do": "open_screen", "screen": "settings"}]},
	])
	if ui.screen_stack()[-1] != "settings":
		return "else com condição falsa"
	m.variables.store("global.flag", true)
	ui.run_actions([
		{"do": "open_screen", "screen": "credits", "if": cond, "else": [{"do": "open_screen", "screen": "settings"}]},
	])
	if ui.screen_stack()[-1] != "credits":
		return "if verdadeiro"
	# Ação recusada interrompe a lista.
	var res := ui.run_actions([{"do": "emit", "event": "story.x"}, {"do": "close_screen"}])
	if res.ok or ui.screen_stack()[-1] != "credits":
		return "emit no título é recusado e a lista para"
	return ""


func test_acoes_confirm_then_else() -> String:
	var custom := {"id": "probe", "kind": "custom", "elements": [
		{"id": "btn", "type": "button", "text": "x", "actions": [
			{"do": "confirm", "text": "Primeira?", "then": [{"do": "set_setting", "setting": "vsync", "value": false}],
			 "else": [{"do": "confirm", "text": "Segunda?", "then": [{"do": "set_setting", "setting": "skip_unread", "value": true}]}]},
			{"do": "set_setting", "setting": "reduce_motion", "value": true},
		]},
	]}
	var r := _setup({"probe": custom})
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	ui.set_locale_strings({"ui/probe/btn/confirm2": "Segunda traduzida?"}, "pt-BR")
	ui.open_screen("probe")
	_click(ui, "btn")
	if ui.get_setting(&"reduce_motion") != false:
		return "a lista espera a resposta da confirmação"
	if ui.open_dialogs()[0].label.text != "Primeira?":
		return "texto 1"
	ui.answer_dialog(false)
	if ui.open_dialogs().size() != 1 or ui.open_dialogs()[0].label.text != "Segunda traduzida?":
		return "else abre a segunda confirmação com o caminho confirm2"
	ui.answer_dialog(true)
	if ui.get_setting(&"skip_unread") != true or ui.get_setting(&"vsync") != true:
		return "then da segunda"
	if ui.get_setting(&"reduce_motion") != true:
		return "depois da confirmação a lista segue"
	return ""


func test_acoes_effects_titulo() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	var res := ui.run_actions([{"do": "effects", "effects": [{"op": "set", "variable": "global.player_money", "value": 5}]}])
	if res.ok or res.error != VNErrors.PERMISSION_DENIED or m.variables.read("global.player_money") != 30:
		return "no título, só variáveis profile: %s" % res.error
	res = ui.run_actions([{"do": "effects", "effects": [{"op": "add", "variable": "global.endings_seen", "value": 1}]}])
	if not res.ok or m.variables.read("global.endings_seen") != 1:
		return "profile no título"
	var call: Dictionary = (m.state as FakeStateManager).calls.filter(func(c): return c.method == &"apply_effects")[-1]
	if call.args[2] != VNStateManager.CALLER_UI:
		return "effects pelo State Manager com CALLER_UI"
	return ""


func test_acoes_effects_e_emit_no_jogo() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_game(m)
	var res := ui.run_actions([
		{"do": "effects", "effects": [{"op": "add", "variable": "global.player_money", "value": 100}]},
		{"do": "emit", "event": "story.map_opened", "payload": {"money": {"var": "global.player_money"}, "x": 2}},
	])
	if not res.ok or m.variables.read("global.player_money") != 130:
		return "effects no jogo: %s" % res.message
	var em: Dictionary = (m.events as FakeEventBus).calls.filter(func(c): return c.method == &"emit")[-1]
	if em.args != ["story.map_opened", {"money": 130, "x": 2}, VNEventBus.SOURCE_STORY]:
		return "emit: %s" % [em.args]
	if ui.run_actions([{"do": "emit", "event": "sys.game_saved"}]).error != VNErrors.PERMISSION_DENIED:
		return "emit só story.*"
	(m.state as FakeStateManager).fail_with = VNErrors.CONSTRAINT_VIOLATION
	if ui.run_actions([{"do": "effects", "effects": [{"op": "set", "variable": "global.flag", "value": true}]}]).ok:
		return "falha do State Manager volta como falha"
	return ""


func test_acoes_elementos() -> String:
	var custom := {"id": "probe", "kind": "custom", "modal": false, "elements": [
		{"id": "lbl", "type": "label", "text": "oi", "position": [0.1, 0.1], "pivot": [0, 0]},
		{"id": "img", "type": "image", "asset": "ui/logo", "position": [0.5, 0.5], "size": [200, 100]},
		{"id": "edge", "type": "button", "text": "E", "position": [0.96, 0.94], "anchor": "edge", "size": [80, 40]},
		{"id": "grid", "type": "container", "layout": "grid", "columns": 2, "children": [
			{"id": "a", "type": "button", "text": "A"}, {"id": "b", "type": "button", "text": "B", "focus": {"down": "a"}}]},
		{"id": "slots", "type": "slot_grid", "mode": "load", "columns": 2, "rows": 1},
		{"id": "gal", "type": "gallery_grid", "source": "endings"},
		{"id": "log", "type": "backlog_list"},
		{"id": "hs", "type": "hotspot", "area": {"polygon": [[0.1, 0.5], [0.2, 0.5], [0.15, 0.6]]}, "actions": []},
	]}
	var r := _setup({"probe": custom})
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	ui.open_screen("credits")
	ui.open_screen("probe")
	if ui.screen_stack() != PackedStringArray(["title", "probe"]):
		return "tela custom com modal: false substitui a do topo: %s" % ui.screen_stack()
	await process_frame
	var s := ui.top_screen()
	ui.run_actions([{"do": "hide", "target": "lbl"}], {"screen": "probe"})
	if s.elements["lbl"].visible:
		return "hide"
	ui.run_actions([{"do": "toggle_visible", "target": "lbl"}], {"screen": "probe"})
	if not s.elements["lbl"].visible:
		return "toggle_visible"
	if not ui.run_actions([{"do": "play_animation", "target": "img", "animation": {"kind": "pulse", "duration": 0.1}}], {"screen": "probe"}).ok:
		return "play_animation em elemento"
	var view := s.view_size()
	var origin := (view - Vector2(1920, 1080)) / 2.0
	var lbl: Control = s.elements["lbl"]
	if not lbl.position.is_equal_approx(origin + Vector2(192, 108)):
		return "posição com pivot [0,0]: %s" % lbl.position
	var img: Control = s.elements["img"]
	if not img.position.is_equal_approx(origin + Vector2(960 - 100, 540 - 50)):
		return "posição com size e pivot padrão: %s" % img.position
	var edge: Control = s.elements["edge"]
	var want := Vector2(view.x - 0.04 * 1920 - 40, view.y - 0.06 * 1080 - 20)
	if not edge.position.is_equal_approx(want):
		return "anchor edge: %s, esperado %s" % [edge.position, want]
	var slots: GridContainer = s.elements["slots"]
	if slots.get_child_count() != 2 or not (slots.get_child(0) as Button).disabled:
		return "slot_grid: slot vazio no modo load fica desabilitado"
	var gal: GridContainer = s.elements["gal"]
	# a demo tem três finais (festival_ending, lighthouse_ending, lighthouse_quiet_ending); nenhum foi visto
	if gal.get_child_count() != 3:
		return "gallery_grid: um item por final da demo (%d)" % gal.get_child_count()
	for i in gal.get_child_count():
		if not (gal.get_child(i) as Button).disabled or gal.get_child(i).text != "???":
			return "gallery_grid: final não visto aparece bloqueado"
	var hs: VNUIHotspot = s.elements["hs"]
	if not hs.has_area() or not hs._has_point(Vector2(0.05 * 1920, 0.05 * 1080)):
		return "hotspot com polígono: %s %s" % [hs.position, hs.size]
	# Foco: vizinho declarado em focus.
	s.elements["b"].grab_focus()
	_press(ui, &"vn_down")
	if _focused() != "a":
		return "focus.down: %s" % _focused()
	return ""


## #392: `appear` nos filhos de um container não tira o filho do layout: a animação parte da posição que o
## container calculou e termina nela, e os botões ficam em coluna, um abaixo do outro.
func test_appear_em_container() -> String:
	for kind in ["slide", "fade", "scale"]:
		var children: Array = []
		for n in ["a", "b", "c"]:
			children.append({"id": n, "type": "button", "text": n.to_upper(), "appear": {"kind": kind, "from": "left", "duration": 0.2}})
		var custom := {"id": "probe", "kind": "custom", "modal": false, "elements": [
			{"id": "col", "type": "container", "layout": "column", "position": [0.2, 0.3], "children": children},
		]}
		var r := _setup({"probe": custom})
		var m: VNModules = r[0]
		var ui: VNRuntimeUIManager = r[1]
		_to_title(m)
		ui.open_screen("probe")
		for i in 3:
			await process_frame
		await create_timer(0.5).timeout
		var s := ui.top_screen()
		var box: Control = s.elements["col"]
		var last_y := -INF
		for n in ["a", "b", "c"]:
			var b: Control = s.elements[n]
			if b.get_parent() != box:
				return "[%s] %s saiu do container" % [kind, n]
			if b.position.y <= last_y:
				return "[%s] %s empilhado: y=%s depois de y=%s" % [kind, n, b.position.y, last_y]
			if b.position.x != 0.0:
				return "[%s] %s fora da coluna: x=%s" % [kind, n, b.position.x]
			if absf(b.modulate.a - 1.0) > 0.001:
				return "[%s] %s ficou transparente (alpha %s)" % [kind, n, b.modulate.a]
			last_y = b.position.y
		ui.close_screen()
	return ""


func test_pausa_pausa_o_engine() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_game(m)
	var eng: FakeNarrativeEngine = m.engine
	if not ui.is_hud_visible() or eng.is_paused():
		return "no jogo, a hud aparece e o engine roda"
	if not _press(ui, &"vn_menu") or ui.screen_stack() != PackedStringArray(["pause"]):
		return "vn_menu abre a pausa: %s" % ui.screen_stack()
	if not eng.is_paused():
		return "a pausa pausa o Narrative Engine"
	await process_frame
	if _focused() != "btn_resume":
		return "foco na pausa: %s" % _focused()
	if _vis(ui, "btn_skip_activity"):
		return "Pular minijogo só com atividade pulável"
	_click(ui, "btn_settings")
	_press(ui, &"vn_cancel")
	_press(ui, &"vn_cancel")
	if not ui.screen_stack().is_empty() or eng.is_paused():
		return "fechar tudo despausa: %s" % ui.screen_stack()
	ui.open_screen("pause")
	_click(ui, "btn_title")
	if ui.open_dialogs().is_empty():
		return "voltar ao título pede confirmação"
	ui.answer_dialog(true)
	if eng.phase() != VNPhase.TITLE or ui.screen_stack() != PackedStringArray(["title"]) or ui.is_hud_visible():
		return "volta ao título: %s %s" % [eng.phase(), ui.screen_stack()]
	return ""


func test_hud_durante_atividade() -> String:
	var hud := {"id": "hud", "kind": "hud", "elements": [
		{"id": "btn_menu", "type": "button", "text": "M", "during_activity": true, "shortcut": "vn_quick_save", "actions": [{"do": "open_screen", "screen": "pause"}]},
		{"id": "btn_skip", "type": "button", "text": "S", "actions": [{"do": "toggle_skip"}]},
	]}
	var r := _setup({"hud": hud})
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_game(m)
	var host: FakePluginHost = m.plugins
	host.start_activity(&"fishing.fishing_game", {})
	host.activity["input_capture"] = true
	host.activity["skippable"] = true
	(m.engine as FakeNarrativeEngine).set_phase(VNPhase.ACTIVITY)
	var h := ui.get_screen("hud")
	var skip: Button = VNUIElements.focus_control(h.elements["btn_skip"])
	var menu: Button = VNUIElements.focus_control(h.elements["btn_menu"])
	if skip.mouse_filter != Control.MOUSE_FILTER_IGNORE or menu.mouse_filter != Control.MOUSE_FILTER_STOP:
		return "só during_activity recebe input"
	if not _press(ui, &"vn_quick_save") or ui.screen_stack() != PackedStringArray(["pause"]):
		return "atalho do botão da hud: %s" % ui.screen_stack()
	if not _vis(ui, "btn_skip_activity"):
		return "Pular minijogo com atividade pulável"
	_click(ui, "btn_skip_activity")
	if host.calls.filter(func(c): return c.method == &"cancel_activity" and c.args[0] == VNPluginHost.STATUS_SKIPPED).size() != 1:
		return "skip_activity"
	if not ui.screen_stack().is_empty():
		return "pular fecha a pausa"
	return ""


func test_textos_interpolacao() -> String:
	var t := VNUIText.new()
	t.locale = "pt-BR"
	t.reader = func(id): return {"a": 1234567.5, "b": 3, "c": "[x]", "d": 1.005}.get(id)
	var got := t.interpolate("{a}|{b}|{c}|{{lit}}|{d}")
	if got != "1.234.567,5|3|[[x]]|{lit}|1,01":
		return "interpolação: %s" % got
	t.locale = "es"
	if t.interpolate("{b}") != "3" or t.format_number(1234) != "1234" or t.format_number(12345) != "12.345":
		return "es agrupa só a partir de 5 dígitos"
	if VNUIText.to_bbcode("[b]oi[/b] [pause=0.5][[x]]") != "[b]oi[/b] [lb]x[rb]":
		return "marcação: %s" % VNUIText.to_bbcode("[b]oi[/b] [pause=0.5][[x]]")
	if VNUIText.strip_markup("[color=#ff0000]Sim[/color] [[1]]") != "Sim [1]":
		return "strip_markup"
	return ""


func test_reset_profile() -> String:
	var custom := {"id": "probe", "kind": "custom", "elements": [
		{"id": "btn", "type": "button", "text": "x", "actions": [{"do": "reset_profile"}]}]}
	var r := _setup({"probe": custom})
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	ui.open_screen("probe")
	_click(ui, "btn")
	if ui.open_dialogs().is_empty() or not ui.open_dialogs()[0].label.text.begins_with("Apagar"):
		return "reset_profile confirma com runtime/confirm/reset_profile"
	ui.answer_dialog(true)
	if (m.saves as FakeSaveManager).count_calls(&"reset_profile") != 1:
		return "Save Manager não apagou o perfil"
	if not (m.events as FakeEventBus).calls.any(func(c): return c.args[0] == "sys.profile_reset"):
		return "sys.profile_reset"
	_to_game(m)
	if ui.run_actions([{"do": "reset_profile"}]).ok:
		return "reset_profile no jogo é recusado"
	return ""


# --- Acessibilidade mínima (M2-15; Req §12, RT §10.1) -------------------------

func test_acess_acoes_input() -> String:
	for a in VNInputActions.ACTIONS:
		if not InputMap.has_action(a):
			return "ação %s fora do InputMap" % a
		if InputMap.action_get_events(a).is_empty():
			return "ação %s sem eventos" % a
	# Registro só do que falta: tira uma, registra de novo e confere o padrão do RT §10.1.
	InputMap.erase_action(&"vn_hide")
	InputMap.erase_action(&"vn_quick_save")
	var added := VNInputActions.ensure_registered()
	if added != [&"vn_hide", &"vn_quick_save"]:
		return "registrou %s" % [added]
	var k := InputEventKey.new()
	k.keycode = KEY_H
	k.pressed = true
	if not InputMap.event_is_action(k, &"vn_hide"):
		return "vn_hide sem a tecla H"
	var mid := InputEventMouseButton.new()
	mid.button_index = MOUSE_BUTTON_MIDDLE
	mid.pressed = true
	if not InputMap.event_is_action(mid, &"vn_hide"):
		return "vn_hide sem o botão do meio"
	var f5 := InputEventKey.new()
	f5.keycode = KEY_F5
	if not InputMap.event_is_action(f5, &"vn_quick_save"):
		return "vn_quick_save sem F5"
	var pad := InputEventJoypadButton.new()
	pad.button_index = JOY_BUTTON_START
	if not InputMap.event_is_action(pad, &"vn_menu"):
		return "vn_menu sem Start"
	# Ação que o projeto já tem não é tocada.
	var before := InputMap.action_get_events(&"vn_confirm").size()
	VNInputActions.ensure_registered()
	if InputMap.action_get_events(&"vn_confirm").size() != before:
		return "ensure_registered mexeu em ação existente"
	return ""


func test_acess_contraste() -> String:
	if not is_equal_approx(VNUIAccessibility.contrast_ratio(Color.BLACK, Color.WHITE), 21.0):
		return "preto sobre branco deveria dar 21:1"
	if not VNUIAccessibility.has_enough_contrast(Color.WHITE, Color("101826")):
		return "branco sobre o painel do classic deveria passar"
	if VNUIAccessibility.has_enough_contrast(Color("777777"), Color("888888")):
		return "cinza sobre cinza não deveria passar"
	# Texto com alfa é composto sobre o painel antes da conta.
	if VNUIAccessibility.has_enough_contrast(Color(1, 1, 1, 0.1), Color.BLACK):
		return "branco a 10% sobre preto não deveria passar"
	return ""


func test_acess_text_scale() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	await process_frame
	var btn := VNUIElements.focus_control(ui.top_screen().elements["btn_new_game"]) as Button
	var base := btn.get_theme_font_size(&"font_size")
	ui.set_setting(&"text_scale", 2.0)
	if btn.get_theme_font_size(&"font_size") != base * 2:
		return "200%%: %d, esperado %d" % [btn.get_theme_font_size(&"font_size"), base * 2]
	ui.set_setting(&"text_scale", 0.8)
	if btn.get_theme_font_size(&"font_size") != roundi(base * 0.8):
		return "80%%: %d" % btn.get_theme_font_size(&"font_size")
	ui.set_setting(&"text_scale", 1.0)
	if btn.get_theme_font_size(&"font_size") != base:
		return "100%% volta ao tamanho do tema: %d" % btn.get_theme_font_size(&"font_size")
	# Fora da faixa o valor é rejeitado ou limitado; a escala nunca passa de 200%.
	ui.set_setting(&"text_scale", 5.0)
	if ui.text_scale() > 2.0:
		return "escala acima de 200%%: %s" % ui.text_scale()
	ui.set_setting(&"text_scale", 1.5)
	ui.open_screen("settings")
	await process_frame
	var other := VNUIElements.focus_control(ui.top_screen().elements["sl_master"])
	var lbl := ui.top_screen().find_children("*", "Label", true, false)
	for l: Label in lbl:
		if l.get_theme_font_size(&"font_size") != VNUIAccessibility.scaled_size(l.get_meta(&"vn_base_font_sizes")["font_size"], 1.5):
			return "tela aberta depois do ajuste não nasce escalada"
	return "" if other != null else "sem slider"


func test_acess_foco_visivel() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	await process_frame
	var btn := VNUIElements.focus_control(ui.top_screen().elements["btn_new_game"]) as Button
	var sb := btn.get_theme_stylebox(&"focus") as StyleBoxFlat
	if sb == null or sb.border_width_left < 2 or sb.draw_center:
		return "botão sem moldura de foco"
	if sb.border_color != VNUIAccessibility.DEFAULT_FOCUS:
		return "cor do foco: %s" % sb.border_color
	# colors.focus do tema vale quando existe.
	if VNUIAccessibility.focus_color({"colors": {"focus": "#ff0000"}}) != Color("ff0000"):
		return "colors.focus do tema ignorado"
	if VNUIAccessibility.focus_color({"colors": {"focus": "lixo"}}) != VNUIAccessibility.DEFAULT_FOCUS:
		return "cor inválida deveria cair no padrão"
	return ""


func test_acess_alto_contraste_dialogo() -> String:
	var dim := {"colors": {"text": "#777777", "panel": "#88888880"}}
	var normal := VNUIAccessibility.dialog_colors(dim, false)
	if normal.panel.a >= 1.0 or normal.text != Color("777777"):
		return "sem alto contraste, o tema fica como está"
	var hc := VNUIAccessibility.dialog_colors(dim, true)
	if not is_equal_approx(hc.panel.a, 1.0):
		return "painel deveria ficar opaco"
	if not VNUIAccessibility.has_enough_contrast(hc.text, hc.panel):
		return "texto com contraste %.2f" % VNUIAccessibility.contrast_ratio(hc.text, hc.panel)
	# Texto do tema que já passa é mantido.
	var ok := VNUIAccessibility.dialog_colors({"colors": {"text": "#ffffff", "panel": "#000000"}}, true)
	if ok.text != Color.WHITE:
		return "texto que já passa não deveria mudar"
	# A caixa de confirmação acompanha a configuração.
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	ui.set_setting(&"high_contrast", true)
	ui.show_message("runtime/message/ok")
	await process_frame
	var dlg: VNUIDialog = ui.layer_root(VNLayers.SYSTEM).find_children("*", "Control", true, false).filter(func(n): return n is VNUIDialog)[0]
	var panel_sb := dlg.panel.get_theme_stylebox(&"panel") as StyleBoxFlat
	if panel_sb == null or not is_equal_approx(panel_sb.bg_color.a, 1.0):
		return "caixa não ficou opaca com alto contraste"
	return ""


func test_acess_vn_menu_cancel() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_game(m)
	await process_frame
	if not ui.screen_stack().is_empty():
		return "pilha deveria estar vazia no jogo"
	if not _press(ui, &"vn_menu") or ui.screen_stack() != PackedStringArray(["pause"]):
		return "vn_menu na história deveria abrir a pausa: %s" % ui.screen_stack()
	# Com uma tela aberta, vn_menu não empilha outra pausa; vn_cancel fecha a do topo.
	_press(ui, &"vn_menu")
	if ui.screen_stack() != PackedStringArray(["pause"]):
		return "vn_menu com tela aberta: %s" % ui.screen_stack()
	_press(ui, &"vn_cancel")
	if not ui.screen_stack().is_empty():
		return "vn_cancel deveria fechar a pausa: %s" % ui.screen_stack()
	return ""


# --- Tema (M2-07; UI Spec §7) -------------------------------------------------

func _img() -> ImageTexture:
	return ImageTexture.create_from_image(Image.create(64, 64, false, Image.FORMAT_RGBA8))


func _gold_assets(m: VNModules) -> void:
	for id in ["ui/btn_gold", "ui/btn_gold_hover", "ui/btn_gold_down", "ui/btn_gold_off"]:
		(m.assets as FakeAssets).resources[id] = _img()


func _find(node: Node, type: String) -> Node:
	if node.is_class(type):
		return node
	for c in node.get_children():
		var f := _find(c, type)
		if f != null:
			return f
	return null


func _lum_ok(c: Color, bg: Color, minimum: float) -> bool:
	return VNUITheme.contrast_ratio(Color(c.r, c.g, c.b, 1.0), VNUITheme.opaque(bg)) >= minimum


func test_tema_extends() -> String:
	var r := _setup()
	var t: VNUITheme = r[1].theme_model()
	var gold := t.style("gold")
	if gold.get("font") != "font/title" or int(gold.get("font_size", 0)) != 34:
		return "gold sobrepõe fonte e tamanho: %s" % gold
	if gold.fill.normal != "#1b2a3acc" or gold.get("shape") != "rounded":
		return "gold herda fill e shape de button"
	if float(gold.hover.scale) != 1.06 or float(gold.hover.duration) != 0.12 or not gold.hover.has("glow"):
		return "hover do gold: %s" % gold.hover
	if float(gold.press.scale) != 0.97:
		return "press herdado de button"
	if gold.idle.kind != "pulse" or not gold.image.has("pressed"):
		return "idle e image do gold"
	var circle := t.style("icon_round")
	if circle.shape != "circle" or int(circle.border_width) != 2 or circle.icon_position != "only":
		return "icon_round: %s" % circle
	var cyc := VNUITheme.new()
	cyc.configure({"styles": {"a": {"extends": "b", "font_size": 20}, "b": {"extends": "a", "radius": 3}}})
	var a := cyc.style("a")
	if int(a.get("font_size", 0)) != 20 or int(a.get("radius", 0)) != 3:
		return "ciclo em extends deve ser cortado sem travar: %s" % a
	if not cyc.style("nao_existe").is_empty():
		return "estilo inexistente é vazio"
	return ""


func test_tema_botoes_da_demo() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_gold_assets(m)
	(m.assets as FakeAssets).resources["font/title"] = FontFile.new()
	_to_title(m)
	await process_frame
	var b: Button = ui.top_screen().elements["btn_new_game"]
	# btn_new_game tem o foco inicial (focus_start): a caixa 'normal' dele é a do estado focus; a de repouso fica no metadado.
	var normal := b.get_meta(&"vn_box_normal") as StyleBox
	if not normal is StyleBoxTexture or normal.texture_margin_left != 20.0 or normal.texture != (m.assets as FakeAssets).resources["ui/btn_gold"]:
		return "normal do gold: imagem ui/btn_gold com nine_slice 20"
	if b.get_theme_stylebox("hover").texture != (m.assets as FakeAssets).resources["ui/btn_gold_hover"]:
		return "hover do gold usa ui/btn_gold_hover"
	if b.get_theme_stylebox("disabled").texture != (m.assets as FakeAssets).resources["ui/btn_gold_off"]:
		return "disabled do gold usa ui/btn_gold_off"
	if b.get_theme_color("font_color") != Color("3b2400") or b.get_theme_color("font_hover_color") != Color("000000"):
		return "cores do texto do gold"
	if b.get_theme_font_size("font_size") != 34:
		return "tamanho do gold: %d" % b.get_theme_font_size("font_size")
	if not b.get_theme_font("font") is FontVariation:
		return "a fonte do estilo entra como FontVariation (com reservas por idioma)"
	var ring := b.get_theme_stylebox("focus") as StyleBoxFlat
	if ring == null or ring.draw_center or ring.border_color != Color("6aa9ff") or ring.border_width_left != VNUIAccessibility.FOCUS_BORDER:
		return "anel de foco visível: colors.focus e a espessura da M2-15"
	if ring.corner_radius_top_left != 12:
		return "o anel segue a forma do estilo (radius 12), não o genérico da M2-15: %d" % ring.corner_radius_top_left
	# Botão sem style: estilo padrão "button" (forma lisa).
	ui.open_screen("settings")
	var plain: Button = null
	for id in ui.top_screen().order:
		var def := ui.top_screen().definition(id)
		if def.get("type") == "button" and not def.has("style"):
			plain = ui.top_screen().elements[id]
			break
	if plain == null:
		return "settings deveria ter um botão sem style"
	var flat := plain.get_theme_stylebox("normal") as StyleBoxFlat
	if flat == null or flat.bg_color != Color("1b2a3acc") or flat.corner_radius_top_left != 12 or flat.border_width_left != 2:
		return "estilo padrão button: fill, radius 12, borda 2"
	if plain.get_theme_font_size("font_size") != 30:
		return "button font_size 30"
	return ""


func test_tema_demais_elementos() -> String:
	var probe := {"id": "probe", "kind": "custom", "elements": [
		{"id": "ib", "type": "button", "text": "Info", "icon": "ui/icon", "style": "icon_round", "actions": [{"do": "close_screen"}]},
		{"id": "hs", "type": "hotspot", "label": "x", "area": {"rect": [0.1, 0.1, 0.2, 0.2]}, "actions": []},
		{"id": "lb", "type": "label", "text": "Olá", "style": "title_label"}]}
	var r := _setup({"probe": probe})
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	(m.assets as FakeAssets).resources["ui/icon"] = _img()
	_to_title(m)
	ui.open_screen("probe")
	var s := ui.top_screen()
	var ib: Button = s.elements["ib"]
	if ib.text != "" or ib.tooltip_text != "Info":
		return "icon_position only: sem texto, com a dica '%s'/'%s'" % [ib.text, ib.tooltip_text]
	if ib.get_theme_stylebox("normal").corner_radius_top_left < 1000:
		return "shape circle"
	var h: VNUIHotspot = s.elements["hs"]
	if h.border_hover != Color("ffffffcc") or h.border_focus != Color("6aa9ff") or h.border_width != 3.0:
		return "estilo hotspot: %s %s %s" % [h.border_hover, h.border_focus, h.border_width]
	var lb: RichTextLabel = s.elements["lb"]
	if lb.get_theme_font_size("normal_font_size") != 84:
		return "title_label font_size 84"
	ui.open_screen("settings")
	var toggle := _find(ui.top_screen(), "CheckButton") as CheckButton
	if toggle == null or toggle.get_theme_font_size("font_size") != 24 or not toggle.has_theme_stylebox_override("normal"):
		return "toggle usa o estilo toggle (24)"
	var slider := _find(ui.top_screen(), "HSlider") as HSlider
	if slider == null or not slider.has_theme_stylebox_override("focus"):
		return "slider tem anel de foco"
	return ""


func test_tema_auto_shrink() -> String:
	var t := VNUITheme.new()
	t.configure(_bundle.theme, _bundle.assets)
	var st := t.style("button")
	var font := ThemeDB.fallback_font
	var b := Button.new()
	b.custom_minimum_size.x = 400.0
	b.text = "Configurações"
	t.apply_button(b, st)
	if b.get_theme_font_size("font_size") != 30:
		return "texto curto fica em 30: %d" % b.get_theme_font_size("font_size")
	b.text = "Configurações avançadas do sistema"
	t.apply_button(b, st)
	var size := b.get_theme_font_size("font_size")
	if size >= 30 or size < 15:
		return "texto longo encolhe (entre 15 e 29): %d" % size
	if font.get_string_size(b.text, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x > 400.0 - 48.0:
		return "o texto encolhido deve caber no botão"
	if font.get_string_size(b.text, HORIZONTAL_ALIGNMENT_LEFT, -1, size + 1).x <= 400.0 - 48.0 and size < 30:
		return "o encolhimento deve parar no maior tamanho que cabe"
	if b.clip_text:
		return "se coube, não corta"
	b.text = "x".repeat(200)
	t.apply_button(b, st)
	if b.get_theme_font_size("font_size") != 15 or not b.clip_text or b.custom_minimum_size.x != 400.0:
		return "nem no mínimo cabe: 15, corte com reticências, largura do botão"
	b.text = "Configurações avançadas do sistema"
	var off := st.duplicate(true)
	off.auto_shrink = false
	t.apply_button(b, off)
	if b.get_theme_font_size("font_size") != 30 or b.clip_text:
		return "sem auto_shrink o tamanho não muda"
	t.text_scale = 2.0
	b.text = "Configurações do jogo"
	t.apply_button(b, st)
	var big := b.get_theme_font_size("font_size")
	if big >= 30 or big < 15:
		return "com text_scale 2,0 o tamanho base encolhe para o texto (já escalado) caber: %d" % big
	if font.get_string_size(b.text, HORIZONTAL_ALIGNMENT_LEFT, -1, t.scaled(big)).x > 400.0 - 48.0:
		return "o texto escalado cabe no botão"
	t.text_scale = 1.0
	t.apply_button(b, st)
	if b.get_theme_font_size("font_size") != 30 or b.custom_minimum_size.x != 400.0:
		return "voltar ao normal restaura tamanho e largura"
	# Sem size, a largura disponível é uma fração da resolução base.
	var free := Button.new()
	free.text = "x".repeat(60)
	t.apply_button(free, st)
	var fs := free.get_theme_font_size("font_size")
	if fs >= 30 or font.get_string_size(free.text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x > 1920.0 * VNUITheme.AUTO_SHRINK_WIDTH - 48.0:
		return "sem size: cabe em %s da largura base (%d)" % [VNUITheme.AUTO_SHRINK_WIDTH, fs]
	b.free()
	free.free()
	return ""


func test_nome_do_idioma() -> String:
	# #402: o seletor mostra o idioma na própria língua, e um código fora da tabela cai no nome do Godot
	if VNUIElements.locale_autonym("pt-BR") != "Português (Brasil)" or VNUIElements.locale_autonym("ja") != "日本語":
		return "nome do idioma: %s, %s" % [VNUIElements.locale_autonym("pt-BR"), VNUIElements.locale_autonym("ja")]
	if VNUIElements.locale_autonym("xx-YY").is_empty():
		return "idioma desconhecido ficou sem nome"
	return ""


func test_tema_fonte_por_idioma() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	var res: Dictionary = (m.assets as FakeAssets).resources
	var body := FontFile.new()
	var jp := FontFile.new()
	var zh := FontFile.new()
	res["font/body"] = body
	res["font/title"] = FontFile.new()
	res["font/noto_sans_jp"] = jp
	res["preset/font_zh_hans"] = zh
	var cases := [["ja", [jp]], ["ja-JP", [jp]], ["zh-Hans", [zh]], ["pt-BR", []], ["en", []]]
	for c in cases:
		ui.set_locale_strings({}, c[0])
		var t := ui.theme_model()
		var f := t.font_for(t.style("button")) as FontVariation
		if f == null or f.base_font != body:
			return "%s: a base é a fonte do estilo (fonts.ui)" % c[0]
		if f.fallbacks.size() != c[1].size() or (not c[1].is_empty() and f.fallbacks[0] != c[1][0]):
			return "%s: reservas %s" % [c[0], f.fallbacks]
	# Sem nenhuma fonte carregada, vale a fonte padrão do Godot.
	var bare := VNUITheme.new()
	bare.configure({})
	if bare.font_for({}) != ThemeDB.fallback_font:
		return "sem fonte, a do Godot"
	# Trocar o idioma com a tela aberta refaz os botões com a reserva nova.
	ui.set_locale_strings({}, "pt-BR")
	_to_title(m)
	var b: Button = ui.top_screen().elements["btn_new_game"]
	var fv := b.get_theme_font("font") as FontVariation
	if fv == null or fv.fallbacks.size() != 0:
		return "pt-BR sem reserva"
	ui.set_locale_strings({}, "ja")
	b = ui.top_screen().elements["btn_new_game"]
	fv = b.get_theme_font("font") as FontVariation
	if fv == null or fv.fallbacks.size() != 1:
		return "trocar para ja liga a reserva no botão já aberto"
	return ""


func test_tema_alto_contraste() -> String:
	if absf(VNUITheme.contrast_ratio(Color.WHITE, Color.BLACK) - 21.0) > 0.01:
		return "contraste branco/preto = 21"
	var fixed := VNUITheme.ensure_contrast(Color("777777"), Color("808080"))
	if VNUITheme.contrast_ratio(fixed, Color("808080")) < 4.5:
		return "ensure_contrast chega a 4,5"
	if VNUITheme.ensure_contrast(Color.WHITE, Color.BLACK) != Color.WHITE:
		return "cor que já contrasta não muda"
	var t := VNUITheme.new()
	t.configure({"colors": {"text": "#777777", "panel": "#808080cc"}})
	if t.dialogue_panel_color().a >= 1.0 or t.dialogue_text_color() != Color("777777"):
		return "sem high_contrast nada muda"
	t.high_contrast = true
	if t.dialogue_panel_color().a != 1.0 or not _lum_ok(t.dialogue_text_color(), t.dialogue_panel_color(), 4.5):
		return "caixa de diálogo: fundo opaco e texto com contraste >= 4,5"
	var st := {"fill": {"normal": "#808080", "disabled": "#808080"}, "text_color": {"normal": "#909090", "disabled": "#909090"}}
	var b := Button.new()
	t.high_contrast = false
	t.apply_button(b, st)
	if b.get_theme_color("font_color") != Color("909090"):
		return "sem high_contrast a cor do estilo vale"
	t.high_contrast = true
	t.apply_button(b, st)
	if not _lum_ok(b.get_theme_color("font_color"), Color("808080"), 4.5):
		return "texto normal com contraste >= 4,5"
	if not _lum_ok(b.get_theme_color("font_disabled_color"), Color("808080"), 3.0):
		return "texto desabilitado com contraste >= 3"
	b.free()
	# Pelo jogo: a configuração refaz o estilo das telas abertas, sem reconstruir.
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	ui.open_screen("settings")
	var s := ui.top_screen()
	var plain: Button = null
	for id in s.order:
		if s.definition(id).get("type") == "button" and not s.definition(id).has("style"):
			plain = s.elements[id]
			break
	if absf(plain.get_theme_stylebox("normal").bg_color.a - 0.8) > 0.01:
		return "fundo do button é translúcido por padrão"
	ui.set_setting(&"high_contrast", true)
	if ui.top_screen() != s or not is_instance_valid(plain) or plain.get_theme_stylebox("normal").bg_color.a != 1.0:
		return "high_contrast torna o fundo opaco na mesma tela"
	for st_name in ["normal", "hover", "pressed"]:
		if plain.get_theme_stylebox(st_name).bg_color.a != 1.0:
			return "estado %s opaco" % st_name
	if not _lum_ok(plain.get_theme_color("font_hover_color"), plain.get_theme_stylebox("hover").bg_color, 4.5):
		return "texto do hover com contraste"
	ui.set_setting(&"high_contrast", false)
	if absf(plain.get_theme_stylebox("normal").bg_color.a - 0.8) > 0.01:
		return "desligar volta ao estilo do tema"
	ui.set_setting(&"text_scale", 1.5)
	if plain.get_theme_font_size("font_size") != 45:
		return "text_scale 1,5 muda a fonte: %d" % plain.get_theme_font_size("font_size")
	return ""


func test_tema_animacoes_e_sons() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_gold_assets(m)
	var assets := m.assets as FakeAssets
	for id in ["sfx/hover", "sfx/click"]:
		assets.resources[id] = AudioStreamWAV.new()
	var audio := m.audio as FakeAudioManager
	_to_title(m)
	await process_frame
	await process_frame
	var b: Button = ui.top_screen().elements["btn_new_game"]
	var fx: VNUIButtonFx = b.get_meta(&"vn_fx")
	if not fx.is_idle_running():
		return "o idle (pulse em loop) do gold deve estar rodando"
	b.mouse_entered.emit()
	await create_timer(0.3).timeout
	if absf(b.scale.x - 1.06) > 0.01:
		return "hover escala 1,06: %s" % b.scale
	if fx.is_idle_running():
		return "o idle para durante o hover"
	if not audio.calls.any(func(c): return c.method == &"play" and c.args[0] == "sfx/hover"):
		return "som de hover"
	b.button_down.emit()
	await create_timer(0.3).timeout
	if absf(b.scale.x - 0.97) > 0.01:
		return "press escala 0,97: %s" % b.scale
	if not audio.calls.any(func(c): return c.method == &"play" and c.args[0] == "sfx/click"):
		return "som de press"
	b.button_up.emit()
	b.mouse_exited.emit()
	await create_timer(0.4).timeout
	if absf(b.scale.x - 1.0) > 0.08 or not fx.is_idle_running():
		return "ao sair volta ao repouso e o idle recomeça: %s" % b.scale
	# reduce_motion: sem idle, sem escala (só corte seco).
	ui.set_setting(&"reduce_motion", true)
	if fx.is_idle_running():
		return "reduce_motion para o idle"
	b.mouse_entered.emit()
	await create_timer(0.25).timeout
	if b.scale != Vector2.ONE:
		return "reduce_motion: hover não escala (%s)" % b.scale
	b.mouse_exited.emit()
	ui.set_setting(&"reduce_motion", false)
	await create_timer(0.3).timeout
	if not fx.is_idle_running():
		return "desligar reduce_motion religa o idle"
	# Botão desabilitado não reage nem toca som.
	var n := audio.count_calls(&"play")
	var load_btn: Button = ui.top_screen().elements["btn_load"]
	if not load_btn.disabled:
		return "Carregar sem save está desabilitado"
	load_btn.mouse_entered.emit()
	await create_timer(0.2).timeout
	if load_btn.scale != Vector2.ONE or audio.count_calls(&"play") != n:
		return "botão desabilitado não anima nem toca som"
	return ""


func test_tema_dialogo() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_to_title(m)
	await process_frame
	_click(ui, "btn_quit")
	if ui.open_dialogs().is_empty():
		return "Sair abre a confirmação"
	var d := ui.open_dialogs()[0]
	var panel := d.panel.get_theme_stylebox("panel") as StyleBoxFlat
	if panel == null or panel.bg_color != Color("1b2a3acc"):
		return "painel usa colors.panel do tema"
	var yes := d.buttons[0].get_theme_stylebox("normal") as StyleBoxFlat
	if yes == null or yes.corner_radius_top_left != 12 or d.buttons[0].get_theme_font_size("font_size") != 30:
		return "botões usam dialog.button_style (button)"
	ui.set_setting(&"high_contrast", true)
	if (d.panel.get_theme_stylebox("panel") as StyleBoxFlat).bg_color.a != 1.0:
		return "high_contrast torna o painel opaco, com a caixa aberta"
	ui.answer_dialog(false)
	return ""


func test_rotulo_do_slider_com_contorno() -> String:
	# #402: o rótulo de slider e de select segue o outline do estilo label, como o label comum
	var t := VNUITheme.new()
	t.configure({"styles": {"label": {"outline": {"color": "#000000", "size": 6}}}})
	var l := Label.new()
	t.apply_plain_label(l, t.style("label"))
	var ok := l.get_theme_constant("outline_size") == 6 and l.get_theme_color("font_outline_color") == Color.BLACK
	l.free()
	return "" if ok else "o rótulo do slider ignora o outline do estilo"


func test_tema_legendas() -> String:
	var view := VNCaptionView.new()
	_host.add_child(view)
	view.set_caption(&"sfx", "(click)")
	var label := _find(view, "Label") as Label
	if label == null or absf(label.get_theme_stylebox("normal").bg_color.a - 0.7) > 0.01:
		return "sem tema, o painel neutro (preto a 70%)"
	var t := VNUITheme.new()
	t.configure({"colors": {"text": "#777777"}, "fonts": {"ui_size": 20}})
	view.apply_theme(t)
	if label.get_theme_color("font_color") != Color("777777"):
		return "a legenda já na tela usa a cor do texto do tema"
	t.high_contrast = true
	view.apply_theme(t)
	var bg: Color = label.get_theme_stylebox("normal").bg_color
	if bg.a != 1.0 or not _lum_ok(label.get_theme_color("font_color"), bg, 4.5):
		return "alto contraste: painel opaco e texto >= 4,5:1"
	view.set_caption(&"voice", "olá")
	var second := view.get_node("Root/Lines/Voice") as Label
	if second.get_theme_stylebox("normal").bg_color.a != 1.0:
		return "legenda nova nasce com o tema"
	view.queue_free()
	return ""


func test_tema_foco_e_escala_com_acessibilidade() -> String:
	var r := _setup()
	var m: VNModules = r[0]
	var ui: VNRuntimeUIManager = r[1]
	_gold_assets(m)
	_to_title(m)
	await process_frame
	var btn: Button = ui.top_screen().elements["btn_new_game"]
	# Estado focus do estilo (borda e5 do button, imagem de foco do gold): a caixa 'normal' é trocada ao focar.
	var fx: VNUIButtonFx = btn.get_meta(&"vn_fx")
	btn.focus_exited.emit()   # começa sem foco (o botão nasce focado por focus_start)
	var before := btn.get_theme_stylebox("normal")
	if before.texture != (m.assets as FakeAssets).resources["ui/btn_gold"]:
		return "sem foco, a caixa normal é a ui/btn_gold"
	btn.focus_entered.emit()
	var focused := btn.get_theme_stylebox("normal")
	if focused == before or focused.texture != (m.assets as FakeAssets).resources["ui/btn_gold_hover"]:
		return "com foco a caixa normal vira a do estado focus (ui/btn_gold_hover)"
	btn.focus_exited.emit()
	if btn.get_theme_stylebox("normal") != before:
		return "sem foco a caixa normal volta"
	# A passada de acessibilidade não troca o anel que o tema já pôs.
	var ring := btn.get_theme_stylebox("focus")
	VNUIAccessibility.apply_focus_style(ui.top_screen(), ui.focus_color())
	if btn.get_theme_stylebox("focus") != ring:
		return "apply_focus_style respeita o anel do tema"
	# A escala é uma só: 34 (gold) x 1,5 = 51, e nunca 51 x 1,5.
	ui.set_setting(&"text_scale", 1.5)
	if btn.get_theme_font_size("font_size") != 51:
		return "text_scale 1,5 sobre 34: %d" % btn.get_theme_font_size("font_size")
	ui.set_setting(&"text_scale", 1.5)
	ui.set_setting(&"high_contrast", true)
	ui.set_setting(&"high_contrast", false)
	if btn.get_theme_font_size("font_size") != 51:
		return "reaplicar não escala duas vezes: %d" % btn.get_theme_font_size("font_size")
	ui.set_setting(&"text_scale", 1.0)
	if btn.get_theme_font_size("font_size") != 34:
		return "voltar a 100%% volta ao tamanho do tema: %d" % btn.get_theme_font_size("font_size")
	# A caixa de confirmação mantém o estilo do tema com o alto contraste ligado e desligado.
	_click(ui, "btn_quit")
	var d := ui.open_dialogs()[0]
	if not d.panel.get_theme_stylebox("panel") is StyleBoxFlat or d.panel.get_theme_stylebox("panel").bg_color != Color("1b2a3acc"):
		return "caixa com o painel do tema"
	ui.set_setting(&"high_contrast", true)
	ui.set_setting(&"high_contrast", false)
	if absf(d.panel.get_theme_stylebox("panel").bg_color.a - 0.8) > 0.01:
		return "desligar o alto contraste devolve o painel do tema (e não o tira)"
	ui.answer_dialog(false)
	return ""
