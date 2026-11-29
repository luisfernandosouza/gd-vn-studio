extends SceneTree
## Testes do `--vn-selfcheck` (tarefa M5-08; BS §12, §13 B006 e B018).
##
##   python3 runtime/tests/fixtures/generate.py
##   godot --headless --path runtime --script res://tests/selfcheck/test_selfcheck.gd
##
## Roda o [VNSelfcheck] sobre os bundles das fixtures (M0-08), com os módulos reais do runtime, e sobre
## cópias adulteradas deles em user://vn_selfcheck_tests/. O plugin de teste é gravado em user:// (o
## do M0-08 usa o Runtime SDK, que não está no projeto do runtime). Sai com 1 se algo falhar.

const FIXTURES := "res://tests/fixtures/bundles/"
const WORK := "user://vn_selfcheck_tests/"

const PLUGIN_SRC := """extends RefCounted
func _vn_init(_ctx): pass
"""
const BROKEN_SRC := """extends RefCounted
func _vn_init(_ctx):
	var x = = 1
"""

var _passed := 0
var _failed := 0
var _plugin_n := 0
var _plugins_root := ""


func _initialize() -> void:
	DirAccess.make_dir_recursive_absolute(WORK)
	for t in [
		"caminho_do_pacote", "dialogo_passa_nos_4_passos", "escolha_pega_a_primeira_habilitada",
		"atividade_completa_com_default_outcome", "b018_caminho_fora_do_res", "asset_ausente_b006",
		"hash_adulterado_b006", "idioma_ausente_b006", "plugin_com_erro_de_sintaxe_b006",
		"cena_de_plugin_quebrada_b006", "plugin_ausente_do_disco_b006", "limite_de_tempo_b006",
		"escolha_sem_opcao_habilitada_b006", "nada_gravado_em_user",
	]:
		await _run(t)
	_rm_tree(WORK)
	print("%d/%d testes do selfcheck passaram." % [_passed, _passed + _failed])
	quit(1 if _failed > 0 else 0)


func _run(test: String) -> void:
	var err: Variant = await call("test_" + test)
	var msg: String = err if err is String else "o teste parou num erro de script"
	if msg.is_empty():
		_passed += 1
		print("ok      ", test)
	else:
		_failed += 1
		print("FALHOU  ", test, ": ", msg)


# --- Apoio ----------------------------------------------------------------------------------------

## Roda o selfcheck sobre [param dir] e devolve o objeto, já terminado.
func _check(dir: String, plugins_root := "", limit := VNSelfcheck.TIME_LIMIT_SECONDS) -> VNSelfcheck:
	var parent := Node.new()
	root.add_child(parent)
	var c := VNSelfcheck.new(VNBundleLoader.new(dir, VNBuildConfig.development()), parent)
	c.plugins_root = plugins_root
	c.time_limit = limit
	await c.run()
	parent.queue_free()
	return c


## Copia um bundle das fixtures (só os JSON) para WORK/<nome>/ e devolve a pasta. Os assets continuam em FIXTURES.
func _copy_fixture(fixture: String, name: String) -> String:
	var src := FIXTURES + fixture + "/"
	var dst := WORK + name + "/"
	_rm_tree(dst)
	DirAccess.make_dir_recursive_absolute(dst + "locales")
	for f in ["bundle.json", "plugins.json", "licenses.json"]:
		_write(dst + f, FileAccess.get_file_as_bytes(src + f))
	for f in DirAccess.get_files_at(src + "locales"):
		_write(dst + "locales/" + f, FileAccess.get_file_as_bytes(src + "locales/" + f))
	DirAccess.make_dir_recursive_absolute(dst + "assets")
	return dst


## Os assets das fixtures ficam em <fixture>/assets/; a cópia aponta para eles pelo prefixo do --vn-bundle.
func _with_assets(fixture: String, name: String) -> String:
	var dir := _copy_fixture(fixture, name)
	_copy_tree(FIXTURES + fixture + "/assets/", dir + "assets/")
	return dir


func _copy_tree(src: String, dst: String) -> void:
	DirAccess.make_dir_recursive_absolute(dst)
	for sub in DirAccess.get_directories_at(src):
		_copy_tree(src + sub + "/", dst + sub + "/")
	for f in DirAccess.get_files_at(src):
		_write(dst + f, FileAccess.get_file_as_bytes(src + f))


func _rm_tree(dir: String) -> void:
	if not DirAccess.dir_exists_absolute(dir):
		return
	for sub in DirAccess.get_directories_at(dir):
		_rm_tree(dir + sub + "/")
	for f in DirAccess.get_files_at(dir):
		DirAccess.remove_absolute(dir + f)
	DirAccess.remove_absolute(dir)


func _write(path: String, data: PackedByteArray) -> void:
	var f := FileAccess.open(path, FileAccess.WRITE)
	f.store_buffer(data)
	f.close()


func _text(path: String) -> String:
	return FileAccess.get_file_as_string(path)


## Regrava bundle.json com uma mudança e o content_hash recalculado.
func _rewrite_bundle(dir: String, change: Callable) -> void:
	var b: Dictionary = JSON.parse_string(_text(dir + "bundle.json"))
	change.call(b)
	b["content_hash"] = VNCanonicalJSON.content_hash(b)
	_write(dir + "bundle.json", VNCanonicalJSON.stringify(b).to_utf8_buffer())


## Grava um plugin em WORK e devolve a entrada de plugins.json (id da fixture de atividade).
## Cada chamada usa uma raiz nova ([member _plugins_root]): o Godot guarda os scripts compilados por caminho.
func _plugin(source: String, scenes_script := "") -> Dictionary:
	_plugin_n += 1
	_plugins_root = "%spl%d/vn_plugins/" % [WORK, _plugin_n]
	var dir := _plugins_root + "probe/"
	DirAccess.make_dir_recursive_absolute(dir + "runtime/src")
	var m := {
		"manifest_version": 1, "id": "fixture_activity.probe", "namespace": "probe", "name": "probe", "version": "1.0.0",
		"default_locale": "en", "license": "MIT", "sdk": {"runtime": "^1.0.0"},
		"compatibility": {"runtime": "^1.0.0", "godot": ">=4.7.0 <5.0.0"},
		"targets": ["runtime"], "entrypoints": {"runtime": "runtime/src/main.gd"},
		"activities": [{"id": "probe_game", "outcomes": ["won", "lost"], "skippable": true, "default_outcome": "lost"}],
	}
	_write(dir + "plugin.json", JSON.stringify(m).to_utf8_buffer())
	_write(dir + "runtime/src/main.gd", source.to_utf8_buffer())
	if not scenes_script.is_empty():
		DirAccess.make_dir_recursive_absolute(dir + "runtime/scenes")
		_write(dir + "runtime/scenes/extra.gd", scenes_script.to_utf8_buffer())
	return {
		"id": "fixture_activity.probe", "namespace": "probe", "version": "1.0.0", "path": dir, "trust": "local",
		"capabilities": [], "variables": {"read": [], "write": []}, "scenes": [], "config": {},
	}


func _activity_dir(entry: Dictionary) -> String:
	var dir := _with_assets("activity", "activity")
	_write(dir + "plugins.json", JSON.stringify({"plugins": {"fixture_activity.probe": entry}}).to_utf8_buffer())
	return dir


# --- Casos ----------------------------------------------------------------------------------------

func test_caminho_do_pacote() -> String:
	for ok_path in ["res://vn_content/assets/a.png", "res://vn_runtime/presets/classic/x.ogg", "res://a"]:
		if not VNSelfcheck.is_package_path(ok_path):
			return "%s deveria valer" % ok_path
	for bad in ["", "res://", "assets/a.png", "./a.png", "/etc/passwd", "user://a.png", "http://x/a.png",
			"file:///c:/a.png", "C:\\a.png", "res://../a.png", "res://vn_content/../../a.png", "res://./a.png", "RES://a.png"]:
		if VNSelfcheck.is_package_path(bad):
			return "'%s' não deveria valer" % bad
	return ""


func test_dialogo_passa_nos_4_passos() -> String:
	var c := await _check(_with_assets("dialogue", "dialogue"))
	if c.code != &"" or c.steps_done != PackedInt32Array([1, 2, 3, 4]):
		return "esperava ok nos 4 passos: %s %s (%s)" % [c.code, c.cause, c.detail]
	if c.report.size() != 4:
		return "uma linha por passo: %s" % [c.report]
	return ""


func test_escolha_pega_a_primeira_habilitada() -> String:
	var c := await _check(_with_assets("choice", "choice"))
	if c.code != &"":
		return "%s %s (%s)" % [c.code, c.cause, c.detail]
	# O registro é desfeito no fim; o relatório do passo 4 traz as contagens.
	if not c.report[3].contains("1 escolha(s)"):
		return "o passo 4 deveria ter respondido uma escolha: %s" % c.report[3]
	return ""


func test_atividade_completa_com_default_outcome() -> String:
	var entry := _plugin(PLUGIN_SRC)
	var c := await _check(_activity_dir(entry), _plugins_root)
	if c.code != &"":
		return "%s %s (%s)" % [c.code, c.cause, c.detail]
	if not c.report[2].begins_with("passo 3/4: 1 plugins carregados"):
		return "o plugin deveria ter carregado: %s" % c.report[2]
	if not c.report[3].contains("1 atividade(s)"):
		return "a atividade deveria ter completado na hora: %s" % c.report[3]
	return ""


func test_b018_caminho_fora_do_res() -> String:
	for bad in ["assets/backgrounds/day.png", "http://example.com/day.png", "user://day.png", "res://vn_content/../day.png"]:
		var dir := _with_assets("dialogue", "b018")
		_rewrite_bundle(dir, func(b): b.assets["bg/day"].path = bad)
		var c := await _check(dir)
		if c.code != &"B018" or not c.detail.contains("bg/day") or not c.cause.contains("bg/day"):
			return "'%s': esperava B018 citando bg/day, veio %s (%s / %s)" % [bad, c.code, c.cause, c.detail]
		if c.steps_done != PackedInt32Array([1]):
			return "'%s': B018 é do passo 2: %s" % [bad, c.steps_done]
	return ""


func test_asset_ausente_b006() -> String:
	var dir := _with_assets("dialogue", "ausente")
	DirAccess.remove_absolute(dir + "assets/backgrounds/day.png")
	var c := await _check(dir)
	if c.code != &"B006" or not c.cause.contains("bg/day"):
		return "esperava B006 citando bg/day: %s %s (%s)" % [c.code, c.cause, c.detail]
	return ""


func test_hash_adulterado_b006() -> String:
	var dir := _with_assets("dialogue", "hash")
	var b: Dictionary = JSON.parse_string(_text(dir + "bundle.json"))
	b.assets["bg/day"].path = "res://vn_content/assets/backgrounds/other.png"
	_write(dir + "bundle.json", VNCanonicalJSON.stringify(b).to_utf8_buffer())   # content_hash antigo
	var c := await _check(dir)
	if c.code != &"B006" or not c.detail.begins_with("G002") or not c.steps_done.is_empty():
		return "esperava B006 por G002 no passo 1: %s %s (%s)" % [c.code, c.cause, c.detail]
	return ""


func test_idioma_ausente_b006() -> String:
	var dir := _with_assets("dialogue", "idioma")
	DirAccess.remove_absolute(dir + "locales/pt-BR.json")
	var c := await _check(dir)
	if c.code != &"B006" or not c.cause.contains("pt-BR"):
		return "esperava B006 citando pt-BR: %s %s (%s)" % [c.code, c.cause, c.detail]
	return ""


func test_plugin_com_erro_de_sintaxe_b006() -> String:
	var entry := _plugin(BROKEN_SRC)
	var c := await _check(_activity_dir(entry), _plugins_root)
	if c.code != &"B006" or not c.cause.contains("fixture_activity.probe") or c.steps_done != PackedInt32Array([1, 2]):
		return "esperava B006 no passo 3: %s %s (%s) %s" % [c.code, c.cause, c.detail, c.steps_done]
	return ""


func test_cena_de_plugin_quebrada_b006() -> String:
	var entry := _plugin(PLUGIN_SRC, "extends Node\nfunc f():\n\tvar x = = 1\n")
	var c := await _check(_activity_dir(entry), _plugins_root)
	if c.code != &"B006" or not c.detail.contains("extra.gd") or c.steps_done != PackedInt32Array([1, 2]):
		return "esperava B006 citando extra.gd: %s %s (%s)" % [c.code, c.cause, c.detail]
	return ""


func test_plugin_ausente_do_disco_b006() -> String:
	var entry := _plugin(PLUGIN_SRC)
	var dir := _activity_dir(entry)
	_rm_tree(_plugins_root)
	var c := await _check(dir, _plugins_root)
	if c.code != &"B006" or not c.cause.contains("fixture_activity.probe"):
		return "esperava B006 citando o plugin: %s %s (%s)" % [c.code, c.cause, c.detail]
	return ""


func test_limite_de_tempo_b006() -> String:
	var dir := _with_assets("dialogue", "tempo")
	_rewrite_bundle(dir, func(b):
		for s in b.scenes.values():
			for n in s.nodes:
				if n.type == "wait":
					n["seconds"] = 30.0
					n["skippable"] = false)
	var started := Time.get_ticks_msec()
	var c := await _check(dir, "", 0.3)
	if c.code != &"B006" or not c.cause.contains("0.3 s") or c.steps_done != PackedInt32Array([1, 2, 3]):
		return "esperava B006 por tempo no passo 4: %s %s (%s)" % [c.code, c.cause, c.detail]
	if Time.get_ticks_msec() - started > 10000:
		return "deveria parar no limite, não esperar o wait"
	return ""


func test_escolha_sem_opcao_habilitada_b006() -> String:
	var dir := _with_assets("choice", "sem_opcao")
	_rewrite_bundle(dir, func(b):
		for s in b.scenes.values():
			for n in s.nodes:
				if n.type == "choice":
					for o in n.options:
						o["enabled_if"] = [{"variable": "global.money", "operator": "greater_than", "value": 1000000}])
	var c := await _check(dir)
	if c.code != &"B006" or not c.cause.contains("nenhuma opção habilitada"):
		return "esperava B006 por escolha sem opção: %s %s (%s)" % [c.code, c.cause, c.detail]
	return ""


## A verificação só mexe na memória: nada de saves, perfil ou configurações no disco do jogador.
func test_nada_gravado_em_user() -> String:
	var before := _count_files("user://")
	var c := await _check(_with_assets("dialogue", "disco"))
	if c.code != &"":
		return "%s %s" % [c.code, c.cause]
	var after := _count_files("user://")
	# A pasta de trabalho dos testes cresceu com a cópia do bundle; o resto não pode ter mudado.
	var extra := after - before
	var copied := _count_files(WORK + "disco/")
	if extra != copied:
		return "apareceram %d arquivos em user:// além dos %d da cópia" % [extra - copied, copied]
	return ""


func _count_files(dir: String) -> int:
	var n := 0
	for sub in DirAccess.get_directories_at(dir):
		n += _count_files(dir + sub + "/")
	return n + DirAccess.get_files_at(dir).size()
