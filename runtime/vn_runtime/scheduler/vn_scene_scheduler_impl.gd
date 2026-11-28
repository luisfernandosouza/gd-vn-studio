class_name VNSceneSchedulerImpl
extends VNSceneScheduler
## Scene Scheduler real (tarefa M1-10; RT §4.1–§4.4, §3.2–§3.3; DM §7, §8.1).
##
## Dono do histórico do save ([code]state.history[/code]) e do algoritmo de seleção do RT §4.3:
## pedido do conteúdo → fim de capítulo → pedido de plugin → candidatas elegíveis → maior
## prioridade → desempate (determinístico ou sorteio ponderado) → [code]on_exhausted[/code].
## Lê o capítulo ativo do Narrative Engine, as condições do Condition Evaluator e o RNG de
## [code]modules().rng[/code] (só no desempate [code]weighted_random[/code]).
##
## [b]Escolhas onde a spec é omissa[/b] (também listadas no PR do M1-10):
## [br]- [method request] de cena que não existe no bundle devolve [code]INVALID_STATE[/code] (o RT §6.2
##   não tem código próprio) e não guarda o pedido.
## [br]- Condição com erro de conteúdo (variável inexistente etc.) vale [code]false[/code]: a cena fica
##   bloqueada por [code]conditions[/code] e o Condition Evaluator já registra o aviso (DM §5.3).
## [br]- [code]fallback_scene[/code] que não existe no bundle: erro de conteúdo registrado e trata como
##   [code]advance[/code].
## [br]- [code]candidates[/code] sai ordenada pelo id da cena (a ordem de avaliação não é observável).
## [br]- [method explain] não consome o [code]pending_request[/code] nem sorteia: num empate de
##   [code]weighted_random[/code] devolve todas as empatadas com [code]blocked_by: tie_break[/code] e
##   [code]chosen: null[/code].
## [br]- Os grupos de exclusividade do capítulo são zerados em [method enter_chapter]; os do projeto
##   (tempo de vida de jogo) só em [method reset_history].

var _history: Dictionary = {}
var _scenes: Dictionary = {}
var _chapters: Dictionary = {}
var _project: Dictionary = {}


func _init() -> void:
	reset_history()


func load_bundle(bundle: Dictionary) -> void:
	_scenes = bundle.get("scenes", {})
	_chapters = bundle.get("chapters", {})
	_project = bundle.get("project", {})


# --- Seleção ----------------------------------------------------------------

func select(content_request: String = "") -> Dictionary:
	var ev := _decide(content_request, false)
	evaluated.emit(ev)
	return ev


func explain(scene: String = "") -> Dictionary:
	var ev := _decide("", true)
	if scene != "":
		var only := []
		for c in ev["candidates"]:
			if c["scene"] == scene:
				only.append(c)
		ev["candidates"] = only
	return ev


func start_direct(scene_id: String) -> void:
	_start(scene_id)
	_history["fallback_streak"] = 0


func request(scene_id: String, plugin: StringName) -> VNResult:
	if not _scenes.has(scene_id):
		return VNResult.failure(VNErrors.INVALID_STATE, "pedido de cena inexistente: %s (plugin %s)" % [scene_id, plugin])
	_history["pending_request"] = scene_id
	return VNResult.success()


func complete_scene(scene_id: String) -> void:
	_entry(scene_id)["plays"] += 1
	var scene: Dictionary = _scenes.get(scene_id, {})
	for g in scene.get("scheduling", {}).get("exclusive_groups", []):
		var members: Array = _history["groups"].get_or_add(String(g), [])
		if not members.has(scene_id):
			members.append(scene_id)


# --- Capítulos (RT §3.2–§3.3) -----------------------------------------------

func enter_chapter(chapter_id: String) -> int:
	var c: Dictionary = _history["chapters"].get_or_add(chapter_id, {"entries": 0, "completed": false})
	c["entries"] += 1
	for g in _chapters.get(chapter_id, {}).get("exclusive_groups", []):
		_history["groups"].erase(String(g["id"]))
	return c["entries"]


func complete_chapter(chapter_id: String) -> void:
	_history["chapters"].get_or_add(chapter_id, {"entries": 0, "completed": false})["completed"] = true


func next_chapter(chapter_id: String) -> String:
	var order: Array = _project.get("chapters", [])
	var options := []
	for n in _chapters.get(chapter_id, {}).get("next", []):
		if _conditions_true(n.get("conditions", [])):
			var id := String(n["chapter"])
			var idx := order.find(id)
			options.append({"id": id, "priority": int(n.get("priority", 100)), "idx": idx if idx >= 0 else order.size()})
	if options.is_empty():
		return ""
	options.sort_custom(func(a, b):
		if a["priority"] != b["priority"]:
			return a["priority"] > b["priority"]
		if a["idx"] != b["idx"]:
			return a["idx"] < b["idx"]
		return a["id"] < b["id"])
	return options[0]["id"]


# --- Histórico --------------------------------------------------------------

func record_event(name: String) -> void:
	if name.begins_with("sys."):
		return
	var evs: Array = _history["events_since_selection"]
	if not evs.has(name):
		evs.append(name)


func events_since_selection() -> PackedStringArray:
	return PackedStringArray(_history["events_since_selection"])


func selection_count() -> int:
	return int(_history["selection_count"])


func get_history() -> Dictionary:
	return _history.duplicate(true)


func restore_history(history: Dictionary) -> void:
	reset_history()
	_history.merge(history.duplicate(true), true)


func reset_history() -> void:
	_history = {"selection_count": 0, "scenes": {}, "groups": {}, "chapters": {}, "events_since_selection": [], "pending_request": null, "fallback_streak": 0}


# --- Algoritmo (RT §4.3) ----------------------------------------------------

## Decide o ponto de seleção. Com [param dry], não altera o histórico nem sorteia.
func _decide(content_request: String, dry: bool) -> Dictionary:
	var cid := _chapter_id()
	var chapter: Dictionary = _chapters.get(cid, {})
	var n := selection_count()
	var plugin_request = _history["pending_request"]
	if not dry:
		_history["pending_request"] = null
	var ev := {"selection_count": n, "chapter": cid, "action": ACTION_END_GAME, "chosen": null, "reason": "exhausted", "candidates": []}
	var refused = null

	# 1. Pedido do conteúdo (end.then.scene)
	if content_request != "":
		if _accept(content_request, cid, n):
			return _begin(ev, content_request, "request", dry)
		refused = {"scene": content_request, "by": "content"}

	# 2. Fim de capítulo explícito
	var completion: Dictionary = chapter.get("completion", {})
	if completion.has("conditions") and _conditions_true(completion["conditions"]):
		return _finish(ev, ACTION_EXIT_CHAPTER, "completion", refused)

	# 3. Pedido de plugin autorizado
	if plugin_request != null and String(plugin_request) != "":
		if _accept(String(plugin_request), cid, n):
			return _begin(ev, String(plugin_request), "plugin_request", dry, refused)
		if refused == null:
			refused = {"scene": String(plugin_request), "by": "plugin"}

	# 4. Candidatas elegíveis
	var cands := _candidates(cid, chapter, n)
	var elig: Array = cands.filter(func(c): return c["eligible"])
	ev["candidates"] = cands.map(_public_candidate)

	# 5. Nenhuma elegível
	if elig.is_empty():
		match String(completion.get("on_exhausted", "advance")):
			"scene":
				var fb := String(completion.get("fallback_scene", ""))
				if int(_history["fallback_streak"]) >= MAX_FALLBACK_STREAK:
					push_warning("erro de conteúdo: fallback_scene repetida %d vezes sem o capítulo terminar (W010)" % MAX_FALLBACK_STREAK)
					return _finish(ev, ACTION_EXIT_CHAPTER, "exhausted", refused)
				if not _scenes.has(fb):
					push_warning("erro de conteúdo: fallback_scene inexistente: %s" % fb)
					return _finish(ev, ACTION_EXIT_CHAPTER, "exhausted", refused)
				return _begin(ev, fb, "fallback", dry, refused)
			"end_game":
				return _finish(ev, ACTION_END_GAME, "exhausted", refused)
			_:
				return _finish(ev, ACTION_EXIT_CHAPTER, "exhausted", refused)

	# 6. Melhor prioridade
	var top := -1
	for c in elig:
		top = maxi(top, c["priority"])
	var tied: Array = []
	for c in elig:
		if c["priority"] == top:
			tied.append(c)
		else:
			_mark(ev, c["scene"], "lower_priority")
	if tied.size() == 1:
		return _begin(ev, tied[0]["scene"], "priority", dry, refused)

	# 7. Desempate
	var winner := ""
	if String(chapter.get("scheduler", {}).get("tie_breaker", "deterministic")) == "weighted_random":
		if not dry:
			winner = _weighted_pick(tied)
	else:
		winner = _deterministic_pick(tied)
	for c in tied:
		if c["scene"] != winner:
			_mark(ev, c["scene"], "tie_break")
	if winner == "":
		return _finish(ev, ACTION_END_GAME, "tie_break", refused)
	return _begin(ev, winner, "tie_break", dry, refused)


func _chapter_id() -> String:
	var m := modules()
	return m.engine.current_chapter() if m != null and m.engine != null else ""


func _accept(id: String, cid: String, n: int) -> bool:
	var s: Dictionary = _scenes.get(id, {})
	if not s.is_empty():
		var sc = s.get("chapter")
		if sc == null or String(sc) == cid:
			if String(s.get("scheduling", {}).get("mode", "scheduled")) == "manual" or _blocked(s, n).is_empty():
				return true
	push_warning("pedido de cena recusado: %s" % id)
	return false


## Candidatas do capítulo (RT §4.2 passos 1–6), ordenadas pelo id.
func _candidates(cid: String, chapter: Dictionary, n: int) -> Array:
	var include_global: bool = chapter.get("scheduler", {}).get("include_global_scenes", _project.get("scheduler", {}).get("include_global_scenes", true))
	var ids: Array = _scenes.keys()
	ids.sort()
	var out := []
	for id in ids:
		var s: Dictionary = _scenes[id]
		var sc = s.get("chapter")
		if not ((sc != null and String(sc) == cid) or (sc == null and include_global)):
			continue
		var sched: Dictionary = s.get("scheduling", {})
		var blocked := _blocked(s, n)
		var c := {"scene": id, "eligible": blocked.is_empty(), "priority": int(sched.get("priority", 100)), "_s": s}
		if not blocked.is_empty():
			c["blocked_by"] = blocked["by"]
			c["detail"] = blocked.get("detail", {})
			if blocked.has("failed"):
				c["failed"] = blocked["failed"]
		out.append(c)
	return out


## O primeiro filtro que bloqueia a cena (RT §4.2, passos 1 e 3–6), ou vazio.
func _blocked(s: Dictionary, n: int) -> Dictionary:
	var sched: Dictionary = s.get("scheduling", {})
	var id := String(s["id"])
	if String(sched.get("mode", "scheduled")) != "scheduled":
		return {"by": "mode_manual", "detail": {"mode": sched.get("mode")}}
	var h: Dictionary = _history["scenes"].get(id, {})
	var max_plays = sched.get("max_plays", 1)
	if max_plays != null and int(h.get("plays", 0)) >= int(max_plays):
		return {"by": "max_plays", "detail": {"plays": int(h.get("plays", 0)), "max_plays": int(max_plays)}}
	var cooldown := int(sched.get("cooldown", 0))
	if cooldown > 0 and h.has("last_selection") and n - int(h["last_selection"]) <= cooldown:
		return {"by": "cooldown", "detail": {"last_selection": int(h["last_selection"]), "selection_count": n, "cooldown": cooldown}}
	for g in sched.get("exclusive_groups", []):
		var members: Array = _history["groups"].get(String(g), [])
		var limit := _group_max_plays(String(g), s.get("chapter"))
		if not members.has(id) and members.size() >= limit:
			return {"by": "exclusive_group", "detail": {"group": String(g), "members": members.size(), "max_plays": limit}}
	if sched.has("conditions"):
		var conds = sched["conditions"]
		if not _conditions_true(conds):
			var failed: Array = []
			var m := modules()
			if m != null and m.conditions != null:
				failed = m.conditions.explain_conditions(conds)
			return {"by": "conditions", "failed": failed}
	return {}


func _group_max_plays(group_id: String, scene_chapter: Variant) -> int:
	var lists := []
	if scene_chapter != null:
		lists.append(_chapters.get(String(scene_chapter), {}).get("exclusive_groups", []))
	lists.append(_chapters.get(_chapter_id(), {}).get("exclusive_groups", []))
	lists.append(_project.get("exclusive_groups", []))
	for list in lists:
		for g in list:
			if String(g.get("id", "")) == group_id:
				return int(g.get("max_plays", 1))
	return 1


func _conditions_true(conds: Variant) -> bool:
	var m := modules()
	if m == null or m.conditions == null:
		return true
	var r := m.conditions.evaluate_conditions(conds)
	return r != null and r.ok and r.value == true


## Menos vista → vista há mais tempo (nunca vista = −1) → [code]order[/code] → id (RT §4.3 passo 7).
func _deterministic_pick(tied: Array) -> String:
	var best: Dictionary = {}
	var best_key: Array = []
	for c in tied:
		var h: Dictionary = _history["scenes"].get(c["scene"], {})
		var order = c["_s"].get("scheduling", {}).get("order")
		var key := [int(h.get("plays", 0)), int(h.get("last_selection", -1)), INF if order == null else float(order), String(c["scene"])]
		if best.is_empty() or _key_less(key, best_key):
			best = c
			best_key = key
	return best["scene"]


static func _key_less(a: Array, b: Array) -> bool:
	for i in a.size():
		if a[i] != b[i]:
			return a[i] < b[i]
	return false


## [code]r = (next_u32 / 2^32) × soma dos pesos[/code]; a primeira cena (ordenada pelo id) cuja soma
## cumulativa passa de [code]r[/code] (RT §4.3).
func _weighted_pick(tied: Array) -> String:
	var total := 0.0
	for c in tied:
		total += float(c["_s"].get("scheduling", {}).get("weight", 1))
	var r := modules().rng.unit() * total
	var acc := 0.0
	for c in tied:
		acc += float(c["_s"].get("scheduling", {}).get("weight", 1))
		if acc > r:
			return c["scene"]
	return tied[tied.size() - 1]["scene"]


# --- Resultado e registro ---------------------------------------------------

func _public_candidate(c: Dictionary) -> Dictionary:
	var out := {"scene": c["scene"], "eligible": c["eligible"]}
	for k in ["blocked_by", "detail", "failed"]:
		if c.has(k):
			out[k] = c[k]
	return out


func _mark(ev: Dictionary, scene: String, by: String) -> void:
	for c in ev["candidates"]:
		if c["scene"] == scene:
			c["blocked_by"] = by


func _finish(ev: Dictionary, action: StringName, reason: String, refused: Variant) -> Dictionary:
	ev["action"] = String(action)
	ev["reason"] = reason
	if refused != null:
		ev["request_refused"] = refused
	return ev


## Decide iniciar [param scene_id]: registra a seleção (RT §4.3 [code]start_scene[/code]) salvo em [param dry].
func _begin(ev: Dictionary, scene_id: String, reason: String, dry: bool, refused: Variant = null) -> Dictionary:
	ev["chosen"] = scene_id
	_finish(ev, ACTION_START_SCENE, reason, refused)
	if not dry:
		_start(scene_id)
		_history["fallback_streak"] = int(_history["fallback_streak"]) + 1 if reason == "fallback" else 0
	return ev


func _start(scene_id: String) -> void:
	var e := _entry(scene_id)
	e["last_selection"] = int(_history["selection_count"])
	e["starts"] = int(e.get("starts", 0)) + 1
	_history["selection_count"] = int(_history["selection_count"]) + 1
	_history["events_since_selection"] = []


func _entry(scene_id: String) -> Dictionary:
	var e: Dictionary = _history["scenes"].get_or_add(scene_id, {"plays": 0, "starts": 0})
	if not e.has("plays"):
		e["plays"] = 0
	return e
