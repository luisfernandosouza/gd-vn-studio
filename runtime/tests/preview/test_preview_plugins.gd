extends SceneTree
## Plugins no Preview (PP §1.3, §3; SDK §10.6): o pacote é gerado pelo mesmo [code]pack_plugin.gd[/code] do
## Studio, montado pelo [code]preview.load[/code] e trocado pelo [code]preview.reload_plugins[/code], com o Plugin Host
## e o Runtime SDK reais. Nenhuma pasta do plugin é posta em [code]res://[/code] à mão.
##
##   mkdir -p runtime/addons && cp -r sdk/runtime/addons/vn_runtime_sdk runtime/addons/
##   rm runtime/addons/vn_runtime_sdk/vn_result.gd*
##   python3 runtime/tests/fixtures/generate.py && godot --headless --path runtime --import
##   godot --headless --path runtime --script res://tests/preview/test_preview_plugins.gd
##
## Sai com 1 se algo falhar.

const BUNDLE := "res://tests/fixtures/bundles/activity/"
const WORK := "user://preview_plugins_test/"

const MAIN_SRC := """extends VNRuntimePlugin
func tag() -> String:
	return ProbeHelper.tag()
"""
const HELPER_SRC := """class_name ProbeHelper
extends RefCounted
static func tag() -> String:
	return "%s"
"""


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var err: String = await _test()
	if err.is_empty():
		print("ok      pacote_montado_e_recarregado")
		print("1/1 testes de plugins no Preview passaram.")
		quit(0)
	else:
		print("FALHOU  pacote_montado_e_recarregado: ", err)
		print("0/1 testes de plugins no Preview passaram.")
		quit(1)


func _write(path: String, text: String) -> void:
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	var f := FileAccess.open(path, FileAccess.WRITE)
	f.store_string(text)
	f.close()


## Como o Studio: copia o plugin para uma pasta própria e o empacota no Godot em modo headless.
func _pack(tag: String, main: String = MAIN_SRC) -> String:
	var copy := ProjectSettings.globalize_path(WORK + tag + "/")
	var plugin := copy + "vn_plugins/probe/"
	var manifest := {
		"manifest_version": 1, "id": "fixture_activity.probe", "namespace": "probe", "name": "probe",
		"version": "1.0.0", "default_locale": "en", "license": "MIT", "sdk": {"runtime": "^1.0.0"},
		"compatibility": {"runtime": "^1.0.0"}, "targets": ["runtime"],
		"entrypoints": {"runtime": "runtime/main.gd"},
	}
	_write(plugin + "plugin.json", JSON.stringify(manifest))
	_write(plugin + "runtime/main.gd", main)
	_write(plugin + "runtime/helper.gd", HELPER_SRC % tag)
	_write(copy + "project.godot", "config_version=5\n")
	var out := ProjectSettings.globalize_path(WORK + "probe-%s.pck" % tag)
	var script := ProjectSettings.globalize_path("res://").path_join("../studio/preview/pack_plugin.gd").simplify_path()
	var log := []
	var code := OS.execute(OS.get_executable_path(), ["--headless", "--path", copy, "--script", script, "--", "--ns", "probe", "--out", out], log, true)
	return out if code == 0 and FileAccess.file_exists(out) else ""


func _test() -> String:
	var first := _pack("v1")
	var second := _pack("v2")
	if first.is_empty() or second.is_empty():
		return "o pack_plugin.gd não gerou os pacotes"
	var modules := VNFakeModules.create()
	var host := VNPluginHostImpl.new()
	modules.plugins = host
	modules.bind_all()
	var out: Array = []
	var session := VNPreviewSession.new(VNPreviewSession.Transport.PANEL)
	session.outgoing.connect(func(t): out.append(JSON.parse_string(t)))
	var methods := VNPreviewMethods.install(session, modules)    # quem segura os métodos é quem instala
	session.open()
	var next_id := [1]
	var call_method := func(method: String, params: Dictionary) -> Dictionary:
		var id: int = next_id[0]
		next_id[0] += 1
		await session.receive(JSON.stringify({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
		for m in out:
			if m is Dictionary and m.get("id") == id:
				return m
		return {}
	await call_method.call("session.hello", {"protocol": "1.0"})
	var loaded: Dictionary = await call_method.call("preview.load",
		{"bundle_path": BUNDLE, "assets_base": "/projeto/assets/", "plugin_packs": {"probe": first}})
	if not loaded.has("result") or not (loaded.result.plugins as Array).has("probe"):
		return "preview.load: %s %s" % [loaded, host.load_failures()]
	var tag: String = host.plugin_instance(&"probe").call("tag")
	if tag != "v1":
		return "esperava v1, veio %s" % tag
	var names := ProjectSettings.get_global_class_list().map(func(c): return String(c["class"]))
	if not (names.has("VNActivityHandle") and names.has("VNPluginContext") and names.has("ProbeHelper")):
		return "montar o pacote perdeu classes globais: %s" % str(names.size())
	var broken := _pack("quebrado", "extends Node\nfunc (((\n")
	var failed: Dictionary = await call_method.call("preview.reload_plugins", {"ids": ["probe"], "plugin_packs": {"probe": broken}})
	if not failed.has("error"):
		return "script quebrado contou como sucesso: %s" % failed
	var reloaded: Dictionary = await call_method.call("preview.reload_plugins", {"ids": ["probe"], "plugin_packs": {"probe": second}})
	if not reloaded.has("result"):
		return "preview.reload_plugins: %s" % reloaded
	tag = host.plugin_instance(&"probe").call("tag")
	return "" if tag == "v2" else "depois da recarga continuou %s" % tag
