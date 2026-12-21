#!/usr/bin/env python3
"""Gera examples/fishing-plugin/ a partir do plugin oficial plugins/fishing/ (spec 09 §1 e §1.1, tarefa M3-08).

O plugin oficial vnstudio.fishing mora em plugins/fishing/vn_plugins/fishing/ (a fonte). O exemplo
das specs é uma cópia dessa pasta só com código e JSON, sem arte, para as specs, o validador e as
CIs que o usam continuarem sem depender do projeto Godot de desenvolvimento. O que fica de fora:

- arquivos de mídia (imagens, áudio, vídeo, fontes): as specs não distribuem arte (spec 09 §1.1);
- os caches do Godot (.import, .godot/) e do editor (node_modules/), e o editor/dist/ compilado, que só
  existe no pacote.

Só o conteúdo de vn_plugins/fishing/ entra: project.godot, sandbox/ e .vnplugin/ são do ambiente
de desenvolvimento e ficam fora do pacote (Plugin SDK §2.1). A comparação é byte a byte.

Uso:
  python3 tools/sync_fishing_example.py            # reescreve o exemplo
  python3 tools/sync_fishing_example.py --check    # só confere; sai com 1 se divergir
"""
import shutil, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent.parent.parent / "plugins" / "fishing" / "vn_plugins" / "fishing"
EXAMPLE = HERE.parent / "examples" / "fishing-plugin"
MEDIA = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tga", ".svg", ".psd", ".kra", ".xcf", ".exr", ".hdr",
         ".ogg", ".oga", ".mp3", ".wav", ".flac", ".opus", ".m4a", ".aac", ".mp4", ".webm", ".ogv", ".mov", ".avi",
         ".mkv", ".ttf", ".otf", ".woff", ".woff2"}
SKIP_DIRS = {".godot", "node_modules", "dist"}


def source_files():
    out = {}
    for p in sorted(SOURCE.rglob("*")):
        rel = p.relative_to(SOURCE)
        if not p.is_file() or SKIP_DIRS & set(rel.parts):
            continue
        if p.suffix.lower() in MEDIA or p.suffix == ".import":
            continue
        out[rel.as_posix()] = p
    return out


def example_files():
    return {p.relative_to(EXAMPLE).as_posix(): p for p in sorted(EXAMPLE.rglob("*")) if p.is_file()}


def diff(src, ex):
    problems = [f"falta no exemplo: {r}" for r in src if r not in ex]
    problems += [f"sobra no exemplo: {r}" for r in ex if r not in src]
    problems += [f"diverge: {r}" for r in src if r in ex and src[r].read_bytes() != ex[r].read_bytes()]
    return problems


def main(argv):
    if not SOURCE.is_dir():
        print(f"fonte não encontrada: {SOURCE}", file=sys.stderr)
        return 2
    src = source_files()
    if "--check" in argv:
        problems = diff(src, example_files() if EXAMPLE.is_dir() else {})
        for p in problems:
            print(p, file=sys.stderr)
        if problems:
            print("O exemplo diverge do plugin oficial. Rode `python3 docs/specs/tools/sync_fishing_example.py` e faça o commit.", file=sys.stderr)
            return 1
        print(f"exemplo igual a plugins/fishing/vn_plugins/fishing ({len(src)} arquivos)")
        return 0
    if EXAMPLE.is_dir():
        shutil.rmtree(EXAMPLE)
    for rel, p in src.items():
        dest = EXAMPLE / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(p, dest)
    print(f"{len(src)} arquivos copiados para {EXAMPLE}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
