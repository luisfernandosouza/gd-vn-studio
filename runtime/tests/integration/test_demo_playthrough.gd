extends SceneTree
## Integração da demo jogável (M2-16, RT §2.1 e §3): do título aos créditos com os módulos reais.
##
##   python3 docs/specs/tools/compile_bundle.py ../gd-vn-studio-demo --godot runtime docs/specs/examples/fishing-plugin
##   godot --headless --path runtime --script res://tests/integration/test_demo_playthrough.gd
##
## Monta o registro com [VNRuntimeModules] (armazenamento em memória), roda o boot, começa um novo
## jogo, atravessa as cenas escolhendo a primeira opção habilitada (e saindo dos [code]interact[/code]),
## salva, abre a galeria e os créditos e repete tudo com o modo stream ligado. Sai com 1 se algo falhar.

const MAX_STEPS := 4000

var _passed := 0
var _failed := 0


## Palco que anota o que o Engine pede ao jogador (escolhas e hotspots).
class RecordingStage extends VNRuntimeStage:
	var options: Array = []
	var exit_option: Dictionary = {}

	func show_choices(prompt: String, opts: Array[Dictionary]) -> void:
		options = opts.duplicate()
		exit_option = {}
		super.show_choices(prompt, opts)

	func show_hotspots(hotspots: Array[Dictionary], exit_opt: Dictionary = {}, prompt: String = "") -> void:
		options = hotspots.duplicate()
		exit_option = exit_opt
		super.show_hotspots(hotspots, exit_opt, prompt)

	func clear_interaction() -> void:
		options = []
		exit_option = {}
		super.clear_interaction()


func _initialize() -> void:
	await process_frame   # a árvore só aceita nós de jogo depois do primeiro quadro
	for filter in [false, true]:
		await _run("jogo_do_titulo_ao_fim_filtro_%s" % filter, filter)
	print("%d/%d testes de integração da demo passaram." % [_passed, _passed + _failed])
	quit(1 if _failed > 0 else 0)


func _run(name: String, filter: bool) -> void:
	var msg: String = await _playthrough(filter)
	if msg.is_empty():
		_passed += 1
		print("ok      ", name)
	else:
		_failed += 1
		print("FALHOU  ", name, ": ", msg)


func _playthrough(filter: bool) -> String:
	var m := VNRuntimeModules.create()
	var stage := RecordingStage.new()
	m.stage = stage
	m.storage = VNMemoryStorage.new()
	m.bind_all()
	# O filtro já respondido: a pergunta da primeira abertura não bloqueia o título.
	m.storage.write_json("settings.json", {"content_filter": filter})
	var host := Node.new()
	root.add_child(host)
	m.attach_all(host)
	var loader := VNBundleLoader.new(VNBundleLoader.DEFAULT_DIR, VNBuildConfig.development())
	var boot := VNBoot.new(m, loader)
	var failure := []
	boot.failed.connect(func(code, detail): failure.append("%s: %s" % [code, detail]))
	boot.locale_changed.connect(func(l, s):
		m.engine.set_locale(l, s)
		m.ui.set_locale_strings(s, l))
	var title := [false]
	boot.reached_title.connect(func(): title[0] = true)
	boot.run()
	await process_frame
	if not failure.is_empty():
		return "boot falhou: " + failure[0]
	if not title[0] or m.engine.phase() != VNPhase.TITLE:
		return "o título não abriu (fase %s)" % m.engine.phase()
	if m.ui.screen_stack().is_empty() or m.ui.screen_stack()[-1] != "title":
		return "a tela do título não está aberta: %s" % [m.ui.screen_stack()]
	if not m.plugins.load_failures().is_empty():
		return "plugin não carregou: %s" % [m.plugins.load_failures()]
	var errors := []
	m.engine.content_error.connect(func(code, message, _c): errors.append("%s: %s" % [code, message]))

	var free_play: String = await _free_play(m)
	if not free_play.is_empty():
		return "modo livre: " + free_play

	m.engine.new_game()
	var lines := 0
	var choices := 0
	var activities := [0]
	var activities_started := 0
	var scenes := {}
	var trace := []
	m.engine.node_entered.connect(func(scene, node, t):
		scenes[scene] = true
		trace.append("%s/%s:%s" % [scene.left(8), node.left(8), t]))
	m.engine.activity_finished.connect(func(_s, _n, _a, st, _o):
		activities[0] += 1
		if st != &"completed":
			failure.append("atividade terminou com %s" % st))
	var saved := false
	var steps := 0
	# GAME_END passa direto para TITLE (RT §2): o fim se vê pela mudança de fase.
	var ended := [false]
	m.engine.phase_changed.connect(func(phase, _prev): ended[0] = ended[0] or phase == VNPhase.GAME_END)
	while not ended[0] and steps < MAX_STEPS:
		steps += 1
		await process_frame
		if not errors.is_empty():
			return "erro de conteúdo: " + errors[0]
		if not failure.is_empty():
			return failure[0]
		if filter and stage.is_showing_sensitive():
			return "o modo stream está ligado, mas o palco mostra conteúdo sensível (passo %d)" % steps
		match m.engine.phase():
			VNPhase.SELECTION_POINT:
				var picked := _pick(stage)
				if picked.is_empty():
					return "ponto de seleção sem opção habilitada (passo %d)" % steps
				choices += 1
				var r := m.engine.choose(picked)
				if not r.ok:
					return "choose(%s) recusado: %s" % [picked, r]
			VNPhase.ACTIVITY:
				# O minijogo da pescaria (plugin de exemplo): o jogador pesca e o tempo acaba.
				var game := _find_game(stage)
				if game == null:
					return "a atividade começou, mas o overlay da pescaria não está na camada do plugin"
				activities_started += 1
				# Pausar para o minijogo: o tempo dele não anda (RT §5.3 passo 7).
				await process_frame
				m.engine.set_paused(true)
				var left: float = game.get(&"_time_left")
				await create_timer(0.3).timeout
				var after: float = game.get(&"_time_left")
				m.engine.set_paused(false)
				if after != left:
					return "com o jogo pausado, o tempo da pescaria andou de %f para %f" % [left, after]
				game.finished.emit({"fish_count": 5, "score": 50})
				await process_frame
			VNPhase.SCENE_RUNNING:
				if not stage.options.is_empty() or not stage.exit_option.is_empty():
					var picked := _pick(stage)
					if picked.is_empty():
						return "escolha sem opção habilitada (passo %d)" % steps
					choices += 1
					m.engine.choose(picked)
				else:
					lines += 1
					m.engine.advance()
					if not saved and lines > 3 and m.engine.can_save():
						var sr := m.saves.save(&"slot_1")
						if not sr.ok:
							return "salvar falhou: %s" % sr
						saved = true
	if not ended[0]:
		return "o jogo não terminou em %d passos (fase %s, cena %s); últimos nós: %s; opções: %s" % [MAX_STEPS, m.engine.phase(), m.engine.current_scene(), trace.slice(-8), stage.options]
	if not saved:
		return "nunca deu para salvar"
	if activities_started == 0 or activities[0] != activities_started:
		return "a pescaria não rodou até o fim (%d iniciadas, %d concluídas)" % [activities_started, activities[0]]
	if scenes.size() < 4:
		return "só %d cenas rodaram (esperava as do capítulo 1 e a do 2)" % scenes.size()
	if not m.saves.has_save():
		return "o save não ficou registrado"

	# Carregar o save do meio do jogo: volta a uma cena em andamento.
	var lr := m.saves.load_slot(&"slot_1")
	if not lr.ok:
		return "carregar o save falhou: %s" % lr
	await process_frame
	if not VNPhase.is_in_game(m.engine.phase()):
		return "depois de carregar, o jogo devia estar em andamento (fase %s)" % m.engine.phase()
	m.engine.return_to_title()
	await process_frame

	# Créditos e galeria pela pilha de telas.
	if m.engine.phase() != VNPhase.TITLE:
		return "depois do fim o jogo devia estar no título (fase %s)" % m.engine.phase()
	for screen in ["credits", "gallery"]:
		m.ui.open_screen(screen)
		await process_frame
		if m.ui.screen_stack().is_empty() or m.ui.screen_stack()[-1] != screen:
			return "a tela %s não abriu: %s" % [screen, m.ui.screen_stack()]
		m.ui.close_screen()
		await process_frame
	m.detach_all()
	host.queue_free()
	return ""


## Pescaria pelo título (SDK §6.1), com o Stage, o UI Manager e a entrada de verdade: o
## minijogo fica acima das telas, recebe as teclas e o Esc pausa e pergunta se sai.
func _free_play(m: VNModules) -> String:
	m.ui.open_screen("extras")
	await process_frame
	var game := await _start_from_extras(m)
	if game == null:
		return "a pescaria não começou pelo botão da tela extras"
	var layer := _canvas_layer(game)
	if layer == null or layer.layer <= VNLayers.SCREENS:
		return "o minijogo está na camada %s, abaixo das telas" % ["?" if layer == null else str(layer.layer)]
	game.set(&"_bite_left", 1.0)
	await _key(KEY_SPACE)
	if int(game.get(&"_fish")) != 1:
		return "a tecla de confirmar não chegou ao minijogo"
	await _key(KEY_ESCAPE)
	if m.ui.open_dialogs().size() != 1:
		return "Esc não perguntou se sai do minijogo"
	if _canvas_layer(m.ui.open_dialogs()[0]).layer <= layer.layer:
		return "a confirmação ficou atrás do minijogo"
	var left: float = game.get(&"_time_left")
	await create_timer(0.2).timeout
	if game.get(&"_time_left") != left:
		return "o minijogo seguiu correndo durante a pergunta"
	await _key(KEY_ESCAPE)   # "Não"
	await create_timer(0.2).timeout
	if not m.ui.open_dialogs().is_empty() or game.get(&"_time_left") >= left or int(game.get(&"_fish")) != 1:
		return "responder Não deveria retomar de onde parou"
	await _key(KEY_ESCAPE)
	m.ui.answer_dialog(true)
	await process_frame
	var err := _back_on_extras(m, "cancelled")
	if not err.is_empty():
		return "ao sair, " + err
	if is_instance_valid(game):
		return "o minijogo ficou na tela depois de sair"
	game = await _start_from_extras(m)
	if game == null:
		return "a pescaria não começou de novo"
	game.set(&"_score", 4321)
	game.set(&"_time_left", 0.0)
	await process_frame
	await process_frame
	err = _back_on_extras(m, "")
	if not err.is_empty():
		return "ao terminar, " + err
	if not str(m.saves.get_records(&"fishing", &"high_scores")).contains("4321"):
		return "o recorde não foi atualizado: %s" % str(m.saves.get_records(&"fishing", &"high_scores"))
	# O quadro da tela que ficou aberta, sem reabri-la, e o foco no botão que abriu o minijogo.
	var shown := _screen_text(m.ui.top_screen()).replace(".", "").replace(",", "")
	if not shown.contains("4321"):
		return "o quadro da tela não mostra o recorde novo: %s" % _screen_text(m.ui.top_screen())
	if root.gui_get_focus_owner() != VNUIElements.focus_control(m.ui.top_screen().elements["btn_fishing"]):
		return "o foco não voltou ao botão da pescaria"
	m.ui.close_screen()
	return ""


func _start_from_extras(m: VNModules) -> FishingGame:
	var screen: VNUIScreen = m.ui.top_screen()
	VNUIElements.focus_control(screen.elements["btn_fishing"]).grab_focus()
	await _key(KEY_ENTER)
	await process_frame
	var found := root.find_children("*", "Control", true, false).filter(func(n): return n is FishingGame and not n.is_queued_for_deletion())
	return null if found.is_empty() else found[0] as FishingGame


func _back_on_extras(m: VNModules, outcome: String) -> String:
	if not m.plugins.current_activity().is_empty():
		return "a atividade continua"
	if m.ui.screen_stack() != PackedStringArray(["title", "extras"]):
		return "as telas são %s" % [m.ui.screen_stack()]
	if not outcome.is_empty() and m.variables.read("sys.ui.last_activity_outcome") != outcome:
		return "o resultado é %s" % m.variables.read("sys.ui.last_activity_outcome")
	if root.gui_get_focus_owner() == null:
		return "a tela ficou sem foco"
	return ""


func _screen_text(screen: VNUIScreen) -> String:
	var lines := screen.find_children("*", "RichTextLabel", true, false).map(func(l): return l.text)
	return " | ".join(lines)


func _canvas_layer(node: Node) -> CanvasLayer:
	while node != null and not node is CanvasLayer:
		node = node.get_parent()
	return node as CanvasLayer


func _key(code: Key) -> void:
	var e := InputEventKey.new()
	e.keycode = code
	e.pressed = true
	root.push_input(e)
	e = e.duplicate()
	e.pressed = false
	root.push_input(e)
	await process_frame


func _find_game(stage: RecordingStage) -> FishingGame:
	var layer := stage.get_layer(VNLayers.PLUGIN_OVERLAYS)
	if layer == null:
		return null
	for c in layer.get_children():
		if c is FishingGame:
			return c
	return null


## A primeira opção habilitada (ou a saída do interact), em id.
func _pick(stage: RecordingStage) -> String:
	for o in stage.options:
		if o is Dictionary and o.get("enabled", true) and o.get("visible", true):
			return String(o.get("id", ""))
	if not stage.exit_option.is_empty():
		return String(stage.exit_option.get("id", ""))
	return ""
