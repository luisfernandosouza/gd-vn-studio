class_name VNScriptedInput
extends RefCounted
## Input roteirizado para [method VNTestHarness.run_activity] (Plugin SDK §12.1).
##
## Os tempos são segundos desde o início da atividade, no relógio virtual. Cada
## evento chega ao jogo pelo [Input] do Godot no quadro em que o tempo é
## alcançado, antes do [code]_process[/code] desse quadro: [code]_input[/code],
## [code]_unhandled_input[/code] e a consulta [code]Input.is_action_pressed[/code]
## veem o mesmo que veriam com um jogador. Os métodos devolvem o próprio objeto,
## para encadear.
##
## [codeblock]
## var input := VNScriptedInput.new().repeat(&"vn_confirm", 0.1).tap(&"vn_cancel", 5.0)
## [/codeblock]

const _EPS := 1e-6

var _entries: Array[Dictionary] = []   # { kind, ... }
var _seq := 0


## A ação passa a estar pressionada em [param at].
func press(action: StringName, at: float) -> VNScriptedInput:
	return event(_action_event(action, true), at)


## A ação deixa de estar pressionada em [param at].
func release(action: StringName, at: float) -> VNScriptedInput:
	return event(_action_event(action, false), at)


## Pressiona em [param at] e solta [param duration] segundos depois.
func tap(action: StringName, at: float, duration: float = 0.05) -> VNScriptedInput:
	press(action, at)
	return release(action, at + duration)


## Um toque a cada [param every] segundos, de [param from] até [param until]
## (inclusive). Cada toque dura o menor de 50 ms e metade do intervalo.
func repeat(action: StringName, every: float, from: float = 0.0, until: float = INF) -> VNScriptedInput:
	if every <= 0.0:
		push_error("VNScriptedInput.repeat: o intervalo deve ser positivo")
		return self
	_entries.append({
		"kind": &"repeat", "action": action, "every": every, "from": from, "until": until,
		"hold": minf(0.05, every * 0.5), "k": 0, "pressed": false, "seq": _next_seq(),
	})
	return self


## Entrega um [InputEvent] qualquer (mouse, tecla, gamepad) em [param at].
func event(ev: InputEvent, at: float) -> VNScriptedInput:
	_entries.append({"kind": &"event", "ev": ev, "at": at, "done": false, "seq": _next_seq()})
	return self


## Recomeça o roteiro do zero (para reutilizar o mesmo objeto numa segunda rodada).
func reset() -> VNScriptedInput:
	for e in _entries:
		e["done"] = false
		e["k"] = 0
		e["pressed"] = false
	return self


## Eventos que venceram até [param now] e ainda não foram entregues, em ordem de
## tempo (empate: ordem em que foram escritos). Chamado pelo harness a cada quadro.
func pop_due(now: float) -> Array[InputEvent]:
	var due: Array[Dictionary] = []   # { at, seq, ev }
	for e in _entries:
		if e.kind == &"event":
			if not e.done and e.at <= now + _EPS:
				e["done"] = true
				due.append({"at": e.at, "seq": e.seq, "ev": e.ev})
		else:
			while true:
				var press_at: float = e.from + e.k * e.every
				if not e.pressed:
					if press_at > e.until or press_at > now + _EPS:
						break
					due.append({"at": press_at, "seq": e.seq, "ev": _action_event(e.action, true)})
					e["pressed"] = true
				else:
					if press_at + e.hold > now + _EPS:
						break
					due.append({"at": press_at + e.hold, "seq": e.seq, "ev": _action_event(e.action, false)})
					e["pressed"] = false
					e["k"] = e.k + 1
	due.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		if absf(a.at - b.at) > _EPS:
			return a.at < b.at
		return a.seq < b.seq)
	var out: Array[InputEvent] = []
	for d in due:
		out.append(d.ev)
	return out


func _next_seq() -> int:
	_seq += 1
	return _seq


static func _action_event(action: StringName, pressed: bool) -> InputEventAction:
	var ev := InputEventAction.new()
	ev.action = action
	ev.pressed = pressed
	ev.strength = 1.0 if pressed else 0.0
	return ev
