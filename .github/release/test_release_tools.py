#!/usr/bin/env python3
"""Autoteste de release_tools.py (tarefa M8-04): python .github/release/test_release_tools.py"""
import json
import pathlib
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import release_tools as rt  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[2]
INTEG = "sha256-" + "A" * 43 + "="
INTEG2 = "sha256-" + "B" * 43 + "="


class Tags(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(rt.parse_tag("studio-v1.2.0"), ("studio", None, "1.2.0"))
        self.assertEqual(rt.parse_tag("sdk-runtime-v1.0.0-rc.1"), ("sdk-runtime", None, "1.0.0-rc.1"))
        self.assertEqual(rt.parse_tag("plugin-fishing-v1.0.0"), ("plugin", "fishing", "1.0.0"))

    def test_rejects(self):
        for bad in ("v1.0.0", "studio-1.0.0", "plugin-v1.0.0", "plugin-Fishing-v1.0.0", "cli-v1.0", "foo-v1.0.0"):
            with self.assertRaises(rt.Fail, msg=bad):
                rt.parse_tag(bad)

    def test_version_must_match_manifest(self):
        with self.assertRaises(rt.Fail):
            rt.plan(ROOT, "plugin-fishing-v9.9.9", None, None)
        with self.assertRaises(rt.Fail):
            rt.plan(ROOT, "cli-v9.9.9", None, None)

    def test_dry_run_plans_every_component(self):
        for c in rt.all_components(ROOT):
            res = rt.plan(ROOT, None, c["component"], c["plugin"] or None)
            self.assertEqual(res["dry_run"], "true")
            self.assertTrue(res["tag"].endswith("-v" + res["version"]))
        self.assertIn({"component": "plugin", "plugin": "fishing"}, rt.all_components(ROOT))

    def test_real_tag_matching_manifest(self):
        v = rt.source_version(ROOT, "plugin", "fishing")
        res = rt.plan(ROOT, f"plugin-fishing-v{v}", None, None)
        self.assertEqual((res["component"], res["plugin"], res["dry_run"]), ("plugin", "fishing", "false"))
        # runtime não tem arquivo de versão: a tag manda
        self.assertEqual(rt.plan(ROOT, "runtime-v2.3.4", None, None)["version"], "2.3.4")


class Contents(unittest.TestCase):
    def test_product_blocks_forbidden(self):
        names = ["vn_runtime/licenses/index.json", "vn_runtime/presets/a.png", "vn_runtime/x.gd",
                 "tests/a.gd", "runtime/tests/fixtures/a.png", "docs/specs/x.json", "spikes/s.gd", "README.md", "vn_runtime/art.png"]
        errs = " ".join(rt.check_names("product", names))
        for bad in ("tests/a.gd", "runtime/tests/fixtures/a.png", "docs/specs/x.json", "spikes/s.gd", "README.md", "vn_runtime/art.png"):
            self.assertIn(bad, errs)
        self.assertNotIn("vn_runtime/presets/a.png", errs)

    def test_product_needs_licenses(self):
        self.assertTrue(rt.check_names("product", ["vn_runtime/x.gd"]))
        self.assertFalse(rt.check_names("product", ["vn_runtime/licenses/index.json", "vn_runtime/x.gd"]))

    def test_npm_allows_only_root_readme(self):
        self.assertFalse(rt.check_names("npm", ["package/package.json", "package/README.md", "package/dist/a.js"]))
        errs = rt.check_names("npm", ["package/package.json", "package/dist/NOTES.md", "package/dist/tests/a.js"])
        self.assertEqual(len(errs), 2)

    def test_addon(self):
        self.assertFalse(rt.check_names("addon", ["addons/vn_runtime_sdk/a.gd"]))
        self.assertTrue(rt.check_names("addon", ["addons/vn_runtime_sdk/tests/a.gd"]))
        self.assertTrue(rt.check_names("addon", ["addons/vn_runtime_sdk/README.md"]))

    def test_vnplugin(self):
        ok = ["plugin.json", "README.md", "CHANGELOG.md", "runtime/src/a.gd", "runtime/assets/a.png", "editor/src/index.ts"]
        self.assertFalse(rt.check_names("vnplugin", ok))
        errs = " ".join(rt.check_names("vnplugin", ok + ["project.godot", "addons/x/a.gd", "sandbox/s.tscn", "docs/guide.md", "a.png", "spikes/x"]))
        for bad in ("project.godot", "addons/x/a.gd", "sandbox/s.tscn", "docs/guide.md", "a.png", "spikes/x"):
            self.assertIn(bad, errs)
        self.assertTrue(rt.check_names("vnplugin", ["plugin.json"]))  # faltam README e CHANGELOG

    def test_list_zip(self):
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "x.vnplugin"
            with zipfile.ZipFile(p, "w") as z:
                z.writestr("plugin.json", "{}")
                z.writestr("runtime/", "")
            self.assertEqual(rt.list_archive(p), ["plugin.json"])
            with self.assertRaises(rt.Fail):
                rt.list_archive(pathlib.Path(d) / "a.msi")


class Catalog(unittest.TestCase):
    def doc(self):
        return {"catalog_version": 1, "plugins": []}

    def add(self, d, v="1.0.0", integ=INTEG):
        return rt.catalog_add(d, plugin_id="vnstudio.fishing", namespace="fishing", version=v, url=f"https://x/{v}", integrity=integ)

    def test_adds_and_is_idempotent(self):
        d = self.doc()
        self.assertTrue(self.add(d))
        self.assertFalse(self.add(d))
        e = d["plugins"][0]
        self.assertEqual(e["versions"][0], {"version": "1.0.0", "url": "https://x/1.0.0", "integrity": INTEG, "state": "published", "trust": "official"})

    def test_sorts_versions(self):
        d = self.doc()
        for v in ("1.10.0", "1.2.0", "1.0.0"):
            self.add(d, v)
        self.assertEqual([v["version"] for v in d["plugins"][0]["versions"]], ["1.0.0", "1.2.0", "1.10.0"])

    def test_refuses_rewrite_and_non_official(self):
        d = self.doc()
        self.add(d)
        with self.assertRaises(rt.Fail):
            self.add(d, integ=INTEG2)
        with self.assertRaises(rt.Fail):
            rt.catalog_add(d, plugin_id="acme.x", namespace="x", version="1.0.0", url="u", integrity=INTEG)
        with self.assertRaises(rt.Fail):
            rt.catalog_add(d, plugin_id="vnstudio.fishing", namespace="other", version="2.0.0", url="u", integrity=INTEG)
        with self.assertRaises(rt.Fail):
            self.add(d, "2.0.0", "sha256-curto")

    def test_keeps_revoked(self):
        d = self.doc()
        self.add(d)
        d["plugins"][0]["versions"][0]["revoked"] = {"reason": "x"}
        self.add(d, "1.1.0")
        self.assertIn("revoked", d["plugins"][0]["versions"][0])

    def test_real_catalog_loads(self):
        doc = json.loads((ROOT / "catalog/official.json").read_text(encoding="utf-8"))
        self.assertEqual(doc["catalog_version"], 1)


class Lock(unittest.TestCase):
    URL = "https://x/vnstudio.fishing-1.0.0.vnplugin"

    def lock(self, integ=None):
        return {"lock_version": 1, "plugins": {"vnstudio.fishing": {"version": "1.0.0", "resolved": self.URL, "integrity": integ or rt.PROVISIONAL_INTEGRITY}}}

    def cat(self, integ=INTEG, **extra):
        v = {"version": "1.0.0", "url": self.URL, "integrity": integ, "state": "published", "trust": "official", **extra}
        return {"catalog_version": 1, "plugins": [{"id": "vnstudio.fishing", "namespace": "fishing", "versions": [v]}]}

    def test_provisional_is_empty_file_hash(self):
        self.assertEqual(rt.PROVISIONAL_INTEGRITY, "sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=")

    def test_sets_provisional_and_is_idempotent(self):
        d = self.lock()
        self.assertTrue(rt.lock_set_integrity(d, plugin_id="vnstudio.fishing", integrity=INTEG))
        self.assertFalse(rt.lock_set_integrity(d, plugin_id="vnstudio.fishing", integrity=INTEG))
        self.assertEqual(d["plugins"]["vnstudio.fishing"]["integrity"], INTEG)

    def test_real_integrity_needs_replace(self):
        d = self.lock(INTEG)
        with self.assertRaises(rt.Fail):
            rt.lock_set_integrity(d, plugin_id="vnstudio.fishing", integrity=INTEG2)
        self.assertTrue(rt.lock_set_integrity(d, plugin_id="vnstudio.fishing", integrity=INTEG2, replace=True))

    def test_replace_can_move_the_version(self):
        d = self.lock(INTEG)
        self.assertTrue(rt.lock_set_integrity(d, plugin_id="vnstudio.fishing", integrity=INTEG2, replace=True, version="1.0.1"))
        e = d["plugins"]["vnstudio.fishing"]
        self.assertEqual((e["version"], e["resolved"], e["integrity"]), ("1.0.1", "https://x/vnstudio.fishing-1.0.1.vnplugin", INTEG2))

    def test_lock_rejects_bad_input(self):
        with self.assertRaises(rt.Fail):
            rt.lock_set_integrity(self.lock(), plugin_id="vnstudio.fishing", integrity="sha256-curto")
        with self.assertRaises(rt.Fail):
            rt.lock_set_integrity(self.lock(), plugin_id="vnstudio.other", integrity=INTEG)

    def test_verify_ok(self):
        self.assertEqual(rt.lock_verify(self.lock(INTEG), self.cat(), plugin_id="vnstudio.fishing"), INTEG)

    def test_verify_failures(self):
        for lock, cat in [
            (self.lock(), self.cat()),                                  # integrity provisório
            (self.lock(INTEG2), self.cat()),                            # hashes diferentes
            (self.lock(INTEG), self.cat(revoked={"reason": "x"})),      # revogada
            (self.lock(INTEG), self.cat(state="review")),
            (self.lock(INTEG), {"catalog_version": 1, "plugins": []}),  # fora do índice
        ]:
            with self.assertRaises(rt.Fail):
                rt.lock_verify(lock, cat, plugin_id="vnstudio.fishing")
        bad = self.lock(INTEG)
        bad["plugins"]["vnstudio.fishing"]["resolved"] = "https://outro"
        with self.assertRaises(rt.Fail):
            rt.lock_verify(bad, self.cat(), plugin_id="vnstudio.fishing")


class Updater(unittest.TestCase):
    def _dist(self, tmp, with_sig=True):
        d = pathlib.Path(tmp)
        for name in ("Visual Novel Studio_1.0.1_amd64.AppImage", "Visual Novel Studio_1.0.1_x64-setup.exe",
                     "Visual Novel Studio_1.0.1_x64_en-US.msi"):
            (d / name).write_bytes(b"x")
            if with_sig and not name.endswith(".msi"):
                (d / (name + ".sig")).write_text("SIG-" + name + "\n")
        return d

    def test_manifest_has_the_two_platforms_with_final_asset_names(self):
        with tempfile.TemporaryDirectory() as tmp:
            doc = rt.updater_manifest(self._dist(tmp), repo="o/r", tag="studio-v1.0.1", version="1.0.1", pub_date="2026-01-01T00:00:00Z")
        self.assertEqual(doc["version"], "1.0.1")
        self.assertEqual(set(doc["platforms"]), {"linux-x86_64", "windows-x86_64"})
        win = doc["platforms"]["windows-x86_64"]
        self.assertEqual(win["url"], "https://github.com/o/r/releases/download/studio-v1.0.1/Visual.Novel.Studio_1.0.1_x64-setup.exe")
        self.assertEqual(win["signature"], "SIG-Visual Novel Studio_1.0.1_x64-setup.exe")

    def test_manifest_fails_without_signature_or_platform(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(rt.Fail):
                rt.updater_manifest(self._dist(tmp, with_sig=False), repo="o/r", tag="studio-v1.0.1", version="1.0.1")
        with tempfile.TemporaryDirectory() as tmp:
            d = self._dist(tmp)
            (d / "Visual Novel Studio_1.0.1_x64-setup.exe").unlink()
            with self.assertRaises(rt.Fail):
                rt.updater_manifest(d, repo="o/r", tag="studio-v1.0.1", version="1.0.1")

    def test_config_points_to_the_fixed_release_and_needs_the_key(self):
        cfg = rt.updater_config(" KEY \n", "o/r")
        self.assertTrue(cfg["bundle"]["createUpdaterArtifacts"])
        self.assertEqual(cfg["plugins"]["updater"]["pubkey"], "KEY")
        self.assertEqual(cfg["plugins"]["updater"]["endpoints"], ["https://github.com/o/r/releases/download/studio-updater/latest.json"])
        with self.assertRaises(rt.Fail):
            rt.updater_config("  ", "o/r")


if __name__ == "__main__":
    unittest.main(verbosity=1)
