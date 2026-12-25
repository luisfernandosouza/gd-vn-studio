class_name VNAudioChannel
extends Node
## Um canal do Audio Manager (música, ambiente, efeitos ou voz) na árvore de
## cena: os [AudioStreamPlayer] dele, os fades e o volume.
##
## O volume que sai de cada player é
## [code]volume do canal × nível do canal × volume do nó × ganho do fade[/code],
## em escala linear, convertido para dB. O volume geral não entra aqui: ele é do
## bus Master, por onde tudo passa. O canal não sabe nada de nós de cena, saves
## nem modo stream: quem decide o que toca é o [VNRuntimeAudioManager].
##
## Há dois tipos de som:
## [br]- o [b]principal[/b] ([method play_main]): o som do canal que vai para o
## save (a música, o ambiente). Um novo principal substitui o anterior, com
## fade cruzado se houver [code]fade[/code];
## [br]- os [b]avulsos[/b] ([method play_one_shot]): efeitos sonoros que se
## sobrepõem e os sons do [code]VNAudioAPI[/code] dos plugins. Somem sozinhos
## ao terminar.
##
## [b]Nível.[/b] [method set_level] baixa ou sobe o canal inteiro com fade, sem
## mexer no volume de cada som (pausa, música de tela). No nível zero os sons
## ficam suspensos e voltam de onde pararam.
##
## [b]Som à espera.[/b] No painel do Preview o arquivo pode chegar depois do
## pedido. Com [param stream] nulo e [param waiting], o player nasce reservado:
## quem pediu já o tem na mão (para parar, saber se terminou) e ele só toca em
## [method fulfill].
##
## Os fades andam só por [method step], que o [VNRuntimeAudioManager] chama a
## cada quadro. O canal não tem [code]_process[/code]: com os dois, cada quadro
## contava duas vezes e os fades duravam a metade.

## O som principal terminou sozinho (sem laço).
signal main_finished()

const SILENCE_DB := -80.0

## Volume do jogador para este canal ([code]volume.<canal>[/code]).
var player_volume: float = 1.0:
	set(v):
		player_volume = clampf(v, 0.0, 1.0)
		_refresh_all()

var _main: AudioStreamPlayer = null
## player → { node_volume, gain, from, to, t, duration, free_at_end, loop, waiting, source }
var _sounds: Dictionary = {}
var _level := {"gain": 1.0, "from": 1.0, "to": 1.0, "t": 0.0, "duration": 0.0}
var _suspended: bool = false
var _held: Array[AudioStreamPlayer] = []   # pausados por hold


func _init(channel_name: StringName = &"") -> void:
	name = String(channel_name).capitalize() if channel_name != &"" else "Channel"
	process_mode = Node.PROCESS_MODE_ALWAYS


## Toca o som principal do canal. [param fade] é o fade de entrada e, se já
## houver um principal, o fade de saída dele (fade cruzado). Sem fade, o
## anterior para na hora.
func play_main(stream: AudioStream, loop: bool, node_volume: float = 1.0, fade: float = 0.0, waiting: bool = false) -> AudioStreamPlayer:
	stop_main(fade)
	if stream == null and not waiting:
		return null
	_main = _start(stream, loop, node_volume, fade)
	return _main


## Para o som principal, com fade de saída em segundos.
func stop_main(fade: float = 0.0) -> void:
	if _main == null:
		return
	var p := _main
	_main = null
	_fade_out(p, fade)


## Toca um som avulso (efeito sonoro, som de plugin), que se sobrepõe aos
## outros e é liberado ao terminar.
func play_one_shot(stream: AudioStream, node_volume: float = 1.0, waiting: bool = false) -> AudioStreamPlayer:
	if stream == null and not waiting:
		return null
	return _start(stream, false, node_volume, 0.0)


## O arquivo de um som reservado chegou: toca agora, com o fade de entrada
## pedido. Sem [param stream] (falha de leitura) o som acaba aqui, com
## [signal AudioStreamPlayer.finished], para quem esperava por ele não travar.
func fulfill(p: AudioStreamPlayer, stream: AudioStream) -> void:
	if not is_waiting(p):
		return
	_sounds[p].waiting = false
	if stream == null:
		_sounds[p].loop = false
		p.finished.emit()
		return
	_begin(p, stream)


## O som foi pedido e ainda espera o arquivo.
func is_waiting(p: AudioStreamPlayer) -> bool:
	return _sounds.has(p) and bool(_sounds[p].waiting)


## O som ainda é do canal: tocando, pausado, saindo em fade ou à espera.
func has_sound(p: AudioStreamPlayer) -> bool:
	return _sounds.has(p)


## O stream pedido (antes da cópia com o laço), ou [code]null[/code].
func source_of(p: AudioStreamPlayer) -> AudioStream:
	return _sounds[p].source if _sounds.has(p) else null


## Para tudo o que toca no canal (principal e avulsos).
func stop_all(fade: float = 0.0) -> void:
	stop_main(fade)
	for p: AudioStreamPlayer in _sounds.keys():
		_fade_out(p, fade)


## Para um som avulso devolvido por [method play_one_shot] e libera o player.
func stop_sound(p: AudioStreamPlayer, fade: float = 0.0) -> void:
	_fade_out(p, fade)


## Leva o canal inteiro ao nível [param to] (0 a 1) em [param fade] segundos.
## Em zero os sons ficam suspensos; ao subir de novo, seguem de onde pararam.
func set_level(to: float, fade: float = 0.0) -> void:
	to = clampf(to, 0.0, 1.0)
	if to == float(_level.to):
		return
	if _sounds.is_empty():
		fade = 0.0   # nada a suavizar: o próximo som já começa no nível certo
	_level = {"gain": _level.gain, "from": _level.gain, "to": to, "t": 0.0, "duration": maxf(fade, 0.0)}
	if to > 0.0:
		_set_suspended(false)
	if fade <= 0.0:
		_level.gain = to
		_refresh_all()
		if to <= 0.0:
			_set_suspended(true)


## O nível para onde o canal vai (ou está).
func level() -> float:
	return float(_level.to)


## Pausa os sons do canal que tocam agora ([param only_main]: só o principal) e
## os retoma do mesmo ponto. Um som que começa depois não é pausado.
func hold(paused: bool, only_main: bool = false) -> void:
	if not paused:
		for p in _held:
			if is_instance_valid(p) and _sounds.has(p):
				p.stream_paused = _suspended
		_held.clear()
		return
	for p: AudioStreamPlayer in _sounds.keys():
		if (only_main and p != _main) or p.stream_paused:
			continue
		p.stream_paused = true
		_held.append(p)


func _set_suspended(on: bool) -> void:
	if on == _suspended:
		return
	_suspended = on
	for p: AudioStreamPlayer in _sounds.keys():
		if not _held.has(p):
			p.stream_paused = on


## O player do som principal, ou [code]null[/code].
func main_player() -> AudioStreamPlayer:
	return _main


## Há algum som saindo do canal (inclusive em fade de saída).
func is_active() -> bool:
	return not _sounds.is_empty()


## Players vivos do canal (principal, avulsos e os que estão saindo).
func players() -> Array[AudioStreamPlayer]:
	var out: Array[AudioStreamPlayer] = []
	for p: AudioStreamPlayer in _sounds.keys():
		out.append(p)
	return out


## Volume linear do player agora (canal × nível × nó × fade), antes do volume
## geral; 0 se não é deste canal.
func effective_volume(p: AudioStreamPlayer) -> float:
	if not _sounds.has(p):
		return 0.0
	var s: Dictionary = _sounds[p]
	return player_volume * float(_level.gain) * float(s.node_volume) * float(s.gain)


## Avança os fades em [param delta] segundos.
func step(delta: float) -> void:
	if float(_level.t) < float(_level.duration):
		_level.t = minf(float(_level.t) + delta, float(_level.duration))
		_level.gain = lerpf(float(_level.from), float(_level.to), float(_level.t) / float(_level.duration))
		_refresh_all()
		if float(_level.t) >= float(_level.duration) and float(_level.to) <= 0.0:
			_set_suspended(true)
	for p: AudioStreamPlayer in _sounds.keys():
		var s: Dictionary = _sounds[p]
		if s.waiting or float(s.duration) <= 0.0 or float(s.t) >= float(s.duration):
			continue
		s.t = minf(float(s.t) + delta, float(s.duration))
		s.gain = lerpf(float(s.from), float(s.to), float(s.t) / float(s.duration))
		_apply(p)
		if float(s.t) >= float(s.duration) and s.free_at_end:
			_release(p)


func _start(stream: AudioStream, loop: bool, node_volume: float, fade: float) -> AudioStreamPlayer:
	var p := AudioStreamPlayer.new()
	add_child(p)
	_sounds[p] = {
		"node_volume": clampf(node_volume, 0.0, 1.0),
		"gain": 0.0 if fade > 0.0 else 1.0,
		"from": 0.0, "to": 1.0, "t": 0.0,
		"duration": fade if fade > 0.0 else 0.0,
		"free_at_end": false, "loop": loop, "waiting": stream == null, "source": null,
	}
	_apply(p)
	p.finished.connect(_on_finished.bind(p))
	if stream != null:
		_begin(p, stream)
	return p


func _begin(p: AudioStreamPlayer, stream: AudioStream) -> void:
	# O original fica guardado: enquanto toca, o Assets precisa saber que o arquivo está em uso.
	_sounds[p].source = stream
	p.stream = _with_loop(stream, bool(_sounds[p].loop))
	p.play()
	if _suspended or _held.has(p):
		p.stream_paused = true


func _fade_out(p: AudioStreamPlayer, fade: float) -> void:
	if not _sounds.has(p):
		return
	var s: Dictionary = _sounds[p]
	# Sem o arquivo, ou com o canal suspenso, não há nada para sair em fade.
	if fade <= 0.0 or s.waiting or _suspended:
		_release(p)
		return
	s.from = s.gain
	s.to = 0.0
	s.t = 0.0
	s.duration = fade
	s.free_at_end = true


func _on_finished(p: AudioStreamPlayer) -> void:
	if not _sounds.has(p):
		return
	# Streams sem propriedade de laço recomeçam aqui.
	if _sounds[p].loop and not bool(_sounds[p].free_at_end):
		p.play()
		return
	var was_main := p == _main
	_release(p)
	if was_main:
		_main = null
		main_finished.emit()


func _release(p: AudioStreamPlayer) -> void:
	_sounds.erase(p)
	_held.erase(p)
	if p == _main:
		_main = null
	if is_instance_valid(p):
		p.stop()
		p.queue_free()


func _apply(p: AudioStreamPlayer) -> void:
	var v := effective_volume(p)
	p.volume_db = linear_to_db(v) if v > 0.0001 else SILENCE_DB


func _refresh_all() -> void:
	for p: AudioStreamPlayer in _sounds.keys():
		_apply(p)


## Cópia do stream com o laço pedido. OGG e MP3 têm [code]loop[/code]; WAV usa
## [code]loop_mode[/code], e sem pontos de laço no import repete o arquivo
## inteiro, sem emenda. Outros streams repetem em [method _on_finished].
static func _with_loop(stream: AudioStream, loop: bool) -> AudioStream:
	if "loop" in stream:
		if bool(stream.get("loop")) == loop:
			return stream
		var s: AudioStream = stream.duplicate()
		s.set("loop", loop)
		return s
	if stream is AudioStreamWAV:
		var w := stream as AudioStreamWAV
		var wants := AudioStreamWAV.LOOP_FORWARD if loop else AudioStreamWAV.LOOP_DISABLED
		var whole := loop and w.loop_end <= w.loop_begin
		if loop and w.loop_mode != AudioStreamWAV.LOOP_DISABLED:
			wants = w.loop_mode   # vai e volta e ao contrário ficam como no import
		if w.loop_mode == wants and not whole:
			return stream
		var c := w.duplicate() as AudioStreamWAV
		if whole:
			c.loop_begin = 0
			# A última amostra, como no import: com o total, o Godot lê além do fim e estala a cada volta.
			c.loop_end = maxi(roundi(w.get_length() * w.mix_rate) - 1, 0)
		c.loop_mode = wants
		return c
	return stream
