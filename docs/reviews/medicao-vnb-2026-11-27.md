# Medição do `.vnb` (M5-03, Build System §15 item 4)

Pendência: medir o tempo de decifrar e descomprimir um `.vnb` de 10 MB, para confirmar AES-CBC + Zstandard no boot, sobretudo no Web.

## Método

`cli/scripts/vnb_roundtrip.mjs prepare` gera um JSON canônico sintético de 10 485 799 bytes (eventos de diálogo com texto variado), grava como `.vnb` cifrado (Zstandard 19 + AES-256-CBC) e `runtime/tests/boot/test_vnb_roundtrip.gd` mede `VNBundleLoader.decode_vnb` (decifrar, descomprimir, SHA-256 do JSON), melhor de 5.

## Resultado (Godot 4.7.2 nativo, Linux x86_64, `--headless`)

| Arquivo | `.vnb` | JSON | Tempo |
|---|---|---|---|
| `narrative.vnb` da demo | 7 164 B | 30 855 B | 0,2 ms |
| sintético de 10 MB | 203 420 B | 10 485 799 B | 33 ms |

## Resultado no Web (Chromium headless 159, WASM sem threads, CI)

Export "Web (vetores)" (BS §7.3) rodando `--vn-measure-vnb` (`runtime/tests/boot/vnb_measure.gd`) no job `web` do `runtime.yml`, sobre o mesmo `.vnb` sintético de 10 MB (gerado pelo TypeScript em cada execução):

| Arquivo | `.vnb` | JSON | Tempo (melhor de 5) |
|---|---|---|---|
| sintético de 10 MB | 203 420 B | 10 485 799 B | 37,1 ms |

O Web ficou perto do nativo (33 ms): AES-256-CBC + Zstandard no boot do Web não é gargalo para 10 MB. A CI imprime a medição em cada execução (`GITHUB_STEP_SUMMARY`) e falha se o `.vnb` não decodificar.

## Limites

- O JSON sintético comprime ~50x, mais que um bundle real (vocabulário pequeno). O custo de decifrar é proporcional ao tamanho **comprimido**, então o número tende a subir para bundles reais; o de descomprimir e do SHA-256 acompanha o JSON de 10 MB.
- Máquina de CI (runner compartilhado) e Chromium headless: vale como ordem de grandeza, não como garantia para o navegador do jogador.
