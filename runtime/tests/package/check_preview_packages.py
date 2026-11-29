#!/usr/bin/env python3
"""Confere o conteúdo dos pacotes do runtime do Preview (tarefa M4-09; spec 09 §1.2, Preview Protocol §1.1, §1.2).

    python3 runtime/tests/package/check_preview_packages.py --pck build/runtime-preview/runtime-preview.pck \\
        --web build/runtime-web [--out lista.txt]

Lista o conteúdo do `runtime-preview.pck` (lendo o diretório do formato PCK do Godot 4) e do `.pck` do export
Web, e falha se:
  - aparecer um caminho que nunca entra num artefato (`tests/`, `*/tests/*`, `docs/`, `spikes/`, `*.md`,
    a demo, as fixtures);
  - aparecer imagem, áudio ou vídeo fora de `vn_runtime/presets/` (as fontes e as imagens dos presets);
  - faltar `vn_runtime/licenses/` com o índice e as licenças do runtime, do Godot e das fontes;
  - faltar o código do servidor do Preview ou do Narrative Engine;
  - o export Web não trouxer `index.html`, `.js`, `.wasm` e `.pck`.
"""
import argparse
import fnmatch
import pathlib
import struct
import sys

MAGIC = b"GDPC"
PACK_REL_FILEBASE = 2
PACK_DIR_ENCRYPTED = 1

# Spec 09 §1.2: o que nunca entra. `fnmatch` em minúsculas sobre o caminho sem `res://`.
FORBIDDEN = ["tests/*", "*/tests/*", "docs/*", "spikes/*", "*.md", "tests", "*/tests", "*demo*",
             "*/fixtures/*", ".github/*", "plugins/*", "catalog/*"]
MEDIA = (".png", ".jpg", ".jpeg", ".webp", ".svg", ".bmp", ".ogg", ".wav", ".mp3", ".opus",
         ".ogv", ".webm", ".mp4", ".mov")
# Mídia só entra pelos presets; as importações do Godot (`.godot/imported`) também saem de lá.
MEDIA_ALLOWED_PREFIXES = ("vn_runtime/presets/",)
# Arquivos de importação ficam em .godot/imported/<nome>-<hash>.ctex etc.; o nome original ajuda a conferir.
REQUIRED = [
    "vn_runtime/licenses/index.json",
    "vn_runtime/licenses/vn_runtime-LICENSE.txt",
    "vn_runtime/licenses/godot-LICENSE.txt",
    "vn_runtime/licenses/godot-COPYRIGHT.txt",
    "vn_runtime/boot.tscn.remap",
    # Os scripts saem como tokens binários (`script_export_mode=2`): `.gdc` com o `.gd.remap` ao lado.
    "vn_runtime/preview/vn_preview_session.gdc",
    "vn_runtime/preview/vn_preview_methods.gdc",
    "vn_runtime/preview/vn_preview_web_bridge.gdc",
    "vn_runtime/narrative_engine/vn_runtime_narrative_engine.gdc",
    "project.binary",
]
REQUIRED_PREFIXES = [("vn_runtime/licenses/OFL-", "a licença OFL de ao menos uma fonte"),
                     ("vn_runtime/presets/", "os presets")]


def list_pck(path: pathlib.Path) -> list[str]:
    """Caminhos (sem `res://`) dentro de um .pck do Godot 4 (formatos 2 a 4; o 4.7 grava o 4)."""
    with path.open("rb") as f:
        head = f.read(4)
        if head != MAGIC:
            raise SystemExit(f"{path}: não é um .pck do Godot (magic {head!r}); pacote embutido num executável não é aceito")
        fmt, _maj, _min, _pat = struct.unpack("<4I", f.read(16))
        if fmt not in (2, 3, 4):
            raise SystemExit(f"{path}: formato de .pck {fmt} não suportado pelo verificador")
        flags, _file_base = struct.unpack("<IQ", f.read(12))
        (dir_offset,) = struct.unpack("<Q", f.read(8))
        f.read(16 * 4)  # reservado
        if flags & PACK_DIR_ENCRYPTED:
            raise SystemExit(f"{path}: o diretório está criptografado; o pacote do Preview não deve ser")
        f.seek(dir_offset)
        (count,) = struct.unpack("<I", f.read(4))
        names = []
        for _ in range(count):
            (n,) = struct.unpack("<I", f.read(4))
            raw = f.read(n)
            f.read(8 + 8 + 16 + 4)  # offset, tamanho, md5, flags
            name = raw.rstrip(b"\0").decode("utf-8")
            if name.startswith("res://"):
                name = name[len("res://"):]
            names.append(name)
    return names


def check_names(label: str, names: list[str]) -> list[str]:
    errors = []
    low = [n.lower() for n in names]
    for n, ln in zip(names, low):
        for pat in FORBIDDEN:
            if fnmatch.fnmatch(ln, pat):
                errors.append(f"{label}: caminho que nunca entra num artefato: {n} (padrão {pat})")
                break
        else:
            if ln.endswith(MEDIA) and not ln.startswith(MEDIA_ALLOWED_PREFIXES):
                errors.append(f"{label}: mídia fora dos presets: {n}")
    present = set(names)
    for req in REQUIRED:
        if req not in present:
            errors.append(f"{label}: falta {req}")
    for prefix, what in REQUIRED_PREFIXES:
        if not any(n.startswith(prefix) for n in names):
            errors.append(f"{label}: faltam {what} ({prefix}…)")
    return errors


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pck", required=True, type=pathlib.Path, help="runtime-preview.pck")
    ap.add_argument("--web", required=True, type=pathlib.Path, help="pasta do export Web (index.html, .wasm, .js, .pck)")
    ap.add_argument("--out", type=pathlib.Path, help="grava a lista de arquivos de cada pacote")
    args = ap.parse_args()

    errors: list[str] = []
    listing: list[str] = []

    names = list_pck(args.pck)
    errors += check_names("runtime-preview.pck", names)
    listing += [f"runtime-preview.pck\t{n}" for n in sorted(names)]

    for name in ("index.html", "index.js", "index.wasm", "index.pck"):
        if not (args.web / name).is_file() or (args.web / name).stat().st_size == 0:
            errors.append(f"export Web: falta {name} em {args.web}")
    web_pck = args.web / "index.pck"
    if web_pck.is_file():
        wnames = list_pck(web_pck)
        errors += check_names("export Web (index.pck)", wnames)
        listing += [f"web/index.pck\t{n}" for n in sorted(wnames)]

    if args.out:
        args.out.write_text("\n".join(listing) + "\n", encoding="utf-8")
    print(f"runtime-preview.pck: {len(names)} arquivos; export Web: {len(listing) - len(names)} arquivos no .pck")
    for e in errors:
        print(f"::error title=Pacote do Preview::{e}")
    if errors:
        return 1
    print("Pacotes do Preview conferidos: sem caminhos proibidos, com licenças e código do Preview.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
