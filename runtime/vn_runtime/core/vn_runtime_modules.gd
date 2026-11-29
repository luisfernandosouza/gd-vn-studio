class_name VNRuntimeModules
extends RefCounted
## Monta o registro [VNModules] com os módulos reais do jogo (M2-16, RT §1 e §2.1).
##
## É o que o boot usa fora de [code]--vn-fakes[/code]: cada contrato com a sua
## implementação, o armazenamento em [code]user://[/code] e o Plugin Host lendo
## [code]res://vn_plugins/[/code]. Nada daqui depende de [code]tests/[/code].


static func create() -> VNModules:
	var m := VNModules.new()
	m.engine = VNRuntimeNarrativeEngine.new()
	m.scheduler = VNSceneSchedulerImpl.new()
	m.conditions = VNConditionEvaluatorImpl.new()
	m.state = VNStateManagerImpl.new()
	m.variables = VNVariableManagerImpl.new()
	m.events = VNRuntimeEventBus.new()
	m.plugins = VNPluginHostImpl.new()
	m.saves = VNRuntimeSaveManager.new()
	m.storage = VNUserStorage.new()
	m.stage = VNRuntimeStage.new()
	m.audio = VNRuntimeAudioManager.new()
	m.ui = VNRuntimeUIManager.new()
	m.assets = VNAssetsLoader.new()
	m.bind_all()
	return m
