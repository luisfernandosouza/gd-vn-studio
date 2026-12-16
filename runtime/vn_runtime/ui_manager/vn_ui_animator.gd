class_name VNUIAnimator
extends RefCounted
## Animações prontas dos elementos de tela (UI Spec §7.3): [code]appear[/code]
## e a ação [code]play_animation[/code]. Presets: [code]fade[/code],
## [code]slide[/code], [code]scale[/code], [code]pulse[/code], [code]float[/code],
## [code]shake[/code], [code]rotate[/code], [code]blink[/code]. Com
## [code]reduce_motion[/code], só [code]fade[/code] (o resto vira corte seco).
## Os estilos de botão, o [code]idle[/code] e os efeitos de hover são do tema
## ([VNUITheme], [VNUIButtonFx]); o easing de cada animação vem do tema.


## Anima [param node] conforme [param anim] ([code]theme.schema.json → Animation[/code]).
## [param appear] = animação de entrada (parte do estado "fora" e chega ao normal).
static func play(node: Control, anim: Dictionary, reduce_motion: bool = false, appear: bool = false) -> Tween:
	if node == null or not node.is_inside_tree() or anim.is_empty():
		return null
	var kind := String(anim.get("kind", "fade"))
	if reduce_motion and kind != "fade":
		return null
	var duration := maxf(0.0, float(anim.get("duration", 0.3)))
	var delay := maxf(0.0, float(anim.get("delay", 0.0)))
	var amount := float(anim.get("amount", 0.0))
	var loops := 0 if bool(anim.get("loop", false)) else 1
	var tw := node.create_tween()
	tw.set_trans(_trans(String(anim.get("easing", "ease_out"))))
	tw.set_ease(_ease(String(anim.get("easing", "ease_out"))))
	if delay > 0.0:
		tw.tween_interval(delay)
	match kind:
		"fade":
			if appear:
				node.modulate.a = 0.0
				tw.tween_property(node, "modulate:a", 1.0, duration)
			else:
				var a := node.modulate.a
				tw.tween_property(node, "modulate:a", 0.0, duration / 2.0)
				tw.tween_property(node, "modulate:a", a, duration / 2.0)
		"slide":
			var dist := amount if amount > 0.0 else 120.0
			var off := _from_offset(String(anim.get("from", "left")), dist)
			var target := node.position
			if appear and node.get_parent() is Container:
				# Filho de container: o container ainda não posicionou o nó e o reposiciona a cada novo cálculo
				# (tamanho da tela, fonte). A posição final não é a de agora, então ela é lida a cada passo (#392).
				node.modulate.a = 0.0
				tw.tween_method(_slide_in_container.bind(node, off, [Vector2.INF, Vector2.ZERO]), 0.0, 1.0, duration)
				tw.parallel().tween_property(node, "modulate:a", 1.0, duration)
			elif appear:
				node.position = target + off
				node.modulate.a = 0.0
				tw.tween_property(node, "position", target, duration)
				tw.parallel().tween_property(node, "modulate:a", 1.0, duration)
			else:
				tw.tween_property(node, "position", target + off, duration / 2.0)
				tw.tween_property(node, "position", target, duration / 2.0)
		"scale":
			_center_pivot(node)
			var s := amount if amount > 0.0 else 0.2
			if appear:
				node.scale = Vector2.ONE * (1.0 - s)
				tw.tween_property(node, "scale", Vector2.ONE, duration)
				if node.get_parent() is Container:
					# O tamanho do filho só existe depois do layout: o centro é refeito a cada passo.
					tw.parallel().tween_callback(_center_pivot.bind(node)).set_delay(duration / 2.0)
			else:
				tw.tween_property(node, "scale", Vector2.ONE * (1.0 + s), duration / 2.0)
				tw.tween_property(node, "scale", Vector2.ONE, duration / 2.0)
		"pulse":
			_center_pivot(node)
			var p := amount if amount > 0.0 else 0.06
			tw.tween_property(node, "scale", Vector2.ONE * (1.0 + p), duration / 2.0)
			tw.tween_property(node, "scale", Vector2.ONE, duration / 2.0)
		"float":
			var h := amount if amount > 0.0 else 8.0
			var y := node.position.y
			tw.tween_property(node, "position:y", y - h, duration / 2.0)
			tw.tween_property(node, "position:y", y, duration / 2.0)
		"shake":
			var d := amount if amount > 0.0 else 6.0
			var x := node.position.x
			var steps := 6
			for i in steps:
				var sign := 1.0 if i % 2 == 0 else -1.0
				tw.tween_property(node, "position:x", x + sign * d * (1.0 - float(i) / steps), duration / steps)
			tw.tween_property(node, "position:x", x, 0.0)
		"rotate":
			_center_pivot(node)
			var deg := amount if amount != 0.0 else 360.0
			var r := node.rotation
			tw.tween_property(node, "rotation", r + deg_to_rad(deg), duration)
			if loops == 1:
				tw.tween_property(node, "rotation", r, 0.0)
		"blink":
			var a2 := node.modulate.a
			tw.tween_property(node, "modulate:a", 0.0, duration / 2.0)
			tw.tween_property(node, "modulate:a", a2, duration / 2.0)
		_:
			tw.kill()
			return null
	if loops == 0 and not appear:
		tw.set_loops()
	return tw


## Transição e curva do Godot para o nome de [code]easing[/code] do tema.
static func transition_of(easing: String) -> Tween.TransitionType:
	return _trans(easing)


static func ease_of(easing: String) -> Tween.EaseType:
	return _ease(easing)


static func _from_offset(from: String, dist: float) -> Vector2:
	match from:
		"right": return Vector2(dist, 0)
		"top": return Vector2(0, -dist)
		"bottom": return Vector2(0, dist)
	return Vector2(-dist, 0)


## Um passo da entrada por [code]slide[/code] de um filho de container. [param state] guarda
## [code][última posição escrita, base][/code]: se a posição do nó não é a que foi escrita, o container
## reposicionou o filho e a base passa a ser a nova posição.
static func _slide_in_container(t: float, node: Control, off: Vector2, state: Array) -> void:
	if not is_instance_valid(node):
		return
	if node.position != state[0]:
		state[1] = node.position
	var pos: Vector2 = state[1] + off * (1.0 - t)
	node.position = pos
	state[0] = pos


static func _center_pivot(node: Control) -> void:
	node.pivot_offset = node.size / 2.0


static func _trans(easing: String) -> Tween.TransitionType:
	match easing:
		"linear": return Tween.TRANS_LINEAR
		"back", "ease_out_back": return Tween.TRANS_BACK
		"bounce": return Tween.TRANS_BOUNCE
		"elastic": return Tween.TRANS_ELASTIC
	return Tween.TRANS_QUAD


static func _ease(easing: String) -> Tween.EaseType:
	match easing:
		"ease_in": return Tween.EASE_IN
		"ease_in_out": return Tween.EASE_IN_OUT
	return Tween.EASE_OUT
