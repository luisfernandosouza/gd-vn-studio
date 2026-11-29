extends RefCounted
## Medição do .vnb de ~10 MB (tarefa M5-03; BS §15 item 4), no runtime em que roda (nativo ou Web).
##
##   -- --vn-measure-vnb <big.vnb> <build_config.json>
##
## Decifra, descomprime e confere o SHA-256 do arquivo (VNBundleLoader.decode_vnb), 5 vezes, e imprime a
## melhor medição. O job `web` do runtime.yml roda isto no Chromium (export "Web (vetores)", sem threads).
## Devolve 0 se o arquivo decodificou, 1 se não.


func run(args: PackedStringArray) -> int:
	var i := args.find("--vn-measure-vnb")
	if i < 0 or i + 2 >= args.size():
		printerr("uso: -- --vn-measure-vnb <big.vnb> <build_config.json>")
		return 2
	var cfg: Variant = JSON.parse_string(FileAccess.get_file_as_string(args[i + 2]))
	if not cfg is Dictionary:
		printerr("vn-measure-vnb: build_config.json ilegível: %s" % args[i + 2])
		return 2
	var config := VNBuildConfig.from_constants(cfg)
	var raw := FileAccess.get_file_as_bytes(args[i + 1])
	if raw.is_empty():
		printerr("vn-measure-vnb: arquivo vazio ou ausente: %s" % args[i + 1])
		return 2
	var loader := VNBundleLoader.new("res://", config)
	var best := 1e12
	var json_size := 0
	for n in 5:
		var t := Time.get_ticks_usec()
		var json := loader.decode_vnb(raw, "big.vnb")
		best = minf(best, (Time.get_ticks_usec() - t) / 1000.0)
		if json.is_empty():
			printerr("vn-measure-vnb: %s %s" % [loader.error_code, loader.error_detail])
			return 1
		json_size = json.size()
	var where := "Web" if OS.has_feature("web") else "nativo"
	print("medição (%s): big.vnb, %d bytes cifrados → %d bytes de JSON em %.1f ms (melhor de 5)" % [where, raw.size(), json_size, best])
	return 0
