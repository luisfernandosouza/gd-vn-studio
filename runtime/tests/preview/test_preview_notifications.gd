extends SceneTree
## Notificações do Preview (tarefa M4-06; Preview Protocol §4, §4.1–§4.3).
##
##   godot --headless --path runtime --script res://tests/preview/test_preview_notifications.gd -- [--transcript <arquivo.jsonl>]
##
## Os casos [code]flow[/code] de [code]conformance/flow.json[/code] rodam no Narrative Engine real, com o
## [VNPreviewNotifier] ligado a uma sessão do painel. O traço de notificações (nós, mudanças e eventos)
## precisa ser o do traço de referência, que segue a ordem do PP §4.2. Um segundo teste usa o Scheduler
## real para conferir [code]scene.ended[/code] → [code]scheduler.evaluated[/code] → [code]scene.started[/code].
## Com [code]--transcript[/code], acrescenta as mensagens ao arquivo do [code]test_preview_server.gd[/code],
## para o [code]check_protocol.py[/code] conferi-las contra o schema.

const FLOW := "res://../docs/specs/conformance/flow.json"
const ADAPTER := "res://tests/conformance/adapters/flow_adapter.gd"
const CH := "019a7b00-ffff-7000-8000-000000000001"
const SA := "019a7b00-0001-7000-8000-00000000000a"
const SB := "019a7b00-0001-7000-8000-00000000000b"

var _passed := 0
var _failed := 0
var _transcript: FileAccess = null


## Sessão do painel já autenticada; guarda as notificações que saem.
class Rig:
	var session: VNPreviewSession
	var notifier: VNPreviewNotifier
	var notes: Array = []
	var log: Callable

	func _init(modules: VNModules, p_log: Callable) -> void:
		log = p_log
		session = VNPreviewSession.new(VNPreviewSession.Transport.PANEL)
		session.modules = modules
		session.outgoing.connect(func(t: String):
			if log.is_valid():
				log.call("out", t)
			var msg: Variant = JSON.parse_string(t)
			if msg is Dictionary and msg.has("method"):
				notes.append(msg))
		session.open()
		var hello := JSON.stringify({"jsonrpc": "2.0", "id": 1, "method": "session.hello", "params": {"protocol": "1.0"}})
		if log.is_valid():
			log.call("in", hello)
		session.receive(hello)
		notifier = VNPreviewNotifier.new(session, modules)
		notifier.attach()

	func methods() -> PackedStringArray:
		return PackedStringArray(notes.map(func(n): return String(n["method"])))

	func finish() -> void:
		notifier.detach()


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	var i := args.find("--transcript")
	if i >= 0 and i + 1 < args.size():
		_transcript = FileAccess.open(args[i + 1], FileAccess.READ_WRITE)
		if _transcript == null:
			_transcript = FileAccess.open(args[i + 1], FileAccess.WRITE)
		else:
			_transcript.seek_end()
	_run_all.call_deferred()


func _run_all() -> void:
	for t in ["flow_traco_na_ordem_do_pp", "selecao_em_ordem", "capitulo_e_fim_do_jogo", "origem_das_mudancas",
			"destacar_ao_fechar"]:
		var err: String = await call("test_" + t)
		if err.is_empty():
			_passed += 1
			print("ok      ", t)
		else:
			_failed += 1
			print("FALHOU  ", t, ": ", err)
	if _transcript != null:
		_transcript.close()
	print("%d/%d testes das notificações do Preview passaram." % [_passed, _passed + _failed])
	quit(1 if _failed > 0 else 0)


func _log(dir: String, text: String) -> void:
	if _transcript != null:
		_transcript.store_line(JSON.stringify({"transport": "panel", "dir": dir, "text": text}))


# --- Casos flow ---------------------------------------------------------------------------------

func test_flow_traco_na_ordem_do_pp() -> String:
	var doc := VNCaseJson.parse(FileAccess.get_file_as_string(FLOW))
	if not doc.ok:
		return "flow.json: " + doc.error
	var checked := 0
	var seen := {}
	for c: Dictionary in doc.value["cases"]:
		var adapter: VNCaseAdapter = load(ADAPTER).new()
		adapter.modules = VNCaseModules.discover()
		var holder := {}
		adapter.on_modules = func(m: VNModules): holder["rig"] = Rig.new(m, _log)
		var r := adapter.run(c)
		var rig: Rig = holder.get("rig")
		if not r.has("result"):
			if rig != null:
				rig.finish()
			continue
		rig.finish()
		var want := _reference(r["result"].get("trace", []))
		var got := _from_notifications(rig.notes)
		# O JSON do Godot lê todo número como float; só a forma do valor interessa aqui.
		if var_to_str(_norm(want)) != var_to_str(_norm(got)):
			return "%s:\n  esperado %s\n  obtido   %s" % [c["id"], JSON.stringify(want), JSON.stringify(got)]
		var bad := _check_envelope(rig.notes)
		if bad != "":
			return "%s: %s" % [c["id"], bad]
		for n in rig.notes:
			seen[n["method"]] = true
		checked += 1
	if checked < 10:
		return "só %d casos flow rodaram" % checked
	for needed in ["scene.started", "scene.ended", "node.entered", "state.changed", "event.emitted"]:
		if not seen.has(needed):
			return "nenhum caso gerou %s" % needed
	return ""


static func _norm(v: Variant) -> Variant:
	if v is float and is_finite(v) and v == floorf(v):
		return int(v)
	if v is Array:
		return v.map(_norm)
	if v is Dictionary:
		var out := {}
		for k in v:
			out[k] = _norm(v[k])
		return out
	return v


## Do traço de referência: só nó, mudanças e evento (o resto é do Stage).
static func _reference(trace: Array) -> Array:
	var out: Array = []
	for item: Dictionary in trace:
		if item.has("node"):
			out.append(["node", String(item["node"])])
		elif item.has("changes"):
			out.append(["changes", item["changes"]])
		elif item.has("event"):
			out.append(["event", String(item["event"])])
	return out


## Das notificações, de [code]sys.scene_started[/code] a [code]sys.scene_ended[/code].
static func _from_notifications(notes: Array) -> Array:
	var out: Array = []
	var inside := false
	for n: Dictionary in notes:
		var p: Dictionary = n["params"]
		match String(n["method"]):
			"event.emitted":
				var name := String(p["name"])
				if name == "sys.scene_started":
					inside = true
				if inside and name != "sys.activity_started":
					out.append(["event", name])
				if name == "sys.scene_ended":
					return out
			"node.entered":
				if inside:
					out.append(["node", String(p["node"])])
			"state.changed":
				if inside:
					out.append(["changes", p["changes"]])
	return out


## [code]seq[/code] crescente a partir de 1 e [code]phase[/code] em toda notificação (PP §4).
static func _check_envelope(notes: Array) -> String:
	var seq := 1
	for n: Dictionary in notes:
		var p: Dictionary = n["params"]
		if int(p["seq"]) != seq:
			return "seq %s no lugar de %d (%s)" % [p["seq"], seq, n["method"]]
		if not p["phase"] is String or String(p["phase"]).is_empty():
			return "sem phase em %s" % n["method"]
		seq += 1
	return ""


# --- Scheduler real -------------------------------------------------------------------------------

## Monta o Engine real com o Scheduler real: o capítulo entra na cena A, e o ponto de seleção escolhe a B.
func _real_flow(scene_b_then: String = "end_chapter") -> Array:
	var impls := {}
	var found := VNCaseModules.discover()
	for id in [&"engine", &"conditions", &"state", &"variables", &"events", &"audio", &"scheduler"]:
		impls[id] = found.implementations[id]
	impls[&"stage"] = VNFlowStage
	var m := VNCaseModules.with(impls).create(false)
	m.plugins = FakePluginHost.new()
	m.saves = FakeSaveManager.new()
	m.bind_all()
	var bundle := VNCaseModules.empty_bundle()
	bundle["project"]["start_chapter"] = CH
	var vars := {"global.money": {"type": "integer", "value": 0, "default": 0}}
	var err := VNCaseModules.add_variables(bundle, vars, CH, SA)
	if err != "":
		return [null, err]
	VNCaseModules.ensure_chapter(bundle, {"id": CH, "entry_scene": SA})
	VNCaseModules.ensure_scene(bundle, {"id": SA, "chapter": CH, "nodes": [
		{"id": "019a7b00-0002-7000-8000-00000000000a", "type": "effects", "effects": [{"op": "add", "variable": "global.money", "value": 5}]},
		{"id": "019a7b00-0002-7000-8000-00000000000b", "type": "end", "then": "schedule"}]})
	VNCaseModules.ensure_scene(bundle, {"id": SB, "chapter": CH, "nodes": [
		{"id": "019a7b00-0003-7000-8000-00000000000a", "type": "end", "then": scene_b_then}]})
	m.load_bundle(bundle)
	m.engine.set_locale("en")
	return [m, ""]


func test_selecao_em_ordem() -> String:
	var built := _real_flow()
	if built[0] == null:
		return String(built[1])
	var m: VNModules = built[0]
	var rig := Rig.new(m, _log)
	m.engine.new_game()
	var names := rig.methods()
	rig.finish()
	var a := names.find("scene.ended")
	var b := names.find("scheduler.evaluated")
	var c := names.rfind("scene.started")
	if a < 0 or b < 0 or c < 0 or not (a < b and b < c):
		return "ordem do §4.2 quebrada: %s" % ", ".join(names)
	var ev: Dictionary = rig.notes[b]["params"]
	if String(ev["chosen"]) != SB or String(ev["action"]) != "start_scene":
		return "scheduler.evaluated sem a decisão: %s" % JSON.stringify(ev)
	var started: Array = rig.notes.filter(func(n): return n["method"] == "scene.started")
	var first: Dictionary = started[0]["params"]
	var second: Dictionary = started[1]["params"]
	if first["reason"] != "entry" or first["scene"] != SA:
		return "primeira cena deveria ser entry: %s" % first
	if second["scene"] != SB or second["reason"] != ev["reason"] or int(second["selection_count"]) != 2:
		return "segunda cena fora do esperado: %s (avaliação %s)" % [second, ev]
	var ended: Dictionary = rig.notes[a]["params"]
	if ended["scene"] != SA or ended["then"] != "schedule":
		return "scene.ended: %s" % ended
	var env := _check_envelope(rig.notes)
	return env


func test_capitulo_e_fim_do_jogo() -> String:
	var built := _real_flow("end_game")
	if built[0] == null:
		return String(built[1])
	var m: VNModules = built[0]
	var rig := Rig.new(m, _log)
	m.engine.new_game()
	var names := rig.methods()
	rig.finish()
	if names.find("chapter.started") < 0 or names.find("chapter.started") > names.find("scene.started"):
		return "chapter.started deveria vir antes da primeira cena: %s" % ", ".join(names)
	var g := names.find("game.ended")
	if g < 0 or g != names.size() - 2 and g != names.size() - 1:
		return "game.ended deveria fechar o traço: %s" % ", ".join(names)
	var ev: Dictionary = rig.notes[g]["params"]
	if ev["ending"] != null:
		return "ending deveria ser null: %s" % ev
	return ""


func test_origem_das_mudancas() -> String:
	var built := _real_flow()
	if built[0] == null:
		return String(built[1])
	var m: VNModules = built[0]
	var rig := Rig.new(m, _log)
	m.engine.new_game()
	var scene_src: Array = rig.notes.filter(func(n): return n["method"] == "state.changed")
	if scene_src.is_empty() or scene_src[0]["params"]["source"] != "scene":
		return "efeito de nó deveria ter source scene: %s" % JSON.stringify(scene_src)
	var tx := m.state.begin_transaction(VNStateManager.CALLER_PREVIEW)
	tx.ops.append({"op": "set", "variable": "global.money", "value": 77})
	tx.commit()
	var tx2 := m.state.begin_transaction(VNStateManager.plugin_caller(&"vnstudio.fishing"))
	tx2.ops.append({"op": "set", "variable": "global.money", "value": 78})
	var r2 := tx2.commit()
	var sources := rig.notes.filter(func(n): return n["method"] == "state.changed").map(func(n): return n["params"]["source"])
	rig.finish()
	if sources.size() < 2 or sources[1] != "preview":
		return "set_variables deveria ter source preview: %s" % sources
	if r2.ok and (sources.size() < 3 or sources[2] != "plugin:vnstudio.fishing"):
		return "plugin deveria ter source plugin:<ns>: %s" % sources
	return ""


func test_destacar_ao_fechar() -> String:
	var built := _real_flow()
	var m: VNModules = built[0]
	var rig := Rig.new(m, _log)
	var before := rig.notes.size()
	rig.session.mark_closed()
	m.engine.new_game()
	if rig.notes.size() != before:
		return "sessão fechada não deveria mandar nada"
	if m.engine.node_entered.get_connections().size() != 0:
		return "o notificador deveria soltar os sinais ao fechar"
	return ""
