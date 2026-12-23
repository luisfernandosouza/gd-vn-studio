#!/usr/bin/env python3
"""Põe o Runtime SDK em runtime/addons/ antes de exportar o runtime do Preview (PP §1.3).

Sem ele o pacote do Preview não carrega plugin nenhum: os scripts estendem classes do SDK (VNRuntimePlugin).
O vn_result.gd fica de fora porque o runtime já tem a própria VNResult.
"""
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "sdk" / "runtime" / "addons" / "vn_runtime_sdk"
TARGET = ROOT / "runtime" / "addons" / "vn_runtime_sdk"

shutil.rmtree(TARGET, ignore_errors=True)
shutil.copytree(SOURCE, TARGET, ignore=shutil.ignore_patterns("vn_result.gd*", "*.import"))
print(f"Runtime SDK em {TARGET.relative_to(ROOT)}")
