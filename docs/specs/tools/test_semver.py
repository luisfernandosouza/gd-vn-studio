#!/usr/bin/env python3
"""Confere as faixas SemVer de validate.py contra conformance/semver/cases.json (a mesma tabela da CLI e do runtime)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from validate import readable_range, satisfies  # noqa: E402

table = json.loads((Path(__file__).parent.parent / "conformance" / "semver" / "cases.json").read_text(encoding="utf-8"))
fails = 0
for case in table["cases"]:
    got = [v for v in table["versions"] if satisfies(v, case["range"])]
    if got != case["matches"] or readable_range(case["range"]) != case["valid"]:
        print(f"FALHOU  {case['range']!r}: {got} {readable_range(case['range'])}, esperado {case['matches']} {case['valid']}")
        fails += 1
print(f"{len(table['cases']) - fails}/{len(table['cases'])} faixas SemVer conferem.")
sys.exit(1 if fails else 0)
