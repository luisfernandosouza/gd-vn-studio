import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { PluginManifest } from '@vnstudio/plugin-schema';
import { PINNED_GODOT } from './godot.js';
import { findSdkAddon, installAddon, sdkVersion } from './sdk.js';

export interface CreateOptions {
  /** Nome curto da pasta e do plugin (`quiz`). */
  name: string;
  /** `<publisher>.<nome>`; o padrão é `local.<nome>`. */
  id?: string;
  namespace?: string;
  /** `runtime`, `editor` ou os dois (o padrão é só `runtime`). */
  targets?: ('runtime' | 'editor')[];
  author?: string;
  license?: string;
  /** Pasta onde criar; o padrão é `<cwd>/<nome>` (ou `plugins/<nome>` com `embedded`). */
  dir?: string;
  /** Projeto de VN: cria em `plugins/<nome>/` e registra em `plugins.json` (spec 09 §3.2). */
  embedded?: string;
  sdkDir?: string;
  cwd?: string;
}

export interface Created {
  root: string;
  pluginDir: string;
  manifest: PluginManifest;
  files: string[];
}

const NAME_RE = /^[a-z][a-z0-9_-]{1,63}$/;
const PUBLISHER_RE = /^[a-z][a-z0-9_-]{1,38}$/;

export const pascal = (ns: string): string =>
  ns
    .split('_')
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w))
    .join('');

/** Gera o projeto de desenvolvimento do plugin (Plugin SDK §2.4, spec 09 §2). */
export async function createPlugin(o: CreateOptions): Promise<Created> {
  const cwd = o.cwd ?? process.cwd();
  if (!NAME_RE.test(o.name)) throw new Error(`nome inválido: ${o.name} (minúsculas, números, - e _, de 2 a 64 caracteres, começando por letra)`);
  const id = o.id ?? `local.${o.name}`;
  const [publisher, idName] = id.split('.');
  if (!publisher || !idName || id.split('.').length !== 2 || !PUBLISHER_RE.test(publisher) || !NAME_RE.test(idName)) {
    throw new Error(`id inválido: ${id} (esperado <publisher>.<nome>, como acme.quiz)`);
  }
  const namespace = o.namespace ?? o.name.replace(/-/g, '_');
  if (!/^[a-z][a-z0-9_]{1,31}$/.test(namespace)) throw new Error(`namespace inválido: ${namespace}`);
  const targets = o.targets?.length ? o.targets : ['runtime' as const];
  const hasRuntime = targets.includes('runtime');
  const hasEditor = targets.includes('editor');

  const embeddedDir = o.embedded ? resolve(cwd, o.embedded) : undefined;
  const root = o.dir ? resolve(cwd, o.dir) : embeddedDir ? join(embeddedDir, 'plugins', o.name) : join(cwd, o.name);
  if (await stat(join(root, 'project.godot')).catch(() => undefined)) throw new Error(`${root} já tem um projeto Godot`);
  if (embeddedDir && !(await stat(join(embeddedDir, 'project.json')).catch(() => undefined))) {
    throw new Error(`${embeddedDir} não é um projeto de VN (falta project.json)`);
  }

  const addon = await findSdkAddon(o.sdkDir);
  const sdkV = (await sdkVersion(addon)) ?? '1.0.0';
  const major = sdkV.split(/[.-]/)[0] ?? '1';
  const pluginDir = join(root, 'vn_plugins', namespace);
  const res = `res://vn_plugins/${namespace}`;
  const files: Record<string, string> = {};

  const manifest = {
    $schema: 'https://luisfernandosouza.github.io/gd-vn-studio/specs-v1.0.0/plugin.schema.json',
    manifest_version: 1,
    id,
    namespace,
    name: o.name,
    version: '0.1.0',
    description: `Plugin ${o.name}.`,
    default_locale: 'en',
    author: { name: o.author ?? publisher },
    license: o.license ?? 'MIT',
    sdk: { runtime: `^${major}.0.0`, ...(hasEditor ? { editor: '^1.0.0' } : {}) },
    compatibility: { studio: '^1.0.0', runtime: '^1.0.0', godot: '>=4.7.0 <5.0.0', data_model: '^1.0.0' },
    targets,
    entrypoints: { ...(hasRuntime ? { runtime: `runtime/src/${namespace}_plugin.gd` } : {}), ...(hasEditor ? { editor: 'editor/dist/index.js' } : {}) },
    ...(hasRuntime
      ? {
          capabilities: { runtime: ['ui.overlay'] },
          activities: [
            {
              id: 'play',
              name: 'Play',
              params_schema: { type: 'object', additionalProperties: false, properties: {} },
              outcomes: ['won', 'lost'],
              skippable: true,
              default_outcome: 'lost',
              outcome_labels: { won: 'Won', lost: 'Lost' },
            },
          ],
        }
      : {}),
  } as unknown as PluginManifest;
  files[`vn_plugins/${namespace}/plugin.json`] = `${JSON.stringify(manifest, null, 2)}\n`;
  files[`vn_plugins/${namespace}/README.md`] = `# ${o.name}\n\nPlugin \`${id}\` para o Visual Novel Studio.\n\n## Permissões\n\n${hasRuntime ? '- `ui.overlay`: mostra a tela do minijogo sobre a história.\n' : 'Nenhuma permissão de runtime.\n'}\n## Desenvolvimento\n\n\`\`\`bash\nvnplugin doctor --fix   # restaura o addon vn_runtime_sdk/\nvnplugin test           # testes de runtime (Godot headless)\nvnplugin validate\nvnplugin package\n\`\`\`\n`;
  files[`vn_plugins/${namespace}/LICENSE`] = `${o.license ?? 'MIT'}\n`;
  files[`vn_plugins/${namespace}/CHANGELOG.md`] = `# Changelog\n\n## 0.1.0\n\n- Primeira versão.\n`;
  if (hasRuntime) {
    files[`vn_plugins/${namespace}/runtime/src/${namespace}_plugin.gd`] = `# ${o.name}: entrypoint de runtime (Runtime SDK ^${major}.0.0).
extends VNRuntimePlugin

var _ctx: VNPluginContext


func _vn_init(ctx: VNPluginContext) -> void:
	_ctx = ctx


func _vn_start_activity(activity_id: StringName, _params: Dictionary, handle: VNActivityHandle) -> void:
	if activity_id != &"play":
		handle.fail("atividade desconhecida: %s" % activity_id)
		return
	# Troque por a sua tela (_ctx.ui.push_overlay) e complete com o resultado do jogador.
	handle.complete(&"won", {})
`;
    files[`vn_plugins/${namespace}/tests/runtime/test_${namespace}.gd`] = `# Testes de ${o.name}. Rodar com \`vnplugin test\` (Godot headless, relógio virtual, seed fixo).
extends VNPluginTest

const MANIFEST := "${res}/plugin.json"


func test_atividade_completa_com_won() -> void:
	var h := VNTestHarness.new(MANIFEST, {"seed": 42})
	var r := await h.run_activity(&"play", {})
	assert_eq(r.outcome, &"won")
`;
  }
  if (hasEditor) {
    files[`vn_plugins/${namespace}/editor/src/index.ts`] = `// ${o.name}: entrypoint de editor (Editor SDK ^1.0.0). Compile para editor/dist/index.js.\nexport {};\n`;
    files[`vn_plugins/${namespace}/editor/dist/index.js`] = `// gerado a partir de editor/src/index.ts\n`;
    files[`vn_plugins/${namespace}/tests/editor/.gitkeep`] = '';
  }
  files[`vn_plugins/${namespace}/docs/.gitkeep`] = '';

  files['project.godot'] = `; Projeto Godot de desenvolvimento do plugin ${id} (Plugin SDK §2.4). Fora do pacote .vnplugin.
; O addon vn_runtime_sdk/ não vai para o Git: rode \`vnplugin doctor --fix\`. F5 abre sandbox/sandbox.tscn.

config_version=5

[application]

config/name="${o.name} (${id})"
run/main_scene="res://sandbox/sandbox.tscn"
config/features=PackedStringArray("${PINNED_GODOT.split('.').slice(0, 2).join('.')}")

[display]

window/size/viewport_width=1920
window/size/viewport_height=1080
window/stretch/mode="canvas_items"
window/stretch/aspect="expand"

[rendering]

renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
`;
  files['sandbox/sandbox.tscn'] = `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://addons/vn_runtime_sdk/testing/vn_sandbox.gd" id="1_sandbox"]

[node name="Sandbox" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
script = ExtResource("1_sandbox")
manifest_path = "${res}/plugin.json"
${hasRuntime ? 'activity_id = "play"\n' : ''}`;
  files['.vnplugin/godot.json'] = `${JSON.stringify({ godot: PINNED_GODOT }, null, 2)}\n`;
  files['.gitignore'] = `.godot/\naddons/vn_runtime_sdk/\n*.vnplugin\n!.vnplugin/\n.vnplugin/local.json\nvn_plugins/*/editor/node_modules/\n`;

  const written: string[] = [];
  for (const [rel, content] of Object.entries(files)) {
    const file = join(root, ...rel.split('/'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
    written.push(rel);
  }
  await installAddon(addon, root);

  if (embeddedDir) await registerEmbedded(embeddedDir, id, relative(embeddedDir, root).split(sep).join('/'), manifest);
  return { root, pluginDir, manifest, files: written.sort() };
}

/**
 * Acrescenta o plugin embutido em `plugins.json` (spec 09 §3.2), sem permissões concedidas, e a entrada do
 * lock (`embedded: true`, sem `integrity`, como o Dependency Resolver grava). Não toca nos outros plugins,
 * então não precisa de rede.
 */
export async function registerEmbedded(projectDir: string, id: string, relPath: string, manifest: PluginManifest): Promise<void> {
  const file = join(projectDir, 'plugins.json');
  const cfg = JSON.parse((await readFile(file, 'utf8').catch(() => undefined)) ?? '{"plugins":{}}') as { plugins: Record<string, unknown> };
  if (cfg.plugins[id]) throw new Error(`${id} já está em plugins.json`);
  cfg.plugins[id] = {
    version: `^${manifest.version}`,
    source: `path:${relPath}`,
    enabled: true,
    grants: { capabilities: [], variables: { read: [], write: [] }, scenes: [] },
    config: {},
  };
  await writeFile(file, `${JSON.stringify(cfg, null, 2)}\n`);
  const lockFile = join(projectDir, 'plugin-lock.json');
  const lock = JSON.parse((await readFile(lockFile, 'utf8').catch(() => undefined)) ?? '{"lock_version":1,"plugins":{}}') as {
    plugins: Record<string, unknown>;
  };
  lock.plugins[id] = {
    version: manifest.version,
    namespace: manifest.namespace,
    resolved: `path:${relPath}`,
    enabled: true,
    trust: 'local',
    requested_by: ['project'],
    dependencies: {},
    embedded: true,
  };
  lock.plugins = Object.fromEntries(Object.entries(lock.plugins).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(lockFile, `${JSON.stringify(lock, null, 2)}\n`);
}
