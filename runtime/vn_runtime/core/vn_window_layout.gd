class_name VNWindowLayout
extends RefCounted
## Tamanho e lugar da janela do jogo no modo janela (UI Spec §8): cabe inteira na
## área útil da tela (sem a barra de tarefas), com a moldura, e fica no centro.


## Retângulo do conteúdo da janela. [param usable] é a área útil da tela;
## [param frame_offset], a distância do canto da moldura ao do conteúdo;
## [param frame_extra], quanto a moldura soma à largura e à altura. Um tamanho que
## não cabe diminui na mesma proporção.
static func fit(size: Vector2i, usable: Rect2i, frame_offset := Vector2i.ZERO, frame_extra := Vector2i.ZERO) -> Rect2i:
	var room := (usable.size - frame_extra).max(Vector2i.ONE)
	var out := size
	if size.x > room.x or size.y > room.y:
		var k := minf(float(room.x) / size.x, float(room.y) / size.y)
		out = Vector2i(Vector2(size) * k).clamp(Vector2i.ONE, room)
	return Rect2i(usable.position + (usable.size - out - frame_extra) / 2 + frame_offset, out)


## Aplica [param size] à janela, no centro da tela em que ela está.
static func apply(size: Vector2i) -> void:
	var usable := DisplayServer.screen_get_usable_rect(DisplayServer.window_get_current_screen())
	if not usable.has_area():
		DisplayServer.window_set_size(size)
		return
	var offset := DisplayServer.window_get_position() - DisplayServer.window_get_position_with_decorations()
	var extra := DisplayServer.window_get_size_with_decorations() - DisplayServer.window_get_size()
	var rect := fit(size, usable, offset, extra)
	DisplayServer.window_set_size(rect.size)
	DisplayServer.window_set_position(rect.position)
