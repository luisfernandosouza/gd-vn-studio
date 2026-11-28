extends SceneTree
## Testes unitários do Scene Scheduler real (M1-10; RT §4, §3.2–§3.3), além dos vetores de selection.json:
##   godot --headless --path runtime --script res://tests/scheduler/test_scene_scheduler.gd
## Sai com 1 se algo falhar.

const CH := "c1"
const CH2 := "c2"

var _fails := 0
var _checks := 0


func _init() -> void:
	_test_history_and_requests()
	_test_groups_and_chapters()
	_test_next_chapter()
	_test_explain_is_pure()
	_test_events_and_roundtrip()
	print("%d/%d verificações do Scheduler passaram" % [_checks - _fails, _checks])
	quit(1 if _fails > 0 else 0)


func _eq(got: Variant, want: Variant, what: String) -> void:
	_checks += 1
	if typeof(got) != typeof(want) or got != want:
		_fails += 1
		print("FALHOU %s: esperava %s, veio %s" % [what, want, got])


func _make(scenes: Array, chapters: Dictionary = {}, groups: Array = []) -> VNModules:
	var bundle := VNCaseModules.empty_bundle()
	bundle["project"]["exclusive_groups"] = groups
	VNCaseModules.ensure_chapter(bundle, chapters.get(CH, {"id": CH}))
	for cid in chapters:
		VNCaseModules.ensure_chapter(bundle, chapters[cid])
	for s in scenes:
		VNCaseModules.ensure_scene(bundle, s)
	var m := VNFakeModules.create()
	m.scheduler = VNSceneSchedulerImpl.new()
	m.conditions = VNConditionEvaluatorImpl.new()
	m.bind_all()
	m.load_bundle(bundle)
	var e := m.engine as FakeNarrativeEngine
	e.chapter = CH
	return m


func _scene(id: String, sched: Dictionary = {}, chapter: Variant = CH) -> Dictionary:
	return {"id": id, "title": id, "chapter": chapter, "scheduling": sched}


func _test_history_and_requests() -> void:
	var m := _make([_scene("a"), _scene("b", {"mode": "manual"})])
	var s := m.scheduler
	_eq(s.request("zzz", &"p").ok, false, "pedido de cena inexistente falha")
	_eq(s.request("b", &"p").ok, true, "pedido de cena existente")
	_eq(s.get_history()["pending_request"], "b", "pedido guardado como id")
	var ev := s.select()
	_eq(ev["chosen"], "b", "pedido de plugin atendido")
	_eq(ev["reason"], "plugin_request", "motivo do pedido de plugin")
	_eq(s.get_history()["pending_request"], null, "pedido consumido")
	_eq(s.selection_count(), 1, "selection_count depois do pedido")
	# o último pedido vence
	s.request("a", &"p")
	s.request("b", &"q")
	_eq(s.get_history()["pending_request"], "b", "último pedido vence")
	# jogar a cena só conta ao completar
	_eq(s.get_history()["scenes"]["b"]["plays"], 0, "start não conta play")
	s.complete_scene("b")
	_eq(s.get_history()["scenes"]["b"]["plays"], 1, "complete conta play")
	_eq(s.get_history()["scenes"]["b"]["starts"], 1, "starts")
	s.select()  # consome o pedido pendente (b, manual)
	# a cena a (única scheduled) ainda é elegível; depois de jogar, o capítulo se esgota
	s.start_direct("a")
	s.complete_scene("a")
	var out := s.select()
	_eq(out["action"], "exit_chapter", "esgotado avança")
	_eq(out["reason"], "exhausted", "motivo exhausted")


func _test_groups_and_chapters() -> void:
	var groups := [{"id": "g_game", "max_plays": 1}]
	var chapters := {CH: {"id": CH, "exclusive_groups": [{"id": "g_ch", "max_plays": 2}]}}
	var m := _make([
		_scene("a", {"exclusive_groups": ["g_ch"]}),
		_scene("b", {"exclusive_groups": ["g_ch"]}),
		_scene("c", {"exclusive_groups": ["g_ch"]}),
		_scene("x", {"exclusive_groups": ["g_game"]}),
	], chapters, groups)
	var s := m.scheduler
	s.complete_scene("a")
	s.complete_scene("b")
	_eq(s.get_history()["groups"]["g_ch"], ["a", "b"], "grupo registra as cenas")
	s.complete_scene("a")
	_eq(s.get_history()["groups"]["g_ch"], ["a", "b"], "grupo não repete a cena")
	var ev := s.explain()
	var blocked := {}
	for c in ev["candidates"]:
		blocked[c["scene"]] = c.get("blocked_by", "")
	_eq(blocked["c"], "exclusive_group", "grupo com max_plays 2 cheio bloqueia c")
	s.complete_scene("x")
	_eq(s.enter_chapter(CH), 1, "primeira entrada")
	_eq(s.get_history()["groups"].has("g_ch"), false, "grupo do capítulo zera na entrada")
	_eq(s.get_history()["groups"]["g_game"], ["x"], "grupo do projeto sobrevive")
	_eq(s.enter_chapter(CH), 2, "segunda entrada")
	s.complete_chapter(CH)
	_eq(s.get_history()["chapters"][CH]["completed"], true, "capítulo concluído")
	s.reset_history()
	_eq(s.get_history()["groups"].is_empty(), true, "reset zera os grupos")


func _test_next_chapter() -> void:
	var chapters := {
		CH: {"id": CH, "next": [
			{"chapter": "c3", "priority": 10},
			{"chapter": CH2, "priority": 200, "conditions": [{"variable": "global.go", "operator": "equals", "value": true}]},
			{"chapter": "c4"},
		]},
		CH2: {"id": CH2},
		"c3": {"id": "c3"},
		"c4": {"id": "c4"},
	}
	var m := _make([], chapters)
	_eq(m.scheduler.next_chapter(CH), "c4", "sem a condição: maior prioridade restante (padrão 100)")
	_eq(m.scheduler.next_chapter(CH2), "", "capítulo sem next é fim de jogo")


func _test_explain_is_pure() -> void:
	var m := _make([_scene("a", {"priority": 10}), _scene("b", {"priority": 20})])
	var s := m.scheduler
	s.request("a", &"p")
	var before := s.get_history()
	var ev := s.explain()
	_eq(s.get_history() == before, true, "explain não altera o histórico")
	_eq(ev["chosen"], "a", "explain mostra o pedido")
	var only := s.explain("b")
	_eq(only["candidates"].size(), 0, "explain de cena fora da avaliação (decisão antes da etapa 4)")
	s.reset_history()
	var det: Array = s.explain("a")["candidates"]
	_eq(det.size(), 1, "explain(scene) filtra")
	_eq(det[0]["blocked_by"], "lower_priority", "explain(scene) mostra o bloqueio")


func _test_events_and_roundtrip() -> void:
	var m := _make([_scene("a")])
	var s := m.scheduler
	s.record_event("story.x")
	s.record_event("story.x")
	s.record_event("sys.chapter_started")
	_eq(Array(s.events_since_selection()), ["story.x"], "eventos sem repetir nem sys.*")
	s.select()
	_eq(s.events_since_selection().size(), 0, "seleção zera os eventos")
	var h := s.get_history()
	var s2 := VNSceneSchedulerImpl.new()
	s2.restore_history(h)
	_eq(s2.get_history() == h, true, "get/restore preservam o histórico")
	h["scenes"]["a"]["plays"] = 99
	_eq(s.get_history()["scenes"]["a"]["plays"], 0, "get_history devolve cópia")
