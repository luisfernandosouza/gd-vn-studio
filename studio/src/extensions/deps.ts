/**
 * O que a doca entrega ao host das extensões e precisa do projeto em disco (Plugin SDK §10.3): assets sem
 * caminho do disco, validação contra schemas e o `config_schema` do plugin.
 */
import type { PluginManifest } from '@vnstudio/plugin-schema';
import type { AssetInfo, AssetType, ValidationIssue } from '../../../sdk/editor/src/types';
import { proposeType, TYPE_DIR } from '../assets/model';
import { VNError, type DocumentStore } from '../document';
import { lab } from '../document/label';
import type { PluginManagerIo } from '../plugin-manager/io';
import { joinPath } from '../project-manager/fs';
import { loadValidatorSpecs } from '../validation/specs';

/** Tamanho máximo de um asset vindo de uma extensão. */
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml',
  ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', ttf: 'font/ttf', otf: 'font/otf', ogv: 'video/ogg',
};

const extension = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

function dataUrl(bytes: Uint8Array, mime: string): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

/** `assets.json` é editável pela extensão: um caminho que saia de `assets/` não é lido. */
const insideAssets = (path: string): boolean => !path.startsWith('/') && !/[\\:\0]/.test(path) && !path.split('/').includes('..');

const family = (type: AssetType): string => (type === 'background' || type === 'sprite' || type === 'image' ? 'image' : type.startsWith('audio_') ? 'audio' : type);

/** Um import por vez por documento: dois juntos escolheriam o mesmo arquivo e o mesmo id. */
const queues = new WeakMap<DocumentStore, Promise<unknown>>();

const issuesOf = (list: { path: string; message: string }[]): ValidationIssue[] => list.map((i) => ({ path: i.path, message: i.message }));

export interface ProjectDeps {
  store: DocumentStore;
  io: PluginManagerIo;
  root: string;
  manifests: ReadonlyMap<string, PluginManifest>;
}

export function projectDeps({ store, io, root, manifests }: ProjectDeps) {
  async function importOne(file: { name: string; mime: string; bytes: ArrayBuffer }, opts: { id: string; type: string }): Promise<AssetInfo> {

    const refuse = (message: string): never => {
      throw new VNError('INVALID_PATCH', message);
    };
    const name = file.name;
    if (!name || name.startsWith('.') || /[/\\:\0]/.test(name)) refuse(`Nome de arquivo inválido: "${name}".`);
    if (file.bytes.byteLength > MAX_ASSET_BYTES) refuse('O arquivo passa de 50 MB.');
    const proposal = proposeType(name);
    if ('refused' in proposal) refuse(proposal.refused);
    const type = opts.type as AssetType;
    if (!Object.hasOwn(TYPE_DIR, type)) refuse(`Tipo de asset desconhecido: "${opts.type}".`);
    if (family(type) !== family((proposal as { type: AssetType }).type)) refuse(`O tipo "${type}" não combina com o arquivo "${name}".`);
    const assets = store.getState().doc.assets as Record<string, { path: string }>;
    if (Object.hasOwn(assets, opts.id)) refuse(`O asset "${opts.id}" já existe.`);
    const taken = new Set(Object.values(assets).map((a) => a.path.toLowerCase()));
    const dot = name.lastIndexOf('.');
    let path = `${TYPE_DIR[type]}/plugins/${name}`;
    for (let n = 2; taken.has(path.toLowerCase()) || (await io.fs.exists(joinPath(root, 'assets', path))); n++) {
      path = `${TYPE_DIR[type]}/plugins/${dot > 0 ? `${name.slice(0, dot)}_${n}${name.slice(dot)}` : `${name}_${n}`}`;
    }
    const record = { path, type };
    const { schemas } = await loadValidatorSpecs();
    if (schemas.check('common.schema.json#/$defs/AssetRef', opts.id as never).length) refuse(`ID de asset inválido: "${opts.id}".`);
    await io.bytes.writeBytes(joinPath(root, 'assets', path), new Uint8Array(file.bytes));
    store.applyEdit([{ op: 'add', path: `/assets/${opts.id.replace(/~/g, '~0').replace(/\//g, '~1')}`, value: record }], { label: lab('import_asset'), autoTest: true });
    return { id: opts.id, type };
  }

  return {
    /** `data:` em vez de um caminho: só leitura, e some com o iframe. */
    async assetUrl(assetId: string): Promise<string> {
      const asset = (store.getState().doc.assets as Record<string, { path: string }>)[assetId]!;
      if (!insideAssets(asset.path)) throw new VNError('INVALID_PATCH', `O asset "${assetId}" aponta para fora de assets/.`);
      const bytes = await io.bytes.readBytes(joinPath(root, 'assets', asset.path));
      return dataUrl(bytes, MIME[extension(asset.path)] ?? 'application/octet-stream');
    },

    importAsset(file: { name: string; mime: string; bytes: ArrayBuffer }, opts: { id: string; type: string }): Promise<AssetInfo> {
      const run = (queues.get(store) ?? Promise.resolve()).then(() => importOne(file, opts));
      queues.set(store, run.catch(() => undefined));
      return run;
    },

    /** `schemaRef`: um schema das specs (`scene.schema.json#/$defs/…`) ou um do próprio plugin. */
    async validate(pluginId: string, schemaRef: string, data: unknown): Promise<ValidationIssue[]> {
      const { schemas } = await loadValidatorSpecs();
      if (/^[a-z-]+\.schema\.json(#\/.*)?$/.test(schemaRef)) {
        try {
          return issuesOf(schemas.check(schemaRef, data as never));
        } catch {
          throw new VNError('NOT_FOUND', `Schema "${schemaRef}" não existe.`);
        }
      }
      const manifest = manifests.get(pluginId) as unknown as { config_schema?: unknown; activities?: Record<string, unknown>[] } | undefined;
      const activity = /^activities\/([^/]+)\/(params_schema|result_schema)$/.exec(schemaRef);
      const schema = schemaRef === 'config_schema' ? manifest?.config_schema : activity ? manifest?.activities?.find((a) => a.id === activity[1])?.[activity[2]!] : undefined;
      if (schema === undefined) throw new VNError('NOT_FOUND', `Schema "${schemaRef}" não existe.`);
      return issuesOf(schemas.checkAdhoc(schema as never, data as never));
    },

    async validateConfig(pluginId: string, value: unknown): Promise<ValidationIssue[]> {
      const schema = (manifests.get(pluginId) as { config_schema?: unknown } | undefined)?.config_schema;
      if (schema === undefined) return [];
      const { schemas } = await loadValidatorSpecs();
      return issuesOf(schemas.checkAdhoc(schema as never, value as never));
    },
  };
}
