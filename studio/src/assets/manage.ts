import type { Command, DocumentStore, LogicalDocument, Operation } from '../document';
import { VNError, formatPointer } from '../document';
import { joinPath, type ProjectFs } from '../project-manager/fs';
import { t } from '../i18n';
import { lab } from '../document/label';
import { mediaCache } from '../media/cache';
import { assetsOf, type AssetRecord, type AssetType, gallerySectionOf } from './model';

/**
 * Gestão de um asset já importado (F4.1, #307): onde ele é usado, apagar, renomear o ID em todo o projeto,
 * trocar o arquivo e trocar o tipo. Tudo que mexe no documento é operação JSON Patch (um passo de undo);
 * o que mexe em arquivo (trocar o arquivo) não tem desfazer e a tela avisa.
 */

export const ASSET_ID_PATTERN = /^[a-z][a-z0-9_./-]{0,127}$/;

/** Seções do documento onde um asset pode ser citado. */
type Section = 'scenes' | 'characters' | 'assets' | 'project' | 'theme' | 'ui' | 'sets';

export interface AssetUsage {
  section: Section;
  /** JSON Pointer do valor que cita o asset. */
  pointer: string;
  /** Pedaço do documento a que o uso pertence (`scenes/praia`), para mostrar na lista. */
  owner: string;
}

// As regras abaixo são as do Content Validator (cli/src/validate/core.ts: ASSET_KEYS, ASSET_CTX, ASSET_SKIP e as
// checagens de nós, personagens, censored.replace_with e content_filter.placeholder). Só o que o validador trata como
// referência a asset conta como uso: um `id`, um `label` ou um `text` com o mesmo texto do ID NÃO é uso, e por isso
// nunca é reescrito ao renomear.
const ASSET_KEY_NAMES = new Set([
  'image', 'background', 'overlay', 'logo', 'icon', 'splash', 'button', 'button_hover', 'button_disabled', 'advance_indicator',
  'locked_image', 'music', 'click', 'hover', 'choice', 'dialogue', 'name', 'ui', 'font', 'cursor', 'locked_asset', 'asset',
]);
/** Subárvores em que toda string é asset (sons e fontes). */
const ASSET_CTX_KEYS = new Set(['sounds', 'fonts', 'fallbacks']);
/** Chaves cujo valor nunca é percorrido (condições, efeitos e textos). */
const ASSET_SKIP = new Set(['if', 'visible_if', 'enabled_if', 'effects', 'payload', 'value', 'options', 'text', 'label', 'tooltip']);

type Path = (string | number)[];

/** Percorre uma árvore de tema, tela, set ou projeto como o `assetRefs` do validador. */
function walkAssetRefs(value: unknown, path: Path, ctx: boolean, hit: (path: Path) => void, id: string): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => walkAssetRefs(v, [...path, i], ctx, hit, id));
    return;
  }
  if (!value || typeof value !== 'object') return;
  const o = value as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) {
    if (k === '$schema' || k === 'id' || k === 'description' || k === 'editor' || k.startsWith('_')) continue;
    const sub = ctx || ASSET_CTX_KEYS.has(k) || (k === 'image' && typeof v === 'object' && v !== null && !Array.isArray(v)) || (k === 'asset' && o.do === 'play_sfx');
    if (typeof v === 'string') {
      if ((sub || ASSET_KEY_NAMES.has(k)) && v === id) hit([...path, k]);
    } else if (!ASSET_SKIP.has(k)) walkAssetRefs(v, [...path, k], sub, hit, id);
  }
}

/**
 * Onde o asset é citado, pelas mesmas regras do validador: tema, telas e sets (chaves de asset), `project.endings`,
 * `project.build`, `content_filter.placeholder`, personagens (`expressions`, `voice.blip`), nós de cena
 * (`asset` e `voice`) e o `censored.replace_with` de outros assets.
 */
export function assetUsages(doc: LogicalDocument, id: string): AssetUsage[] {
  const out: AssetUsage[] = [];
  const add = (section: Section, path: Path, ownerDepth: number): void => void out.push({ section, pointer: formatPointer([section, ...path]), owner: [section, ...path.slice(0, ownerDepth)].join('/') });
  const entities = (section: 'scenes' | 'characters' | 'ui' | 'sets'): [string, Record<string, unknown>][] => Object.entries((doc as unknown as Record<string, Record<string, unknown>>)[section] ?? {}) as [string, Record<string, unknown>][];

  for (const [sid, scene] of entities('scenes')) {
    const nodes = ((scene as { nodes?: unknown }).nodes ?? []) as Record<string, unknown>[];
    nodes.forEach((n, i) => {
      for (const key of ['asset', 'voice']) if (n[key] === id) add('scenes', [sid, 'nodes', i, key], 1);
    });
  }
  for (const [cid, c] of entities('characters')) {
    const ch = c as { expressions?: Record<string, unknown>; voice?: { blip?: unknown } };
    for (const [expr, a] of Object.entries(ch.expressions ?? {})) if (a === id) add('characters', [cid, 'expressions', expr], 1);
    if (ch.voice?.blip === id) add('characters', [cid, 'voice', 'blip'], 1);
  }
  for (const [aid, rec] of Object.entries(assetsOf(doc))) if (aid !== id && rec.censored?.replace_with === id) add('assets', [aid, 'censored', 'replace_with'], 1);
  const project = (doc.project ?? {}) as Record<string, unknown>;
  const filter = project.content_filter as { placeholder?: unknown } | undefined;
  if (filter?.placeholder === id) add('project', ['content_filter', 'placeholder'], 1);
  for (const key of ['endings', 'build']) walkAssetRefs(project[key], [key], false, (p) => add('project', p, 1), id);
  walkAssetRefs(doc.theme, [], false, (p) => add('theme', p, 0), id);
  for (const [uid, screen] of entities('ui')) walkAssetRefs(screen, [uid], false, (p) => add('ui', p, 1), id);
  for (const [setId, set] of entities('sets')) walkAssetRefs(set, [setId], false, (p) => add('sets', p, 1), id);
  return out;
}

/** Usos agrupados por parte do projeto (`scenes/praia` → 3 usos). */
/** Onde o asset é usado, com o nome que o autor deu à cena ou ao personagem (#402). */
export function usageOwner(doc: LogicalDocument, owner: string): string {
  const [section, ...rest] = owner.split('/');
  const id = rest.join('/');
  const named = (list: Record<string, unknown>): string => {
    const e = list[id] as { title?: unknown; name?: unknown } | undefined;
    return [e?.title, e?.name].find((v): v is string => typeof v === 'string' && v !== '') ?? id;
  };
  switch (section) {
    case 'scenes':
      return t('studio/vars/use/scene', { title: named(doc.scenes) });
    case 'characters':
      return t('studio/vars/use/character', { title: named(doc.characters) });
    case 'ui':
      return t('studio/vars/use/ui', { title: id });
    case 'sets':
      return t('studio/vars/use/set', { title: id });
    case 'assets':
      return t('studio/assets/use/asset', { title: id });
    case 'theme':
      return t('studio/assets/use/theme');
    default:
      return t('studio/vars/use/project');
  }
}

export function groupUsages(usages: AssetUsage[]): { owner: string; count: number }[] {
  const map = new Map<string, number>();
  for (const u of usages) map.set(u.owner, (map.get(u.owner) ?? 0) + 1);
  return [...map].map(([owner, count]) => ({ owner, count })).sort((a, b) => (a.owner < b.owner ? -1 : 1));
}

const need = (doc: LogicalDocument, id: string): AssetRecord => {
  const a = assetsOf(doc)[id];
  if (!a) throw new VNError('NOT_FOUND', t('studio/assets/err_not_found', { id }));
  return a;
};
const assetPtr = (id: string, ...rest: string[]) => formatPointer(['assets', id, ...rest]);

/** Apaga o registro. O arquivo fica em `assets/` (desfazer volta o asset sem perder nada). Usos viram erro na validação. */
export const removeAsset: Command<{ id: string }> = {
  id: 'assets.remove',
  label: (a) => lab('asset_remove', { id: a.id }),
  build(doc, a) {
    need(doc, a.id);
    return [{ op: 'remove', path: assetPtr(a.id) }];
  },
};

export function validateNewId(doc: LogicalDocument, from: string, to: string): string | null {
  if (!ASSET_ID_PATTERN.test(to)) return t('studio/assets/err_id_pattern');
  if (to !== from && assetsOf(doc)[to]) return t('studio/assets/err_exists', { id: to });
  return null;
}

/** Operações que trocam `from` por `to` no registro e em todo valor que cita o asset. */
function renameOps(doc: LogicalDocument, from: string, to: string): Operation[] {
  const rec = need(doc, from);
  const ops: Operation[] = [];
  for (const u of assetUsages(doc, from)) ops.push({ op: 'replace', path: u.pointer, value: to });
  ops.push({ op: 'add', path: assetPtr(to), value: rec as never });
  ops.push({ op: 'remove', path: assetPtr(from) });
  return ops;
}

export const renameAssetId: Command<{ id: string; to: string }> = {
  id: 'assets.rename',
  label: (a) => lab('asset_rename', { id: a.id, to: a.to }),
  build(doc, a) {
    const bad = validateNewId(doc, a.id, a.to);
    if (bad) throw new VNError('INVALID_PATCH', bad);
    return a.to === a.id ? [] : renameOps(doc, a.id, a.to);
  },
};

// ---------------------------------------------------------------------------------------------
// Tipo
// ---------------------------------------------------------------------------------------------

const KIND: Record<AssetType, 'image' | 'audio' | 'font' | 'video' | 'other'> = {
  background: 'image',
  sprite: 'image',
  image: 'image',
  audio_music: 'audio',
  audio_sfx: 'audio',
  audio_voice: 'audio',
  font: 'font',
  video: 'video',
  other: 'other',
};
const PREFIX: Partial<Record<AssetType, string>> = { background: 'bg', sprite: 'char', image: 'img', audio_music: 'music', audio_sfx: 'sfx', audio_voice: 'voice', video: 'video', font: 'font', other: 'other' };

/** Tipos para os quais este asset pode virar: o mesmo tipo de arquivo (imagem↔imagem, áudio↔áudio). */
export const retypeOptions = (type: AssetType): AssetType[] => (Object.keys(KIND) as AssetType[]).filter((o) => o !== type && KIND[o] === KIND[type] && KIND[o] !== 'other');

/** ID com o prefixo do novo tipo (`sfx/waves` → `music/waves`), sem repetir um ID existente. */
export function idForType(doc: LogicalDocument, id: string, type: AssetType): string {
  const prefix = PREFIX[type];
  const slash = id.indexOf('/');
  const tail = slash >= 0 ? id.slice(slash + 1) : id;
  const base = `${prefix}/${tail}`;
  const taken = assetsOf(doc);
  if (base === id || !taken[base]) return base;
  for (let n = 2; ; n++) if (!taken[`${base}_${n}`]) return `${base}_${n}`;
}

export const retypeAsset: Command<{ id: string; type: AssetType; renameId?: boolean }> = {
  id: 'assets.retype',
  label: (a) => lab('asset_retype', { id: a.id, type: a.type }),
  build(doc, a) {
    const rec = need(doc, a.id);
    if (rec.type === a.type) return [];
    if (KIND[rec.type] !== KIND[a.type]) throw new VNError('INVALID_PATCH', t('studio/assets/err_retype_kind'));
    // quem usa este asset como substituto censurado exige o mesmo tipo (R024)
    for (const [oid, o] of Object.entries(assetsOf(doc))) {
      if (o.censored?.replace_with === a.id && o.type !== a.type) throw new VNError('INVALID_PATCH', t('studio/assets/err_retype_substitute', { id: oid }));
    }
    const ops: Operation[] = [{ op: 'replace', path: assetPtr(a.id, 'type'), value: a.type }];
    const drop = (key: string) => {
      if (key in rec) ops.push({ op: 'remove', path: assetPtr(a.id, key) });
    };
    if (a.type !== 'sprite') {
      drop('anchor');
      drop('scale');
    }
    if (gallerySectionOf(a.type) !== gallerySectionOf(rec.type)) {
      drop('gallery');
      drop('gallery_order');
    }
    if (rec.censored?.replace_with !== undefined) {
      const sub = assetsOf(doc)[rec.censored.replace_with];
      if (sub && sub.type !== a.type) drop('censored');
    }
    if (a.renameId) {
      const to = idForType(doc, a.id, a.type);
      if (to !== a.id) {
        // aplica o tipo no registro novo: renomeia depois das mudanças acima, sobre o estado resultante
        const renamed = renameOps(doc, a.id, to);
        const idx = renamed.findIndex((o) => o.op === 'add' && o.path === assetPtr(to));
        const value = { ...rec, type: a.type } as Record<string, unknown>;
        for (const k of ['anchor', 'scale'] as const) if (a.type !== 'sprite') delete value[k];
        if (gallerySectionOf(a.type) !== gallerySectionOf(rec.type)) {
          delete value.gallery;
          delete value.gallery_order;
        }
        if (rec.censored?.replace_with !== undefined) {
          const sub = assetsOf(doc)[rec.censored.replace_with];
          if (sub && sub.type !== a.type) delete value.censored;
        }
        renamed[idx] = { op: 'add', path: assetPtr(to), value: value as never };
        return renamed;
      }
    }
    return ops;
  },
};

// ---------------------------------------------------------------------------------------------
// Trocar o arquivo
// ---------------------------------------------------------------------------------------------

const extOf = (p: string): string => (p.includes('.') ? (p.split('.').pop() ?? '').toLowerCase() : '');
const KIND_EXT: Record<string, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'svg'],
  audio: ['ogg', 'wav', 'mp3'],
  font: ['ttf', 'otf'],
  video: ['ogv'],
};

/** O arquivo novo serve para o tipo do asset? Devolve a mensagem de erro, ou `null`. */
export function validateReplacement(type: AssetType, sourcePath: string): string | null {
  const allowed = KIND_EXT[KIND[type]];
  if (!allowed) return null;
  return allowed.includes(extOf(sourcePath)) ? null : t('studio/assets/err_replace_kind', { ext: extOf(sourcePath) || '?', formats: allowed.join(', ') });
}

/**
 * Troca o arquivo de um asset, mantendo o ID e os usos. Com a mesma extensão sobrescreve o arquivo; com outra
 * extensão grava o novo, atualiza o `path` (um passo de undo no documento) e apaga o antigo. Não tem desfazer
 * para o arquivo, e a tela avisa antes.
 */
export async function replaceAssetFile(fs: ProjectFs, root: string, store: DocumentStore, id: string, source: string): Promise<void> {
  const rec = need(store.getState().doc, id);
  const bad = validateReplacement(rec.type, source);
  if (bad) throw new VNError('INVALID_PATCH', bad);
  const sameExt = extOf(source) === extOf(rec.path);
  const oldFull = joinPath(root, 'assets', rec.path);
  const newPath = sameExt ? rec.path : `${rec.path.slice(0, rec.path.lastIndexOf('.') >= 0 ? rec.path.lastIndexOf('.') : rec.path.length)}.${extOf(source)}`;
  if (!sameExt) {
    const clash = Object.entries(assetsOf(store.getState().doc)).find(([oid, o]) => oid !== id && o.path.toLowerCase() === newPath.toLowerCase());
    if (clash || (await fs.exists(joinPath(root, 'assets', newPath)))) throw new VNError('INVALID_PATCH', t('studio/assets/err_path_taken', { path: newPath }));
  }
  try {
    await fs.copyFile(source, joinPath(root, 'assets', newPath));
  } catch (e) {
    throw new VNError('INVALID_PATCH', t('studio/assets/err_copy', { detail: e instanceof Error ? e.message : String(e) }));
  }
  if (!sameExt) {
    const ops: Operation[] = [{ op: 'replace', path: assetPtr(id, 'path'), value: newPath }];
    if ('hash' in rec) ops.push({ op: 'remove', path: assetPtr(id, 'hash') });
    store.applyEdit(ops, { label: lab('asset_replace', { id }), autoTest: true });
    await fs.removeFile(oldFull).catch(() => undefined);
    mediaCache.bump(rec.path);
  } else if ('hash' in rec) {
    store.applyEdit([{ op: 'remove', path: assetPtr(id, 'hash') }], { label: lab('asset_replace', { id }), autoTest: true });
  }
  mediaCache.bump(newPath);
}
