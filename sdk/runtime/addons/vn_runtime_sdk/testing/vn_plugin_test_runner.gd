class_name VNPluginTestRunner
extends SceneTree
## Executor dos testes de runtime de plugins (Plugin SDK §12.1). É o que
## [code]vnplugin test[/code] chama:
##
## [codeblock]
## godot --headless --fixed-fps 60 --path <projeto> \
##     --script res://addons/vn_runtime_sdk/testing/vn_plugin_test_runner.gd -- [pastas] [--filter=texto]
## [/codeblock]
##
## Sem pastas, roda [code]res://vn_plugins/*/tests/runtime/[/code]. Cada
## [code]test_*.gd[/code] estende [VNPluginTest]; cada método [code]test_*[/code] é um
## caso. [code]--filter=texto[/code] roda só os casos cujo nome (arquivo::método)
## contém o texto. Sai com 0 se tudo passou, 1 se algo falhou ou nada rodou.
##
## [b]--fixed-fps 60[/b] é o relógio virtual (ver [VNTestHarness]): sem ele, o
## executor se reinicia com a opção; se não conseguir, roda em tempo real e avisa.

const FIXED_FPS_ARG := "--fixed-fps"
const CHILD_ARG := "--vn-fixed-fps-child"


func _init() -> void:
	await process_frame   # a árvore precisa estar de pé para os harnesses
	await process_frame
	var is_child := OS.get_cmdline_user_args().has(CHILD_ARG)
	if not is_child and not _has_fixed_fps():
		var code := _relaunch_with_fixed_fps()
		if code >= 0:
			quit(code)
			return
		printerr("aviso: não foi possível reiniciar com --fixed-fps 60; os testes rodam em tempo real")
	quit(await _run_all())


func _run_all() -> int:
	var dirs: Array[String] = []
	var filter := ""
	for arg in OS.get_cmdline_user_args():
		if arg == CHILD_ARG:
			continue
		if arg.begins_with("--filter="):
			filter = arg.trim_prefix("--filter=")
		else:
			dirs.append(arg)
	if dirs.is_empty():
		for ns in DirAccess.get_directories_at("res://vn_plugins"):
			var d := "res://vn_plugins/%s/tests/runtime" % ns
			if DirAccess.dir_exists_absolute(d):
				dirs.append(d)
	var total := 0
	var failed := 0
	for dir in dirs:
		var files := DirAccess.get_files_at(dir)
		files.sort()
		for f in files:
			if not (f.begins_with("test_") and f.ends_with(".gd")):
				continue
			var script: GDScript = load("%s/%s" % [dir, f])
			if script == null or not script.can_instantiate():
				printerr("FALHOU  %s: não carregou" % f)
				failed += 1
				total += 1
				continue
			var names: Array[String] = []
			for m in script.get_script_method_list():
				if String(m.name).begins_with("test_"):
					names.append(m.name)
			names.sort()   # a ordem de declaração não é garantida; a ordem alfabética é estável
			for method in names:
				var label := "%s::%s" % [f, method]
				if not filter.is_empty() and label.find(filter) < 0:
					continue
				total += 1
				var t: VNPluginTest = script.new()
				t.before_each()
				await t.call(method)
				t.after_each()
				var failures := t.failures
				t = null
				await process_frame   # os plugins dos harnesses soltos se encerram
				if failures.is_empty():
					print("ok      %s" % label)
				else:
					failed += 1
					for msg in failures:
						printerr("FALHOU  %s: %s" % [label, msg])
	print("%d/%d testes passaram" % [total - failed, total])
	return 1 if failed > 0 or total == 0 else 0


## O Godot consome as opções do motor, então [code]OS.get_cmdline_args()[/code] não
## mostra [code]--fixed-fps[/code]: o jeito de saber é medir o quadro. Com a opção,
## todo quadro tem exatamente 1/60 s.
func _has_fixed_fps() -> bool:
	var dt := root.get_process_delta_time()
	return absf(dt - 1.0 / 60.0) < 1e-6


## Roda o mesmo comando com [code]--fixed-fps 60[/code] e devolve o código de saída,
## ou [code]-1[/code] se não conseguiu.
func _relaunch_with_fixed_fps() -> int:
	var args := PackedStringArray()
	if DisplayServer.get_name() == "headless":
		args.append("--headless")
	args.append_array([FIXED_FPS_ARG, "60", "--path", ProjectSettings.globalize_path("res://")])
	args.append_array(OS.get_cmdline_args())
	args.append("--")
	args.append_array(OS.get_cmdline_user_args())
	args.append(CHILD_ARG)
	var output: Array = []
	var code := OS.execute(OS.get_executable_path(), args, output, true)
	if code == -1:
		return -1
	for chunk in output:
		printraw(String(chunk))
	return code
