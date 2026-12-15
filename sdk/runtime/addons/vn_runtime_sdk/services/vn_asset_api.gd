class_name VNAssetAPI
extends VNPluginService
## Assets do projeto por id (capacidade [code]assets.read[/code]; Plugin SDK §5.6).
##
## Todo id do projeto passa pelo filtro do modo stream na ponte (RT §5.5): o
## plugin recebe a substituta ou [code]null[/code] sem precisar fazer nada. Um asset
## escolhido pelo autor num campo [code]vn-asset[/code] da config ou dos params
## dispensa a capacidade (Plugin SDK §4.4).

## Um asset pedido por [method load_asset] que veio [code]null[/code] porque o
## arquivo ainda estava sendo lido chegou (ou um asset pedido foi trocado): peça de novo. Só
## acontece no Preview do painel do Studio; no jogo e na janela a leitura é
## síncrona e [method load_asset] já devolve o recurso.
signal asset_ready(asset_id: String)

var _requested := {}


func _init(bridge: VNPluginBridge = null, plugin_namespace: StringName = &"") -> void:
	super(bridge, plugin_namespace)
	# Sem referência forte para não criar ciclo ponte → serviço → ponte.
	var self_ref := weakref(self)
	_bridge.asset_ready.connect(func(asset_id: String) -> void:
		var api: Object = self_ref.get_ref()
		if api != null:
			api._on_asset_ready(asset_id))


func _on_asset_ready(asset_id: String) -> void:
	if _requested.has(asset_id):
		asset_ready.emit(asset_id)


## Carrega o asset do projeto [param asset_id]. Recursos do próprio plugin são
## carregados por [code]res://[/code] normal, não por aqui.
func load_asset(asset_id: String) -> Resource:
	if not _check_thread("assets.load_asset"):
		return null
	if asset_id.begins_with("res://"):
		_bridge.write_log(&"error", "assets.load_asset recebe ids de asset do projeto; use load() para %s" % asset_id)
		return null
	if not _bridge.has_capability(VNRuntimeSDK.CAP_ASSETS_READ) and not _bridge.is_author_chosen_asset(asset_id):
		_deny(VNRuntimeSDK.CAP_ASSETS_READ, "assets.load_asset")
		return null
	_requested[asset_id] = true
	return _bridge.load_asset(asset_id)
