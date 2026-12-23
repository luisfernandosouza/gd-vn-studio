#!/usr/bin/env python3
"""Ferramentas da CI de release (tarefa M8-04; spec 09 §1 e §1.2, Plugin SDK §13.2).

    release_tools.py plan --tag <tag> | --component <c> [--plugin <namespace>] [--root .]
    release_tools.py check --profile <perfil> <arquivo> [--out lista.txt]
    release_tools.py integrity <arquivo>
    release_tools.py catalog --file catalog/official.json --id … --namespace … --version … --url … --integrity …
    release_tools.py notes --tag <tag> --integrity-of <arquivo>…
    release_tools.py lock --file plugin-lock.json --id … --integrity … [--replace]
    release_tools.py verify-lock --lock plugin-lock.json --catalog official.json --id …
    release_tools.py updater-config --pubkey … --repo dono/repo --out tauri.updater.conf.json
    release_tools.py updater-manifest --dist dist --repo dono/repo --tag studio-vX.Y.Z --out dist/latest.json

`plan` traduz a tag no componente e confere a versão da tag com a do manifesto do componente.
`check` lista o conteúdo de um artefato (`.pck`, `.zip`, `.vnplugin`, `.tgz`) e falha com o que nunca entra num
artefato (spec 09 §1.2): `tests/`, `docs/`, `spikes/`, `.md` e mídia fora dos presets.
`catalog` acrescenta a versão ao índice oficial (decisão D11); repetir a mesma versão com o mesmo `integrity` não muda nada.
`lock` troca o `integrity` provisório (hash de arquivo vazio, spec 09 §3.1) do lock de um projeto pelo do pacote
publicado (tarefa M8-05); trocar um `integrity` que não é o provisório exige `--replace`.
`updater-config` escreve a configuração do atualizador do Studio (chave pública e endpoint); `updater-manifest` monta o
`latest.json` a partir dos pacotes assinados em `dist/` (auto-atualização do Studio, que só instala se o autor aceitar).
`verify-lock` confere que o lock e o índice oficial dizem o mesmo (versão, URL e `integrity`) e que a versão não foi revogada.
"""
from __future__ import annotations

import argparse
import base64
import fnmatch
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import sys
import tarfile
import zipfile

SEMVER = r"(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)"
TAG_RE = re.compile(rf"^(?:(studio|runtime|sdk-runtime|sdk-editor|cli|specs)|plugin-([a-z][a-z0-9_]*))-v{SEMVER}$")
COMPONENTS = ["studio", "runtime", "sdk-runtime", "sdk-editor", "cli", "specs", "plugin"]

# Spec 09 §1.2: o que nunca entra num artefato. `fnmatch` em minúsculas sobre o caminho.
FORBIDDEN = ["tests/*", "*/tests/*", "tests", "*/tests", "docs/*", "*/docs/*", "spikes/*", "*/spikes/*", "*.md",
             "*demo*", "*/fixtures/*", ".github/*", "catalog/*"]
MEDIA = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp", ".tga", ".ogg", ".oga", ".wav", ".mp3", ".flac",
         ".opus", ".m4a", ".aac", ".ogv", ".webm", ".mp4", ".mov", ".avi", ".mkv")
# Arquivos do ambiente de desenvolvimento do plugin (Plugin SDK §2.1): nunca vão no `.vnplugin`.
PLUGIN_DEV_FILES = ["project.godot", "override.cfg", ".godot/*", "addons/*", "sandbox/*", ".vnplugin/*", "*.import",
                    "*/node_modules/*", "node_modules/*"]


class Fail(Exception):
    pass


def sri(data: bytes) -> str:
    return "sha256-" + base64.b64encode(hashlib.sha256(data).digest()).decode()


# ---------------------------------------------------------------- plan

def source_version(root: pathlib.Path, component: str, plugin: str | None) -> str | None:
    """Versão declarada no componente, ou `None` quando ele não tem arquivo de versão (a tag é a fonte)."""
    def js(p: str) -> str:
        return json.loads((root / p).read_text(encoding="utf-8"))["version"]
    if component == "studio":
        return js("studio/src-tauri/tauri.conf.json")
    if component == "sdk-editor":
        return js("sdk/editor/package.json")
    if component == "cli":
        return js("cli/package.json")
    if component == "plugin":
        return js(f"plugins/{plugin}/vn_plugins/{plugin}/plugin.json")
    if component == "specs":
        schema = json.loads((root / "docs/specs/schemas/common.schema.json").read_text(encoding="utf-8"))
        m = re.search(rf"/specs-v{SEMVER}/", schema["$id"])
        if not m:
            raise Fail(f"docs/specs/schemas/common.schema.json: $id sem specs-v<versão>: {schema['$id']}")
        return m.group(1)
    return None  # runtime e sdk-runtime


def parse_tag(tag: str) -> tuple[str, str | None, str]:
    m = TAG_RE.match(tag)
    if not m:
        raise Fail(f"tag fora do padrão: {tag} (esperado studio-v, runtime-v, sdk-runtime-v, sdk-editor-v, cli-v, "
                   f"specs-v ou plugin-<namespace>-v seguido de SemVer)")
    if m.group(2):
        return "plugin", m.group(2), m.group(3)
    return m.group(1), None, m.group(3)


def plan(root: pathlib.Path, tag: str | None, component: str | None, plugin: str | None) -> dict[str, str]:
    dry = tag is None
    if tag:
        component, plugin, version = parse_tag(tag)
    else:
        if component not in COMPONENTS:
            raise Fail(f"componente desconhecido: {component}")
        if component == "plugin" and not plugin:
            raise Fail("--plugin é obrigatório para o componente plugin")
        version = source_version(root, component, plugin) or "0.0.0"
    declared = source_version(root, component, plugin)
    if declared is not None and declared != version:
        raise Fail(f"a tag pede a versão {version}, mas o manifesto de {component}{'/' + plugin if plugin else ''} declara {declared}; "
                   f"corrija a versão no commit marcado")
    if not tag:
        tag = f"plugin-{plugin}-v{version}" if component == "plugin" else f"{component}-v{version}"
    return {"component": component, "plugin": plugin or "", "version": version, "tag": tag,
            "dry_run": "true" if dry else "false"}


def all_components(root: pathlib.Path) -> list[dict[str, str]]:
    """Matriz da simulação: cada componente e cada plugin oficial (`plugins/<ns>/vn_plugins/<ns>/plugin.json`)."""
    out = [{"component": c, "plugin": ""} for c in COMPONENTS if c != "plugin"]
    for pj in sorted((root / "plugins").glob("*/vn_plugins/*/plugin.json")):
        out.append({"component": "plugin", "plugin": pj.parent.name})
    return out


# ---------------------------------------------------------------- check

def _list_pck(path: pathlib.Path) -> list[str]:
    here = pathlib.Path(__file__).resolve()
    mod_path = here.parents[2] / "runtime/tests/package/check_preview_packages.py"
    spec = importlib.util.spec_from_file_location("check_preview_packages", mod_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    try:
        return mod.list_pck(path)
    except SystemExit as e:  # o verificador sai com mensagem; aqui vira falha comum
        raise Fail(str(e))


def list_archive(path: pathlib.Path) -> list[str]:
    """Caminhos de arquivos (sem diretórios) de um `.pck`, `.zip`/`.vnplugin` ou `.tgz`/`.tar`."""
    suffix = path.suffix.lower()
    if suffix == ".pck":
        return _list_pck(path)
    if suffix in (".zip", ".vnplugin"):
        with zipfile.ZipFile(path) as z:
            return [i.filename for i in z.infolist() if not i.is_dir()]
    if suffix in (".tgz", ".gz", ".tar"):
        with tarfile.open(path) as t:
            return [m.name for m in t.getmembers() if m.isfile()]
    raise Fail(f"{path.name}: formato não inspecionável ({suffix}); o artefato precisa de um conferidor próprio antes de ser publicado")


def _match(name: str, patterns: list[str]) -> str | None:
    low = name.lower()
    return next((p for p in patterns if fnmatch.fnmatch(low, p)), None)


def check_names(profile: str, names: list[str]) -> list[str]:
    """Erros de um perfil. Perfis: product (templates e `.pck`), addon, npm, vnplugin, specs."""
    errors: list[str] = []
    if profile == "specs":
        if "schemas/common.schema.json" not in names:
            errors.append("falta schemas/common.schema.json")
        return errors
    media_prefixes: tuple[str, ...] = ()
    allowed_md: tuple[str, ...] = ()
    forbidden = FORBIDDEN
    if profile == "product":
        media_prefixes = ("vn_runtime/presets/",)
    elif profile == "npm":
        names = [re.sub(r"^package/", "", n) for n in names]
        allowed_md = ("README.md",)  # o npm sempre inclui o README da raiz do pacote
        if "package.json" not in names:
            errors.append("falta package.json")
    elif profile == "addon":
        pass
    elif profile == "vnplugin":
        # SDK §2.1: README.md e CHANGELOG.md na raiz; assets originais em runtime/; `tests/` e `docs/` do próprio plugin
        # são tratados na decisão registrada no PR (conflito entre SDK §2.1 e spec 09 §1.2).
        allowed_md = ("README.md", "CHANGELOG.md")
        media_prefixes = ("runtime/",)
        forbidden = ["spikes/*", "*/spikes/*", "*demo*", ".github/*", "catalog/*"] + PLUGIN_DEV_FILES
        if "plugin.json" not in names:
            errors.append("falta plugin.json na raiz do pacote")
        for need in ("README.md", "CHANGELOG.md"):
            if need not in names:
                errors.append(f"falta {need} (Plugin SDK §2.1)")
    else:
        raise Fail(f"perfil desconhecido: {profile}")
    for n in names:
        if n in allowed_md:
            continue
        pat = _match(n, forbidden)
        if pat:
            errors.append(f"caminho que nunca entra num artefato: {n} (padrão {pat})")
        elif profile == "vnplugin" and n.lower().endswith(".md"):
            errors.append(f"`.md` fora de README.md e CHANGELOG.md: {n}")
        elif n.lower().endswith(MEDIA) and not n.lower().startswith(media_prefixes):
            errors.append(f"mídia fora dos presets: {n}")
    if profile == "product":
        if not any(n.startswith("vn_runtime/licenses/") for n in names):
            errors.append("faltam as licenças em vn_runtime/licenses/")
    return errors


# ---------------------------------------------------------------- catalog

def _vkey(v: str) -> tuple:
    core, _, pre = v.partition("-")
    return tuple(int(x) for x in core.split(".")), pre == "", pre


def catalog_add(doc: dict, *, plugin_id: str, namespace: str, version: str, url: str, integrity: str, trust: str = "official") -> bool:
    """Acrescenta a versão. Devolve `False` se já estava igual. Falha se a versão existe com outro `integrity`."""
    if not plugin_id.startswith("vnstudio."):
        raise Fail(f"no v1 só plugins oficiais (vnstudio.*) entram no índice oficial (D11): {plugin_id}")
    if not re.fullmatch(r"sha256-[A-Za-z0-9+/]{43}=", integrity):
        raise Fail(f"integrity inválido: {integrity}")
    if doc.get("catalog_version") != 1:
        raise Fail("catalog_version desconhecida")
    entry = next((p for p in doc["plugins"] if p["id"] == plugin_id), None)
    if entry is None:
        entry = {"id": plugin_id, "namespace": namespace, "versions": []}
        doc["plugins"].append(entry)
        doc["plugins"].sort(key=lambda p: p["id"])
    elif entry["namespace"] != namespace:
        raise Fail(f"{plugin_id}: o namespace {namespace} difere do reservado no índice ({entry['namespace']})")
    old = next((v for v in entry["versions"] if v["version"] == version), None)
    if old:
        if old["integrity"] != integrity:
            raise Fail(f"{plugin_id} {version} já está no índice com outro integrity; versões publicadas não são reescritas")
        return False
    entry["versions"].append({"version": version, "url": url, "integrity": integrity, "state": "published", "trust": trust})
    entry["versions"].sort(key=lambda v: _vkey(v["version"]))
    return True


# ---------------------------------------------------------------- lock

# sha256 de um arquivo vazio: o `integrity` provisório do lock da demo até a primeira Release (spec 09 §3.1).
PROVISIONAL_INTEGRITY = sri(b"")
INTEGRITY_RE = re.compile(r"sha256-[A-Za-z0-9+/]{43}=")


def lock_set_integrity(doc: dict, *, plugin_id: str, integrity: str, replace: bool = False, version: str | None = None) -> bool:
    """Grava o `integrity` do plugin no lock. `False` se já estava igual. Só troca o provisório, salvo `replace`.

    `version` troca também a versão travada e a URL: o ensaio da demo usa o pacote do pull request, que pode ser mais novo."""
    if not INTEGRITY_RE.fullmatch(integrity):
        raise Fail(f"integrity inválido: {integrity}")
    entry = doc.get("plugins", {}).get(plugin_id)
    if entry is None:
        raise Fail(f"{plugin_id} não está no lock")
    old = entry.get("integrity")
    moved = version is not None and version != entry.get("version")
    if old == integrity and not moved:
        return False
    if old and old != PROVISIONAL_INTEGRITY and not replace:
        raise Fail(f"{plugin_id} já tem um integrity real no lock ({old}); use --replace para trocá-lo")
    if moved:
        entry["resolved"] = str(entry.get("resolved", "")).replace(f"v{entry['version']}/", f"v{version}/").replace(f"-{entry['version']}.vnplugin", f"-{version}.vnplugin")
        entry["version"] = version
    entry["integrity"] = integrity
    return True


def lock_verify(lock: dict, catalog: dict, *, plugin_id: str) -> str:
    """Confere o lock contra o índice oficial. Devolve o `integrity` comum ou levanta `Fail` com o que diverge."""
    entry = lock.get("plugins", {}).get(plugin_id)
    if entry is None:
        raise Fail(f"{plugin_id} não está no lock")
    cat = next((p for p in catalog.get("plugins", []) if p["id"] == plugin_id), None)
    ver = next((v for v in (cat or {}).get("versions", []) if v["version"] == entry["version"]), None)
    if ver is None:
        raise Fail(f"o índice oficial não tem {plugin_id} {entry['version']}")
    problems = []
    if ver.get("revoked"):
        problems.append(f"a versão está revogada no índice ({ver['revoked'].get('reason', '')})")
    if ver.get("state") != "published":
        problems.append(f"estado no índice: {ver.get('state')}")
    if entry.get("resolved") != ver["url"]:
        problems.append(f"resolved do lock ({entry.get('resolved')}) difere da URL do índice ({ver['url']})")
    if entry.get("integrity") == PROVISIONAL_INTEGRITY:
        problems.append("o integrity do lock ainda é o provisório (hash de arquivo vazio)")
    elif entry.get("integrity") != ver["integrity"]:
        problems.append(f"integrity do lock ({entry.get('integrity')}) difere do do índice ({ver['integrity']})")
    if problems:
        raise Fail(f"{plugin_id} {entry['version']}: " + "; ".join(problems))
    return ver["integrity"]


# ---------------------------------------------------------------- cli
# ---------------------------------------------------------------- atualizador do Studio

UPDATER_RELEASE_TAG = "studio-updater"
# Padrão dos pacotes assinados do Tauri 2 → plataforma do `latest.json` (sem macOS: o build do Mac saiu da CI).
UPDATER_PLATFORMS = [
    ("linux-x86_64", re.compile(r"\.AppImage$")),
    ("windows-x86_64", re.compile(r"-setup\.exe$")),
]


def updater_endpoint(repo: str) -> str:
    """O `latest.json` mora numa Release fixa: `releases/latest` pode ser a de outro componente (cli, runtime...)."""
    return f"https://github.com/{repo}/releases/download/{UPDATER_RELEASE_TAG}/latest.json"


def updater_config(pubkey: str, repo: str) -> dict:
    pubkey = pubkey.strip()
    if not pubkey:
        raise Fail("falta a chave pública do atualizador (variável TAURI_UPDATER_PUBKEY)")
    return {
        "bundle": {"createUpdaterArtifacts": True},
        "plugins": {"updater": {"pubkey": pubkey, "endpoints": [updater_endpoint(repo)], "windows": {"installMode": "passive"}}},
    }


def asset_name(name: str) -> str:
    """O GitHub troca espaços por pontos no nome do arquivo da Release; o `latest.json` precisa do nome final."""
    return name.replace(" ", ".")


def updater_manifest(dist: pathlib.Path, *, repo: str, tag: str, version: str, notes: str = "",
                     pub_date: str | None = None) -> dict:
    import datetime
    platforms: dict[str, dict[str, str]] = {}
    for key, pattern in UPDATER_PLATFORMS:
        found = sorted(p for p in dist.iterdir() if pattern.search(p.name) and not p.name.endswith(".sig"))
        if not found:
            raise Fail(f"sem pacote do atualizador para {key} em {dist}")
        pkg = found[0]
        sig = dist / (pkg.name + ".sig")
        if not sig.is_file():
            raise Fail(f"{pkg.name} sem assinatura ({sig.name}); falta TAURI_SIGNING_PRIVATE_KEY no build?")
        platforms[key] = {
            "signature": sig.read_text(encoding="utf-8").strip(),
            "url": f"https://github.com/{repo}/releases/download/{tag}/{asset_name(pkg.name)}",
        }
    return {
        "version": version,
        "notes": notes,
        "pub_date": pub_date or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("plan")
    p.add_argument("--tag")
    p.add_argument("--component")
    p.add_argument("--plugin")
    p.add_argument("--root", default=".", type=pathlib.Path)
    p.add_argument("--matrix", action="store_true", help="imprime a matriz da simulação (todos os componentes)")
    c = sub.add_parser("check")
    c.add_argument("--profile", required=True)
    c.add_argument("archive", type=pathlib.Path)
    c.add_argument("--out", type=pathlib.Path)
    i = sub.add_parser("integrity")
    i.add_argument("file", type=pathlib.Path)
    k = sub.add_parser("catalog")
    k.add_argument("--file", required=True, type=pathlib.Path)
    for a in ("id", "namespace", "version", "url", "integrity"):
        k.add_argument(f"--{a}", required=True)
    lk = sub.add_parser("lock")
    lk.add_argument("--file", required=True, type=pathlib.Path)
    lk.add_argument("--id", required=True)
    lk.add_argument("--integrity", required=True)
    lk.add_argument("--replace", action="store_true")
    lk.add_argument("--version")
    vl = sub.add_parser("verify-lock")
    vl.add_argument("--lock", required=True, type=pathlib.Path)
    vl.add_argument("--catalog", required=True, type=pathlib.Path)
    vl.add_argument("--id", required=True)
    uc = sub.add_parser("updater-config")
    uc.add_argument("--pubkey", required=True)
    uc.add_argument("--repo", required=True)
    uc.add_argument("--out", required=True, type=pathlib.Path)
    um = sub.add_parser("updater-manifest")
    um.add_argument("--dist", required=True, type=pathlib.Path)
    um.add_argument("--repo", required=True)
    um.add_argument("--tag", required=True)
    um.add_argument("--notes", default="")
    um.add_argument("--out", required=True, type=pathlib.Path)
    args = ap.parse_args(argv)

    try:
        if args.cmd == "plan":
            if args.matrix:
                print(json.dumps({"include": all_components(args.root)}))
                return 0
            res = plan(args.root, args.tag, args.component, args.plugin)
            for key, val in res.items():
                print(f"{key}={val}")
            return 0
        if args.cmd == "integrity":
            print(sri(args.file.read_bytes()))
            return 0
        if args.cmd == "check":
            names = list_archive(args.archive)
            errors = check_names(args.profile, names)
            if args.out:
                args.out.write_text("\n".join(sorted(names)) + "\n", encoding="utf-8")
            print(f"{args.archive.name}: {len(names)} arquivos")
            for n in sorted(names):
                print(f"  {n}")
            for e in errors:
                print(f"::error title=Conteúdo do artefato::{args.archive.name}: {e}")
            if errors:
                return 1
            print(f"{args.archive.name} conferido (perfil {args.profile}).")
            return 0
        if args.cmd == "catalog":
            doc = json.loads(args.file.read_text(encoding="utf-8"))
            changed = catalog_add(doc, plugin_id=args.id, namespace=args.namespace, version=args.version, url=args.url, integrity=args.integrity)
            if changed:
                args.file.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            print("changed=" + ("true" if changed else "false"))
            return 0
        if args.cmd == "lock":
            doc = json.loads(args.file.read_text(encoding="utf-8"))
            changed = lock_set_integrity(doc, plugin_id=args.id, integrity=args.integrity, replace=args.replace, version=args.version)
            if changed:
                args.file.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            print("changed=" + ("true" if changed else "false"))
            return 0
        if args.cmd == "verify-lock":
            lock = json.loads(args.lock.read_text(encoding="utf-8"))
            cat = json.loads(args.catalog.read_text(encoding="utf-8"))
            print("integrity=" + lock_verify(lock, cat, plugin_id=args.id))
            return 0
        if args.cmd == "updater-config":
            args.out.write_text(json.dumps(updater_config(args.pubkey, args.repo), indent=2) + "\n", encoding="utf-8")
            return 0
        if args.cmd == "updater-manifest":
            _, _, version = parse_tag(args.tag)
            doc = updater_manifest(args.dist, repo=args.repo, tag=args.tag, version=version, notes=args.notes)
            args.out.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            print(f"{args.out}: {version} para {', '.join(doc['platforms'])}")
            return 0
    except Fail as e:
        print(f"::error title=Release::{e}")
        return 1
    return 2


if __name__ == "__main__":
    sys.exit(main())
