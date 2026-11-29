#!/usr/bin/env python3
"""Autoteste do verificador de pacotes do Preview (M4-09): monta .pck mínimos e confere o que ele aceita e recusa."""
import importlib.util
import pathlib
import struct
import sys
import tempfile

spec = importlib.util.spec_from_file_location("chk", pathlib.Path(__file__).with_name("check_preview_packages.py"))
chk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(chk)


def make_pck(path: pathlib.Path, names: list[str]) -> None:
    head = b"GDPC" + struct.pack("<4I", 4, 4, 7, 2) + struct.pack("<IQQ", 2, 0, 0) + b"\0" * 64
    body = b"".join(
        struct.pack("<I", len(n.encode()) + 1) + n.encode() + b"\0" + struct.pack("<QQ", 0, 0) + b"\0" * 16 + struct.pack("<I", 0)
        for n in ("res://" + n for n in names))
    dir_offset = len(head)
    head = head[:32] + struct.pack("<Q", dir_offset) + head[40:]
    path.write_bytes(head + struct.pack("<I", len(names)) + body)


GOOD = list(chk.REQUIRED) + ["vn_runtime/licenses/OFL-NotoSans.txt", "vn_runtime/presets/classic/theme.json",
                              "vn_runtime/presets/fonts/NotoSans.ttf"]


def errors(extra: list[str], drop: str = "") -> list[str]:
    with tempfile.TemporaryDirectory() as d:
        p = pathlib.Path(d) / "x.pck"
        make_pck(p, [n for n in GOOD if n != drop] + extra)
        return chk.check_names("t", chk.list_pck(p))


def main() -> int:
    bad = 0
    def expect(label: str, got: list[str], want: bool) -> None:
        nonlocal bad
        if bool(got) != want:
            bad += 1
            print(f"FALHOU {label}: {got}")
        else:
            print(f"ok     {label}")
    expect("pacote correto", errors([]), False)
    expect("tests/ recusado", errors(["tests/x.gd"]), True)
    expect("fixtures recusadas", errors(["tests/fixtures/a.json"]), True)
    expect("docs/ recusado", errors(["docs/specs/a.json"]), True)
    expect(".md recusado", errors(["vn_runtime/README.md"]), True)
    expect("spikes/ recusado", errors(["spikes/x/a.gd"]), True)
    expect("mídia fora dos presets", errors(["vn_runtime/x.png"]), True)
    expect("mídia dos presets", errors(["vn_runtime/presets/classic/bg.png"]), False)
    expect("falta o índice de licenças", errors([], "vn_runtime/licenses/index.json"), True)
    expect("falta o código do Preview", errors([], "vn_runtime/preview/vn_preview_session.gdc"), True)
    print(f"{'FALHOU' if bad else 'passaram'}: {bad} falha(s)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
