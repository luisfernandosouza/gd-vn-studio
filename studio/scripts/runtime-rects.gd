extends Node
## Mede no runtime de verdade as telas de src/menu-editor/fixtures/runtime-screens.json e grava os retângulos em
## runtime-rects.json, o gabarito do teste runtime-parity.test.ts.
##
## Como refazer (só quando a organização das telas mudar no runtime):
## 1. compile a demo num projeto do Godot (docs/specs/tools/compile_bundle.py --godot) e abra-o uma vez com --import;
## 2. copie este arquivo para a raiz dele com uma cena que só o tenha como script e rode essa cena com
##    `-- <pasta fixtures>` no fim da linha de comando.

func _ready() -> void:
	var dir := String(OS.get_cmdline_user_args()[0])
	var boot: Node = load("res://vn_runtime/boot.tscn").instantiate()
	add_child(boot)
	await get_tree().create_timer(1.5).timeout
	var ui: Object = boot.modules.ui
	ui.set_setting(&"locale", "pt-BR")
	var source: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join("runtime-screens.json")))
	var out := {"rects": {}, "text": {}, "lines": {}, "images": {}}
	for frame in source.frames:
		for id in source.screens:
			var holder := Control.new()
			holder.size = Vector2(frame[0], frame[1])
			add_child(holder)
			var s := VNUIScreen.new()
			s.setup(ui, id, source.screens[id], Vector2(1920, 1080))
			holder.add_child(s)
			await get_tree().process_frame
			s.layout()
			await get_tree().process_frame
			s.layout()
			await get_tree().process_frame
			var rects := {}
			for e in s.order:
				var n: Control = s.elements[e]
				var r := n.get_global_rect()
				if not n.scale.is_equal_approx(Vector2.ONE):
					r = Rect2(s.get_global_transform().affine_inverse() * n.global_position, n.size)
				rects[e] = [snappedf(r.position.x, 0.01), snappedf(r.position.y, 0.01), snappedf(r.size.x, 0.01), snappedf(r.size.y, 0.01)]
				_measure(ui.theme_model(), s.definition(e), out)
			out.rects["%s@%dx%d" % [id, frame[0], frame[1]]] = rects
			holder.queue_free()
			await get_tree().process_frame
	for a in source.images:
		var t: Texture2D = ui.load_texture(a)
		out.images[a] = [t.get_width(), t.get_height()]
	var f := FileAccess.open(dir.path_join("runtime-rects.json"), FileAccess.WRITE)
	f.store_string(JSON.stringify(out, "", true) + "\n")
	f.close()
	get_tree().quit()


## Larguras de todas as palavras e linhas que a organização pode pedir, com a fonte do estilo.
func _measure(theme: VNUITheme, def: Dictionary, out: Dictionary) -> void:
	var texts := []
	for k in ["text", "label", "tooltip"]:
		if def.has(k):
			texts.append(VNUIText.strip_markup(String(def[k])))
	for o in def.get("options", []):
		texts.append(String(o.text))
	if def.get("bind", "") == "display_mode":
		texts.append_array(["Janela", "Tela cheia", "Sem bordas"])
	if def.get("bind", "") == "resolution":
		texts.append_array(["1280 × 720", "1600 × 900", "1920 × 1080", "2560 × 1440"])
	if def.get("bind", "") == "locale":
		texts.append_array(["Português (Brasil)", "English", "日本語"])
	for style_name in [theme.style_name_of(def), "label"]:
		var st := theme.style(style_name)
		var font := theme.font_for(st)
		var full := theme.font_size_of(st)
		var id := String(st.get("font", theme.data.get("fonts", {}).get("title" if style_name == "title_label" else "ui", "")))
		for size in range(int(full * 0.5), full + 1):
			out.lines["%s|%d" % [id, size]] = font.get_ascent(size) + font.get_descent(size)
		for t in texts:
			for line in String(t).split("\n"):
				for size in ([full] if line.length() < 30 and not def.has("size") else range(int(full * 0.5), full + 1)):
					_width(out, id, font, size, line)
				# texto com quebra de linha: todo trecho de palavras seguidas
				if def.get("type") == "label" and def.has("size"):
					_width(out, id, font, full, " ")
					var words := line.split(" ")
					for i in words.size():
						for j in range(i + 1, words.size() + 1):
							_width(out, id, font, full, " ".join(words.slice(i, j)))


func _width(out: Dictionary, id: String, font: Font, size: int, line: String) -> void:
	out.text["%s|%d|%s" % [id, size, line]] = font.get_string_size(line, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x
