extends Node
## Cena de boot do runtime (RT §3.0).
##
## Opções da linha de comando, depois de [code]--[/code]:
## [br]- [code]--vn-test <casos>[/code]: roda os vetores de conformidade e sai
## com o código do executor (RT §12, spec 08 §4);
## [br]- [code]--vn-measure-vnb <big.vnb> <build_config.json>[/code]: mede decifrar e
## descomprimir um .vnb (BS §15 item 4, só em debug com a pasta tests/);
## [br]- [code]--vn-selfcheck[/code]: a verificação do staging (BS §12, só em
## debug): confere o bundle, os caminhos de asset, os plugins e roda um novo jogo
## até o primeiro ponto de seleção. Sai com 0, ou com 1 se falhar (B006 ou B018);
## [br]- [code]--vn-bundle <res://pasta>[/code]: lê o bundle de outra pasta do
## projeto (RT §2.1), só em debug e no editor;
## [br]- [code]--vn-fakes[/code]: monta o registro com os dublês de
## [code]tests/fakes/[/code] (só em debug, com a pasta tests/), para ver o boot
## chegar ao título antes dos módulos reais.
##
## Sem [code]--vn-fakes[/code], o boot usa os módulos reais ([VNRuntimeModules],
## M2-16): lê o bundle (G001/G002 se estiver ruim) e abre o título.
##
## O executor e os dublês moram em [code]res://tests/[/code], que não entra nos
## templates de exportação (spec 09 §1.2).

const TEST_FLAG := "--vn-test"
const SELFCHECK_FLAG := "--vn-selfcheck"
const MEASURE_FLAG := "--vn-measure-vnb"
const MEASURE_RUNNER := "res://tests/boot/vnb_measure.gd"
const BUNDLE_FLAG := "--vn-bundle"
const FAKES_FLAG := "--vn-fakes"
const TEST_RUNNER := "res://tests/vn_test_runner.gd"
const FAKE_MODULES := "res://tests/fakes/vn_fake_modules.gd"

## Registro dos módulos.
var modules: VNModules
var boot: VNBoot
## Os métodos do Preview da sessão atual: o registro dos handlers só guarda [Callable]s, que não seguram
## o objeto (o último de uma conexão que caiu é solto quando a próxima chega).
var _preview_methods: VNPreviewMethods


func _ready() -> void:
	var args := OS.get_cmdline_user_args()
	if TEST_FLAG in args:
		get_tree().quit(_run_tests(args))
		return
	if MEASURE_FLAG in args:
		get_tree().quit(_run_measure(args))
		return
	if SELFCHECK_FLAG in args:
		_run_selfcheck(args)
		return
	var loader := VNBundleLoader.new(_bundle_dir(args), VNBuildConfig.load_default())
	modules = _create_modules(args)
	modules.attach_all(self)
	# Preview (PP §1): só abre com as opções do Studio, e só em debug ou no runtime do Preview.
	var preview := VNPreview.launch(self, modules, _on_preview_session,
		PackedStringArray(["reproducible_rng", "show_screen"]))
	if preview != null:
		# O runtime do Preview não traz bundle em res://vn_content/ (o pacote é só o motor): o bundle chega
		# em preview.load (PP §1.3, §2). Rodar o boot aqui acusaria G001 ("conteúdo corrompido") sempre.
		modules.ui.load_settings()
		print("vn-boot: Preview aberto; esperando preview.load.")
		return
	boot = VNBoot.new(modules, loader)
	boot.failed.connect(_show_fatal)
	boot.locale_changed.connect(_on_locale_changed)
	boot.reached_title.connect(func(): print("vn-boot: título aberto (%s, idioma %s)." % [loader.bundle.content_hash, boot.locale]))
	boot.run()


## Idioma novo (boot ou configuração): o Engine e o UI Manager recebem os textos do arquivo do idioma.
func _on_locale_changed(locale: String, strings: Dictionary) -> void:
	if modules.engine.has_method("set_locale"):   # os dublês do --vn-fakes não têm
		modules.engine.call("set_locale", locale, strings)
	if modules.ui.has_method("set_locale_strings"):
		modules.ui.call("set_locale_strings", strings, locale)


func _on_preview_session(session: VNPreviewSession) -> void:
	if _preview_methods != null:
		_preview_methods.release()
	_preview_methods = VNPreviewMethods.install(session, modules)


## Janela fechada: grava o perfil pendente (RT §8.5, "ao sair").
func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST and modules != null and modules.saves is VNRuntimeSaveManager:
		(modules.saves as VNRuntimeSaveManager).flush_on_exit()


func _bundle_dir(args: PackedStringArray) -> String:
	var i := args.find(BUNDLE_FLAG)
	if i < 0:
		return VNBundleLoader.DEFAULT_DIR
	if not OS.is_debug_build():
		printerr("vn-boot: %s só existe em debug; usando %s." % [BUNDLE_FLAG, VNBundleLoader.DEFAULT_DIR])
		return VNBundleLoader.DEFAULT_DIR
	if i + 1 >= args.size() or not args[i + 1].begins_with("res://"):
		printerr("vn-boot: %s precisa de uma pasta res://; usando %s." % [BUNDLE_FLAG, VNBundleLoader.DEFAULT_DIR])
		return VNBundleLoader.DEFAULT_DIR
	return args[i + 1]


## O registro com os módulos reais; os dublês só com --vn-fakes em debug.
func _create_modules(args: PackedStringArray) -> VNModules:
	if FAKES_FLAG in args and OS.is_debug_build() and ResourceLoader.exists(FAKE_MODULES):
		return load(FAKE_MODULES).create()
	return VNRuntimeModules.create()


func _show_fatal(code: StringName, detail: String) -> void:
	var player_locale := _player_locale()
	printerr("vn-boot: %s (%s): %s" % [code, detail, VNBootMessages.fatal_text(code, player_locale)])
	var screen := VNFatalScreen.create(code, player_locale)
	screen.acknowledged.connect(func(): get_tree().quit(VNFatalScreen.EXIT_CODE))
	add_child(screen)


## Idioma para a mensagem fatal: o de settings.json, senão o do sistema.
func _player_locale() -> String:
	if modules != null:
		var v: Variant = modules.ui.get_setting(&"locale")
		if v is String:
			return v
	return OS.get_locale()


func _run_tests(args: PackedStringArray) -> int:
	if not OS.is_debug_build() or not ResourceLoader.exists(TEST_RUNNER):
		printerr("--vn-test: o executor de testes só existe no runtime de debug com a pasta tests/.")
		return 2
	var runner: RefCounted = load(TEST_RUNNER).new()
	return runner.run(args)


func _run_measure(args: PackedStringArray) -> int:
	if not OS.is_debug_build() or not ResourceLoader.exists(MEASURE_RUNNER):
		printerr("--vn-measure-vnb: só existe no runtime de debug com a pasta tests/.")
		return 2
	var runner: RefCounted = load(MEASURE_RUNNER).new()
	return runner.run(args)


## [code]--vn-selfcheck[/code] (BS §12): imprime uma linha por passo e, no fim,
## [code]vn-selfcheck: ok[/code] ou [code]vn-selfcheck: falhou (B006): causa[/code]
## com o detalhe técnico na linha seguinte. Código de saída 0 ou 1.
func _run_selfcheck(args: PackedStringArray) -> void:
	if not OS.is_debug_build():
		printerr("vn-selfcheck: só existe no runtime de debug do staging.")
		get_tree().quit(2)
		return
	var check := VNSelfcheck.new(VNBundleLoader.new(_bundle_dir(args), VNBuildConfig.load_default()), self)
	var ok: bool = await check.run()
	for line in check.report:
		print("vn-selfcheck: ", line)
	if ok:
		print("vn-selfcheck: ok")
	else:
		printerr("vn-selfcheck: falhou (%s): %s" % [check.code, check.cause])
		printerr("vn-selfcheck: detalhes: %s" % check.detail)
	get_tree().quit(0 if ok else 1)
