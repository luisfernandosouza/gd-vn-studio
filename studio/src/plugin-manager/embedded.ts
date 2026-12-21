import type { PluginManifest } from '@vnstudio/plugin-schema';
import type { DocumentStore } from '../document';
import { joinPath } from '../project-manager/fs';
import { formatJson } from '../project-manager/json';
import { PluginInstallError } from './errors';
import type { PluginManagerIo } from './io';
import { readLock, updateLock } from './lock';
import { embeddedIdFor } from './manage';
import { pluginsChanged } from './revision';
import { confirmTrust } from './trust';
import { lab } from '../document/label';

const NAME_RE = /^[a-z][a-z0-9_-]{1,63}$/;
const PUBLISHER_RE = /^[a-z][a-z0-9_-]{1,38}$/;
const NAMESPACE_RE = /^[a-z][a-z0-9_]{1,31}$/;
/** Godot fixado pelo runtime do v1 (Build System §2.1). */
const GODOT = '4.7.2';

export interface NewMinigameOptions {
  /** Nome curto da pasta e do plugin (`quiz`). */
  name: string;
  /** O padrão é `<jogo>.<nome>`. */
  id?: string;
  namespace?: string;
}

/** Namespaces reservados (Data Model §3) que um plugin do autor nunca pode usar. */
const RESERVED = new Set(['sys', 'story', 'global', 'chapter', 'scene', 'character', 'plugin', 'vnstudio', 'vn']);

export interface CreatedMinigame {
  id: string;
  namespace: string;
  /** Pasta relativa ao projeto (`plugins/quiz`). */
  folder: string;
  files: string[];
}

/**
 * "Novo minijogo deste projeto" (spec 09 §3.2): cria `plugins/<nome>/` no formato do projeto de
 * desenvolvimento (Plugin SDK §2.4) e registra o plugin embutido em `plugins.json` e no lock
 * (`embedded: true`, `trust: local`, sem `integrity`). Como o autor acabou de criar o código nesta máquina,
 * a confirmação de confiança já fica registrada; quem clonar o projeto em outra máquina confirma lá.
 */
export async function createEmbeddedMinigame(store: DocumentStore, io: PluginManagerIo, root: string, opts: NewMinigameOptions): Promise<CreatedMinigame> {
  const doc = store.getState().doc;
  const name = opts.name.trim();
  if (!NAME_RE.test(name)) {
    throw new PluginInstallError('invalid', 'Use um nome com letras minúsculas, números, - e _, de 2 a 64 caracteres, começando por letra.');
  }
  const id = opts.id ?? embeddedIdFor(doc, name);
  const [publisher, idName, ...extra] = id.split('.');
  if (!publisher || !idName || extra.length || !PUBLISHER_RE.test(publisher) || !NAME_RE.test(idName)) {
    throw new PluginInstallError('invalid', `O id ${id} não é válido. Use <jogo>.<nome>, como seaside_story.quiz.`);
  }
  const namespace = opts.namespace ?? name.replace(/-/g, '_');
  if (!NAMESPACE_RE.test(namespace) || RESERVED.has(namespace)) {
    throw new PluginInstallError('invalid', `O nome interno "${namespace}" não pode ser usado. Escolha outro (letras minúsculas, números e _).`);
  }
  if (id in doc.plugins) throw new PluginInstallError('invalid', `O plugin ${id} já está no projeto.`, id);
  const folder = `plugins/${name}`;
  if (await io.fs.exists(joinPath(root, folder))) throw new PluginInstallError('invalid', `A pasta ${folder} já existe no projeto.`);
  const lock = await readLock(io.fs, root);
  const clash = Object.entries(lock.plugins).find(([, e]) => e.namespace === namespace);
  if (clash) throw new PluginInstallError('invalid', `O nome interno "${namespace}" já é usado pelo plugin ${clash[0]}. Escolha outro.`);

  const manifest = {
    $schema: 'https://luisfernandosouza.github.io/gd-vn-studio/specs-v1.0.0/plugin.schema.json',
    manifest_version: 1,
    id,
    namespace,
    name,
    version: '0.1.0',
    description: `Minijogo ${name} deste projeto.`,
    default_locale: 'en',
    author: { name: publisher },
    license: 'MIT',
    sdk: { runtime: '^1.0.0' },
    compatibility: { studio: '^1.0.0', runtime: '^1.0.0', godot: '>=4.7.0 <5.0.0', data_model: '^1.0.0' },
    targets: ['runtime'],
    entrypoints: { runtime: `runtime/src/${namespace}_plugin.gd` },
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
  } as unknown as PluginManifest;

  const base = `vn_plugins/${namespace}`;
  const res = `res://${base}`;
  const files: Record<string, string> = {
    [`${base}/plugin.json`]: formatJson(manifest),
    [`${base}/README.md`]: `# ${name}\n\nMinijogo \`${id}\` deste projeto.\n\n## Permissões\n\n- \`ui.overlay\`: mostra a tela do minijogo sobre a história.\n\n## Desenvolvimento\n\n\`\`\`bash\nvnplugin doctor --fix   # restaura o addon vn_runtime_sdk/\nvnplugin godot open     # abre esta pasta no Godot fixado pelo projeto\nvnplugin validate\n\`\`\`\n`,
    [`${base}/CHANGELOG.md`]: '# Changelog\n\n## 0.1.0\n\n- Primeira versão.\n',
    [`${base}/runtime/src/${namespace}_plugin.gd`]: `# ${name}: entrypoint de runtime (Runtime SDK ^1.0.0).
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
`,
    'project.godot': `; Projeto Godot de desenvolvimento do plugin ${id} (Plugin SDK §2.4). Fora do pacote .vnplugin.\n; O addon vn_runtime_sdk/ não vai para o Git: rode \`vnplugin doctor --fix\`. F5 abre sandbox/sandbox.tscn.\n\nconfig_version=5\n\n[application]\n\nconfig/name="${name} (${id})"\nrun/main_scene="res://sandbox/sandbox.tscn"\nconfig/features=PackedStringArray("4.7")\n\n[display]\n\nwindow/size/viewport_width=1920\nwindow/size/viewport_height=1080\nwindow/stretch/mode="canvas_items"\nwindow/stretch/aspect="expand"\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\nrenderer/rendering_method.mobile="gl_compatibility"\n`,
    'sandbox/sandbox.tscn': `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://addons/vn_runtime_sdk/testing/vn_sandbox.gd" id="1_sandbox"]\n\n[node name="Sandbox" type="Control"]\nlayout_mode = 3\nanchors_preset = 15\nanchor_right = 1.0\nanchor_bottom = 1.0\nscript = ExtResource("1_sandbox")\nmanifest_path = "${res}/plugin.json"\nactivity_id = "play"\n`,
    '.vnplugin/godot.json': formatJson({ godot: GODOT }),
    '.gitignore': '.godot/\naddons/vn_runtime_sdk/\n*.vnplugin\n!.vnplugin/\n.vnplugin/local.json\n',
  };
  for (const [rel, content] of Object.entries(files)) await io.fs.writeText(joinPath(root, folder, rel), content);

  store.applyEdit(
    [{ op: 'add', path: `/plugins/${id}`, value: { version: '^0.1.0', source: `path:${folder}`, enabled: true, grants: { capabilities: [], variables: { read: [], write: [] }, scenes: [] }, config: {} } }],
    { label: lab('plugin_new_minigame', { name }), autoTest: true },
  );
  const entry = { version: '0.1.0', namespace, resolved: `path:${folder}`, enabled: true, trust: 'local' as const, requested_by: ['project'], dependencies: {}, embedded: true };
  await updateLock(io.fs, root, (plugins) => {
    plugins[id] = entry;
  });
  await confirmTrust(io.fs, root, id, entry, (io.now ?? (() => new Date().toISOString()))());
  await store.flush();
  pluginsChanged();
  return { id, namespace, folder, files: Object.keys(files).sort() };
}
