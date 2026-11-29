class_name VNSelfcheck
extends RefCounted
## Verificação do staging, [code]--vn-selfcheck[/code] (Build System §12).
##
## Antes de exportar, o Build System roda
## [code]godot --headless --path staging -- --vn-selfcheck[/code]. Os 4 passos:
## [br]1. carrega e confere todos os [code].vnb[/code] ([VNBundleLoader]: hash do
## cabeçalho, [code]CONTENT_HASHES[/code] e [code]content_hash[/code], BS §8.2) e o
## arquivo de cada idioma do projeto;
## [br]2. todo caminho de asset do bundle começa com [code]res://[/code] e o arquivo
## existe no staging. Caminho com outro esquema, relativo ou que sobe de pasta é
## [constant CODE_PATH] (B018);
## [br]3. carrega scripts e cenas de todos os plugins e chama [code]_vn_init[/code]
## (o Plugin Host real, com os módulos do runtime em volta: a NarrativeAPI que o
## plugin recebe é a do jogo, só que sobre um armazenamento em memória);
## [br]4. inicia um novo jogo e roda até o primeiro ponto de seleção depois de uma
## cena (ou até o fim do jogo, se ele vier antes), sem renderizar e em modo
## automático ([code]vn_selfcheck_stage.gd[/code] e
## [code]vn_selfcheck_plugin_host.gd[/code]). O RNG usa uma semente fixa, com ou sem
## [code]settings.reproducible_rng[/code], para a verificação dar o mesmo resultado
## sempre. Limite de [constant TIME_LIMIT_SECONDS] s.
##
## Falha: [constant CODE_START] (B006), com a causa em [member cause] e o trecho
## técnico em [member detail]; B018 só no passo 2. Nada é gravado no disco do
## jogador: saves e perfil vão para um [VNMemoryStorage].

const CODE_START := &"B006"
const CODE_PATH := &"B018"

## Limite do passo 4 (BS §12).
const TIME_LIMIT_SECONDS := 60.0
## Semente do passo 4 (16 dígitos hexadecimais).
const FIXED_SEED := "5e1fc4ec4e1f0001"
const ASSETS_PREFIX := "res://vn_content/assets/"
const PLUGIN_FILE_EXTENSIONS: Array[String] = ["gd", "tscn", "scn"]

const StagePlugin := preload("res://vn_runtime/selfcheck/vn_selfcheck_stage.gd")
const PluginHostScript := preload("res://vn_runtime/selfcheck/vn_selfcheck_plugin_host.gd")

## Contrato de cada módulo, para achar a implementação real em [code]res://vn_runtime/[/code].
const CONTRACTS := {
	&"engine": &"VNNarrativeEngine", &"scheduler": &"VNSceneScheduler", &"conditions": &"VNConditionEvaluator",
	&"state": &"VNStateManager", &"variables": &"VNVariableManager", &"events": &"VNEventBus",
	&"saves": &"VNSaveManager", &"audio": &"VNAudioManager", &"ui": &"VNUIManager", &"assets": &"VNAssets",
}

## Os passos terminaram (um por vez, na ordem).
signal _finished

var loader: VNBundleLoader
var modules: VNModules
## Nó onde os módulos que precisam de árvore se penduram (o do boot).
var parent: Node
## Limite do passo 4, em segundos (o do BS §12; os testes usam menos).
var time_limit := TIME_LIMIT_SECONDS
## Raiz dos plugins no pacote; só os testes mudam.
var plugins_root := ""

## &"" sem erro; senão [constant CODE_START] ou [constant CODE_PATH].
var code: StringName = &""
## Causa para o autor (BS §13: "{causa}").
var cause := ""
## Texto técnico, para "Detalhes".
var detail := ""
## Passos concluídos, em ordem (1 a 4).
var steps_done: PackedInt32Array = []
## Uma linha por passo concluído.
var report: PackedStringArray = []

var _stage: Object
var _host: Object
var _scenes_started := 0
var _selection_points := 0
var _step4_done := false


func _init(p_loader: VNBundleLoader, p_parent: Node) -> void:
	loader = p_loader
	parent = p_parent


## Roda os 4 passos. Devolve [code]false[/code] na primeira falha, com
## [member code], [member cause] e [member detail] preenchidos.
func run() -> bool:
	if not _step_bundle():
		return false
	if not _step_assets():
		return false
	if not _build_modules():
		return false
	var ok := _step_plugins()
	if ok:
		ok = await _step_new_game()
	await _cleanup()
	return ok


# --- Passo 1: bundle -------------------------------------------------------------

func _step_bundle() -> bool:
	loader.check_asset_paths = false   # o passo 2 acusa o caminho com B018, em vez do G001 do boot
	if not loader.load_all():
		return _fail(CODE_START, _loader_cause(loader.error_code), "%s: %s" % [loader.error_code, loader.error_detail])
	var proj := project()
	var langs: Array = proj.get("locales", [])
	for lang in langs:
		if not loader.has_locale(String(lang)):
			return _fail(CODE_START, "o idioma %s está no projeto mas o arquivo dele não está no pacote" % lang, "locales/%s ausente em %s" % [lang, loader.dir])
		if loader.load_locale(String(lang)) == null:
			return _fail(CODE_START, _loader_cause(loader.error_code), "idioma %s: %s: %s" % [lang, loader.error_code, loader.error_detail])
	_done(1, "bundle %s conferido (%s, %s, %d idiomas)" % [loader.dir, loader.form, loader.bundle.get("content_hash", ""), langs.size()])
	return true


func _loader_cause(g_code: StringName) -> String:
	match g_code:
		VNBootMessages.G002:
			return "os arquivos do pacote do jogo não conferem com o hash do build (corrompidos ou de outro build)"
		_:
			return "o pacote do jogo está ausente, não decodifica ou é de uma versão incompatível"


# --- Passo 2: caminhos de asset ------------------------------------------------------

func _step_assets() -> bool:
	var assets: Dictionary = loader.bundle.get("assets", {})
	var ids := assets.keys()
	ids.sort()
	for id in ids:
		var path := String((assets[id] as Dictionary).get("path", ""))
		if not is_package_path(path):
			return _fail(CODE_PATH, "o pacote do jogo aponta para um arquivo fora dele (%s)" % id, "asset %s: caminho '%s' não é res:// do pacote" % [id, path])
	for id in ids:
		var path := _staged_path(String(assets[id].path))
		# O arquivo original, não o importado: o selfcheck é do staging, e um .import sobrando não prova nada.
		if not FileAccess.file_exists(path):
			return _fail(CODE_START, "o arquivo do asset %s não está no pacote do jogo" % id, "asset %s: %s não existe" % [id, path])
	_done(2, "%d assets com caminho res:// e arquivo presente" % assets.size())
	return true


## Caminho de asset que fica dentro do pacote: [code]res://[/code], sem [code]..[/code]
## e com algo depois do esquema.
static func is_package_path(path: String) -> bool:
	if not path.begins_with("res://") or path.length() <= "res://".length():
		return false
	for part in path.trim_prefix("res://").split("/"):
		if part == ".." or part == ".":
			return false
	return true


## Onde o arquivo está de fato: com [code]--vn-bundle[/code] os assets do projeto vêm de [code]<pasta>/assets/[/code] (RT §2.1).
func _staged_path(path: String) -> String:
	if loader.dir != VNBundleLoader.DEFAULT_DIR and path.begins_with(ASSETS_PREFIX):
		return loader.dir + "assets/" + path.trim_prefix(ASSETS_PREFIX)
	return path


# --- Módulos ----------------------------------------------------------------------------

## Registro com os módulos reais, sobre armazenamento em memória; só o palco e o
## Plugin Host são as versões automáticas do selfcheck.
func _build_modules() -> bool:
	modules = VNModules.new()
	var found := _discover()
	var missing := PackedStringArray()
	for id in CONTRACTS:
		if not found.has(id):
			missing.append("%s (%s)" % [CONTRACTS[id], id])
			continue
		modules.set(id, (found[id] as Script).new())
	if not missing.is_empty():
		return _fail(CODE_START, "o runtime do pacote está incompleto: faltam módulos", "sem implementação de: %s" % ", ".join(missing))
	modules.storage = VNMemoryStorage.new()
	# A chave de assinatura de debug (BS §11.1): o build_config.gd do staging pode não ter chave, e o
	# selfcheck não grava nada fora da memória.
	modules.saves.configure({"save_key": VNBuildConfig.DEBUG_SAVE_KEY})
	_stage = StagePlugin.new()
	modules.stage = _stage
	_host = PluginHostScript.new()
	modules.plugins = _host
	modules.bind_all()
	modules.load_bundle(loader.bundle)
	modules.ui.set_licenses(loader.licenses)
	if loader.dir != VNBundleLoader.DEFAULT_DIR:
		modules.assets.set_assets_base(loader.dir + "assets/")   # como o boot com --vn-bundle (RT §2.1)
	var lang := String(project().get("default_locale", "en"))
	var strings: Variant = loader.load_locale(lang)
	modules.engine.set_locale(lang, strings if strings is Dictionary else {})
	modules.state.set_system_value("sys.locale", lang)
	return true


## id do módulo → [Script] da primeira implementação concreta, em ordem de nome, de cada contrato.
func _discover() -> Dictionary:
	var classes := {}
	for c in ProjectSettings.get_global_class_list():
		classes[c["class"]] = c
	var names := classes.keys()
	names.sort_custom(func(a, b): return String(a) < String(b))
	var contract_ids := {}
	for id in CONTRACTS:
		contract_ids[CONTRACTS[id]] = id
	var out := {}
	for n in names:
		var info: Dictionary = classes[n]
		if info.get("is_abstract", false) or not String(info["path"]).begins_with("res://vn_runtime/") or contract_ids.has(n):
			continue
		var cur: StringName = n
		var guard := 0
		while classes.has(cur) and guard < 64:
			cur = classes[cur]["base"]
			if contract_ids.has(cur):
				var id: StringName = contract_ids[cur]
				if not out.has(id):
					out[id] = load(info["path"])
				break
			guard += 1
	return out


func project() -> Dictionary:
	return loader.bundle.get("project", {})


# --- Passo 3: plugins ----------------------------------------------------------------------

func _step_plugins() -> bool:
	if not plugins_root.is_empty():
		_host.plugins_root = plugins_root
	_host.attach(parent)
	_host.load_plugins(loader.plugins)
	var failures: Array[Dictionary] = _host.load_failures()
	if not failures.is_empty():
		var f: Dictionary = failures[0]
		return _fail(CODE_START, "o plugin %s não carregou: %s" % [f.id, f.error], "; ".join(failures.map(func(x): return "%s: %s" % [x.id, x.error])))
	var files := 0
	var entries: Dictionary = loader.plugins.get("plugins", {})
	var ids := entries.keys()
	ids.sort()
	for id in ids:
		var root := String((entries[id] as Dictionary).get("path", ""))
		for file in _plugin_files(root + "runtime/"):
			files += 1
			var err := _check_plugin_file(file)
			if not err.is_empty():
				return _fail(CODE_START, "o plugin %s tem um arquivo que não carrega: %s" % [id, err], "%s: %s" % [file, err])
	_done(3, "%d plugins carregados, %d arquivos de script e cena conferidos" % [_host.loaded_plugins().size(), files])
	return true


func _plugin_files(dir_path: String) -> PackedStringArray:
	var out := PackedStringArray()
	var dir := DirAccess.open(dir_path)
	if dir == null:
		return out
	for sub in dir.get_directories():
		out.append_array(_plugin_files(dir_path + sub + "/"))
	for f in dir.get_files():
		# Exportado, o .gd vira .gd.remap; o Godot resolve pelo nome original.
		var name := f.trim_suffix(".remap")
		if name.get_extension() in PLUGIN_FILE_EXTENSIONS:
			out.append(dir_path + name)
	return out


func _check_plugin_file(path: String) -> String:
	var res := ResourceLoader.load(path)
	if res == null:
		return "não foi possível carregar"
	if res is Script and not (res as Script).can_instantiate():
		return "o script não compila (erro de sintaxe ou dependência ausente)"
	if res is PackedScene and not (res as PackedScene).can_instantiate():
		return "a cena não pode ser instanciada (recurso ou script ausente)"
	return ""


# --- Passo 4: novo jogo ---------------------------------------------------------------------

func _step_new_game() -> bool:
	var engine := modules.engine
	modules.saves.load_profile()
	modules.rng.new_game(FIXED_SEED)
	engine.phase_changed.connect(_on_phase)
	engine.content_error.connect(_on_content_error)
	_stage.stuck.connect(func(): _finish_game(_stage.failure))
	var tree := Engine.get_main_loop() as SceneTree
	tree.create_timer(time_limit).timeout.connect(func():
		_finish_game("o jogo não chegou a um ponto de seleção em %s s" % str(time_limit)))
	engine.new_game()
	if not _step4_done:
		await _finished
	if code != &"":
		return false
	_done(4, "novo jogo: %d cena(s), %d fala(s), %d escolha(s), %d atividade(s); parou %s" % [
		_scenes_started, _stage.lines_shown, _stage.choices_made, _host.activities_run,
		"no ponto de seleção" if _selection_points > 0 else "no fim do jogo"])
	return true


func _on_phase(phase: StringName, _previous: StringName) -> void:
	if _step4_done:
		return
	match phase:
		VNPhase.SCENE_RUNNING:
			_scenes_started += 1
		VNPhase.SELECTION_POINT:
			if _scenes_started > 0:
				_selection_points += 1
				_finish_game("")
		VNPhase.TITLE:   # fim de jogo (RT §3.4)
			_finish_game("" if _scenes_started > 0 else "o jogo terminou sem rodar nenhuma cena")


func _on_content_error(err_code: StringName, message: String, context: Dictionary) -> void:
	_finish_game("erro de conteúdo %s: %s" % [err_code, message], "%s %s" % [err_code, JSON.stringify(context)])


func _finish_game(failure: String, technical: String = "") -> void:
	if _step4_done:
		return
	_step4_done = true
	_stage.stopped = true
	if not failure.is_empty():
		_fail(CODE_START, failure, technical if not technical.is_empty() else failure)
	_finished.emit()


func _cleanup() -> void:
	if modules == null:
		return
	# O fim pode ter vindo de dentro de uma chamada do Engine: espera ela voltar antes de desmontar.
	var tree := Engine.get_main_loop() as SceneTree
	await tree.process_frame
	if modules.engine != null and modules.engine.phase() != VNPhase.TITLE:
		modules.engine.return_to_title()
	if _host != null:
		_host.shutdown()
		_host.detach()
	# O UI Manager monta HUD e título ao reagir às fases, mesmo sem tela: libera os nós.
	modules.ui.set_hud_visible(false)
	modules.ui.close_all()
	modules.ui.detach()
	await tree.process_frame
	# Os módulos e o registro se referenciam; sem desfazer o ciclo, o Godot acusa vazamento ao sair.
	for id in VNModules.MODULE_IDS:
		modules.set(id, null)
	_stage = null
	_host = null


# --- Resultado ---------------------------------------------------------------------------

func _done(step: int, line: String) -> void:
	steps_done.append(step)
	report.append("passo %d/4: %s" % [step, line])


func _fail(p_code: StringName, p_cause: String, p_detail: String) -> bool:
	if code == &"":
		code = p_code
		cause = p_cause
		detail = p_detail
	return false
