import type { LogicalDocument } from '../document';
import type { RevealTarget } from '../navigation/reveal';
import { stepNumbers } from '../scene-editor/flow';
import type { SceneNode } from '../scene-editor/nodes';
import type { FileIndex } from './files';

type Json = Record<string, unknown>;

/**
 * Traduz o "onde" de um diagnóstico do validador (`scenes/ch01/x.json#<passo>`, `chapters/<id>`,
 * `plugins.json/<plugin>`, `variables/<chave>`…) no ponto do documento que o editor deve mostrar.
 * Sempre devolve um alvo: o que não tem dono conhecido vira `{ kind: 'file' }`.
 */
export function locate(where: string, root: string, index: FileIndex, doc: LogicalDocument): RevealTarget {
  let w = where.replace(/\\/g, '/');
  const prefix = `${root.replace(/\/+$/, '')}/`;
  if (w.startsWith(prefix)) w = w.slice(prefix.length);
  const hash = w.indexOf('#');
  const base = hash < 0 ? w : w.slice(0, hash);
  const frag = hash < 0 ? undefined : w.slice(hash + 1) || undefined;

  const entity = index.byPath.get(base);
  if (entity) return fromEntity(entity.kind, entity.id, frag);

  const byId = /^(chapters|characters)\/([^/]+)$/.exec(base);
  if (byId) {
    const [, kind, id] = byId as unknown as [string, string, string];
    return kind === 'chapters' ? { kind: 'chapter', chapterId: id } : { kind: 'character', characterId: id };
  }
  const part = (name: string): string | undefined => (base.startsWith(`${name}/`) ? base.slice(name.length + 1) || undefined : undefined);

  if (base === 'plugins.json' || base === 'plugin-lock.json' || base.startsWith('plugins.json/') || base.endsWith('plugin-lock.local.json')) {
    return { kind: 'plugin', pluginId: part('plugins.json') };
  }
  if (base === 'variables.json') return { kind: 'variable' };
  const variable = part('variables');
  if (variable !== undefined) return { kind: 'variable', key: variable };
  if (base === 'assets.json') return { kind: 'asset', assetId: frag };
  const asset = part('assets.json');
  if (asset !== undefined) return { kind: 'asset', assetId: asset };
  if (base === 'project.json') return { kind: 'project' };
  const section = part('project.json');
  if (section !== undefined) return { kind: 'project', section: section.split('/')[0] };
  const themeFile = typeof doc.project.theme === 'string' ? doc.project.theme : 'theme.json';
  if (base === themeFile || base.startsWith(`${themeFile}/`) || base === 'theme.json') return { kind: 'theme' };
  if (base.startsWith('locales/')) return { kind: 'locale', lang: base.split('/')[1]?.replace(/\.json$/, '') ?? '' };
  // `<plugin>/…`: manifesto e código de um plugin (P0xx, W007, W009…)
  const head = base.split('/')[0] ?? '';
  if (Object.hasOwn(doc.plugins, head)) return { kind: 'plugin', pluginId: head };
  return { kind: 'file', path: where };
}

function fromEntity(kind: string, id: string, frag: string | undefined): RevealTarget {
  switch (kind) {
    case 'scenes':
      return { kind: 'scene', sceneId: id, ...(frag ? { nodeId: frag } : {}) };
    case 'chapters':
      return { kind: 'chapter', chapterId: id };
    case 'characters':
      return { kind: 'character', characterId: id };
    case 'ui':
      return { kind: 'ui', screenId: id, ...(frag ? { elementId: frag } : {}) };
    default:
      return { kind: 'set', setId: id, ...(frag ? { hotspotId: frag } : {}) };
  }
}

const quote = (s: string): string => `“${s}”`;
const text = (v: unknown, fallback: string): string => (typeof v === 'string' && v !== '' ? v : fallback);

/** O lugar em palavras, com títulos e nomes (Req §1 e §6): "o passo 3 da cena “Praia”". Começa em minúscula. */
export function describePlace(target: RevealTarget, doc: LogicalDocument): string {
  switch (target.kind) {
    case 'scene': {
      const scene = doc.scenes[target.sceneId] as Json | undefined;
      const name = quote(text(scene?.title, 'sem título'));
      if (!target.nodeId) return `a cena ${name}`;
      const nodes = Array.isArray(scene?.nodes) ? (scene.nodes as Json[]) : [];
      const at = stepNumbers(nodes as unknown as SceneNode[], scene?.start as string | undefined).get(target.nodeId);
      return at ? `o passo ${at} da cena ${name}` : `um passo da cena ${name}`;
    }
    case 'chapter':
      return `o capítulo ${quote(text((doc.chapters[target.chapterId] as Json | undefined)?.title, 'sem título'))}`;
    case 'character':
      return `o personagem ${quote(text((doc.characters[target.characterId] as Json | undefined)?.name, 'sem nome'))}`;
    case 'ui':
      return target.elementId ? `o elemento “${target.elementId}” da tela “${target.screenId}”` : `a tela “${target.screenId}”`;
    case 'set':
      return target.hotspotId ? `o objeto “${target.hotspotId}” do cenário “${target.setId}”` : `o cenário “${target.setId}”`;
    case 'variable':
      return target.key ? `a variável ${quote(target.key)}` : 'as variáveis do jogo';
    case 'asset':
      return target.assetId ? `o arquivo ${quote(target.assetId)}` : 'os arquivos do jogo';
    case 'plugin':
      return target.pluginId ? `o plugin ${quote(target.pluginId)}` : 'os plugins do jogo';
    case 'locale':
      return `as traduções (${target.lang})`;
    case 'theme':
      return 'o tema do jogo';
    case 'project':
      return 'as configurações do projeto';
    default:
      return `o arquivo ${quote(target.path)}`;
  }
}

/** Primeira letra em maiúscula, para quando o lugar abre a frase. */
export const sentenceCase = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

const CONTRACTIONS: Record<string, Record<string, string>> = {
  em: { a: 'na', o: 'no', as: 'nas', os: 'nos' },
  de: { a: 'da', o: 'do', as: 'das', os: 'dos' },
};

/**
 * Troca o "onde" técnico da mensagem do validador pelo lugar em palavras. O lugar abre a frase em
 * maiúscula ("O passo 3 da cena…") ou fica em minúscula no meio dela, com a contração que o português pede
 * ("Um passo na cena “Praia”").
 */
export function friendlyMessage(message: string, where: string, place: string): string {
  if (!where || !message.includes(where)) return message;
  let out = '';
  let rest = message;
  for (let at = rest.indexOf(where); at >= 0; at = rest.indexOf(where)) {
    const before = rest.slice(0, at);
    const article = /^(a|o|as|os) /.exec(place)?.[1];
    const prep = /(?:^|\s)(em|de) $/.exec(before)?.[1];
    if (at === 0 && out === '') out += sentenceCase(place);
    else if (prep && article) {
      out += before.slice(0, before.length - prep.length - 1) + CONTRACTIONS[prep]![article]! + ' ' + place.slice(article.length + 1);
    } else out += before + place;
    rest = rest.slice(at + where.length);
  }
  return out + rest;
}
