class_name VNProfileAPI
extends VNPluginService
## Dados de perfil e recordes (capacidade [code]profile.data[/code]; Plugin SDK §9.1).
##
## Os dados vão para o perfil do jogador, que sobrevive entre partidas e vale
## nos dois modos (história e livre). A fachada confere thread, capacidade e o
## tamanho dos dados; quem grava é a ponte ([VNPluginBridge.profile_set_data]).
## A integração com o Plugin Host e o formato em disco são da M3-06.

const MAX_DATA_BYTES := 64 * 1024
const MAX_META_BYTES := 1024


## [code]null[/code] se o plugin nunca gravou (ou sem a capacidade).
func get_data() -> Variant:
	if not _check_thread("profile.get_data"):
		return null
	if not _bridge.has_capability(VNRuntimeSDK.CAP_PROFILE_DATA):
		_bridge.permission_denied(VNRuntimeSDK.CAP_PROFILE_DATA, "profile.get_data")
		return null
	return _bridge.profile_get_data()


## JSON, até 64 KB.
func set_data(data: Variant) -> VNResult:
	if not _check_thread("profile.set_data"):
		return _wrong_thread("profile.set_data")
	if not _bridge.has_capability(VNRuntimeSDK.CAP_PROFILE_DATA):
		return _deny(VNRuntimeSDK.CAP_PROFILE_DATA, "profile.set_data")
	var json := JSON.stringify(data)
	if json.to_utf8_buffer().size() > MAX_DATA_BYTES:
		return VNResult.failure(VNRuntimeSDK.CONSTRAINT_VIOLATION, "profile.set_data: mais de 64 KB")
	return _bridge.profile_set_data(data)


## Posição alcançada (1…keep) ou 0.
func submit_record(board: StringName, score: float, meta: Dictionary = {}) -> int:
	if not _check_thread("profile.submit_record"):
		return 0
	if not _bridge.has_capability(VNRuntimeSDK.CAP_PROFILE_DATA):
		_bridge.permission_denied(VNRuntimeSDK.CAP_PROFILE_DATA, "profile.submit_record(%s)" % board)
		return 0
	if JSON.stringify(meta).to_utf8_buffer().size() > MAX_META_BYTES:
		_bridge.write_log(&"error", "profile.submit_record: meta passa de 1 KB")
		return 0
	return _bridge.profile_submit_record(board, score, meta)


## [code][{ score, at, meta }][/code], já ordenado.
func get_records(board: StringName) -> Array[Dictionary]:
	if not _check_thread("profile.get_records"):
		return []
	if not _bridge.has_capability(VNRuntimeSDK.CAP_PROFILE_DATA):
		_bridge.permission_denied(VNRuntimeSDK.CAP_PROFILE_DATA, "profile.get_records(%s)" % board)
		return []
	return _bridge.profile_get_records(board)
