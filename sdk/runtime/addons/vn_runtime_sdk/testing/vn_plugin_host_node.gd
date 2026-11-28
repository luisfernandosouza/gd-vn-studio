class_name VNPluginHostNode
extends Node
## Nó que hospeda o plugin numa [VNPluginSession]. Se a sessão é liberada sem
## [method VNPluginSession.shutdown] (o teste simplesmente saiu de escopo), o nó
## encerra o plugin no quadro seguinte ([code]_vn_game_ended[/code] e
## [code]_vn_shutdown[/code]) e se libera. É o que dispensa o teste de limpar
## depois de si: o GDScript não deixa um [RefCounted] chamar métodos no próprio
## destrutor.

var owner_ref: WeakRef


func _process(_delta: float) -> void:
	if owner_ref != null and owner_ref.get_ref() == null:
		set_process(false)
		for child in get_children():
			if child is VNRuntimePlugin:
				child._vn_game_ended()
				child._vn_shutdown()
		queue_free()
