import type { LogicalDocument, Command } from '../document';
import { VNError } from '../document';
import { t } from '../i18n';
import type { RevealTarget } from '../navigation/reveal';
import { lab } from '../document/label';
import { orderedScenes } from '../story/structure';

/**
 * Painel "Modo stream" (Req §11.2; Data Model §10.4): tudo o que o autor marcou como versão censurada,
 * em três níveis (asset, texto, passo), cada item com o alvo do "ir até lá". Só leitura do documento
 * lógico; a única escrita é "Tirar a marca" de um passo que não aceita `censor`.
 */
export type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export type MarkKind = 'asset' | 'text' | 'step';

export interface StreamMark {
  /** Estável entre renderizações (chave de lista). */
  key: string;
  kind: MarkKind;
  /** Onde está: nome do asset ou "Capítulo › Cena". */
  where: string;
  /** O que foi marcado, em palavras do autor. */
  what: string;
  /** O que acontece no modo stream. */
  effect: string;
  target: RevealTarget;
  /** Passo marcado num tipo que não aceita a marca: a marca é ignorada e o painel oferece tirá-la. */
  ignored?: { sceneId: string; nodeId: string };
}

/** Passos de apresentação que aceitam `censor` (Data Model §10.4): `audio` só ao tocar; `hide` e parar áudio nunca. */
export function canCensor(node: Json): boolean {
  const type = str(node.type);
  if (type === 'audio') return node.action === 'play';
  return type === 'line' || type === 'background' || type === 'show' || type === 'wait';
}

/** Nome do passo, o mesmo do editor de cenas (`studio/scene/node/<tipo>`). */
const stepName = (type: string): string => {
  const key = `studio/scene/node/${type}`;
  const name = t(key);
  return name === key ? type : name;
};
const clip = (s: string, n = 60): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface StreamMarks {
  assets: StreamMark[];
  texts: StreamMark[];
  steps: StreamMark[];
  total: number;
}

export function collectMarks(doc: LogicalDocument): StreamMarks {
  const assets: StreamMark[] = [];
  const texts: StreamMark[] = [];
  const steps: StreamMark[] = [];

  for (const [id, raw] of Object.entries(doc.assets ?? {})) {
    if (!isObj(raw) || !isObj(raw.censored)) continue;
    const c = raw.censored;
    const effect = c.hide === true ? t('studio/stream/effect_hidden') : c.replace_with !== undefined ? t('studio/stream/effect_replaced', { name: str(c.replace_with) }) : null;
    if (!effect) continue;
    assets.push({ key: `asset/${id}`, kind: 'asset', where: id, what: str(raw.type) || 'asset', effect, target: { kind: 'asset', assetId: id } });
  }

  const characterName = (id: unknown): string => {
    const c = doc.characters[str(id)];
    return c ? str(c.display_name) || str(c.name) : '';
  };
  const chapterTitle = (id: unknown): string => str(doc.chapters[str(id)]?.title);
  const scenes = orderedScenes(doc).map((s) => doc.scenes[s.id] as Record<string, unknown>);

  for (const scene of scenes) {
    const sid = str(scene.id);
    const where = [chapterTitle(scene.chapter), str(scene.title) || sid].filter(Boolean).join(' › ');
    for (const node of list(scene.nodes)) {
      const nid = str(node.id);
      const target: RevealTarget = { kind: 'scene', sceneId: sid, nodeId: nid };
      const text = (key: string, what: string, original: unknown, censored: unknown): void => {
        if (!str(censored).trim()) return;
        texts.push({ key: `text/${sid}/${nid}/${key}`, kind: 'text', where, what: `${what}: “${clip(str(original))}”`, effect: t('studio/stream/shows', { text: clip(str(censored)) }), target });
      };
      const type = str(node.type);
      if (type === 'line') text('line', characterName(node.speaker) || t('studio/stream/narration'), node.text, node.censored_text);
      else if (type === 'choice' || type === 'interact') {
        text('prompt', type === 'choice' ? t('studio/stream/prompt') : t('studio/stream/interact_prompt'), node.prompt, node.censored_prompt);
        for (const o of list(node.options)) text(`opt/${str(o.id)}`, t('studio/stream/option'), o.text, o.censored_text);
        for (const h of list(node.hotspots)) text(`hot/${str(h.id)}`, t('studio/stream/hotspot'), h.label, h.censored_label);
        if (isObj(node.exit)) text('exit', t('studio/stream/exit'), node.exit.label, node.exit.censored_label);
      } else if (type === 'audio') text('caption', t('studio/stream/caption'), node.caption, node.censored_caption);

      if (node.censor === 'skip' || node.censor === 'only') {
        const accepted = canCensor(node);
        steps.push({
          key: `step/${sid}/${nid}`,
          kind: 'step',
          where,
          what: `${stepName(type)}${type === 'line' ? `: “${clip(str(node.text), 40)}”` : ''}`,
          effect: !accepted ? t('studio/stream/ignored_effect') : node.censor === 'skip' ? t('studio/stream/only_uncensored') : t('studio/stream/only_censored'),
          target,
          ignored: accepted ? undefined : { sceneId: sid, nodeId: nid },
        });
      }
    }
  }
  return { assets, texts, steps, total: assets.length + texts.length + steps.length };
}

/** Tira a marca `censor` de um passo (ex.: o tipo do passo mudou depois de marcado). */
export const clearStepMark: Command<{ sceneId: string; nodeId: string }> = {
  id: 'stream.step.clear',
  label: lab('stream_clear_mark'),
  build(doc, { sceneId, nodeId }) {
    const nodes = list(doc.scenes[sceneId]?.nodes);
    const node = nodes.find((n) => n.id === nodeId);
    if (!doc.scenes[sceneId] || !node) throw new VNError('NOT_FOUND', `/scenes/${sceneId}/nodes/@${nodeId}: passo não existe.`);
    return node.censor === undefined ? [] : [{ op: 'remove', path: `/scenes/${sceneId}/nodes/@${nodeId}/censor` }];
  },
};

// ---------------------------------------------------------------------------------------------
// "Ver como modo stream": o que cada editor mostra com o interruptor ligado
// ---------------------------------------------------------------------------------------------

/** O texto do campo na vista: a versão censurada quando o interruptor está ligado e ela existe. */
export function viewText(on: boolean, original: unknown, censored: unknown): string {
  return on && str(censored).trim() ? str(censored) : str(original);
}

export type StepView = 'runs' | 'skipped';

/** `skip` só roda sem censura, `only` só com censura (Data Model §10.4). Passos que não aceitam a marca sempre rodam. */
export function stepView(on: boolean, node: Json): StepView {
  if (!canCensor(node)) return 'runs';
  if (node.censor === 'skip') return on ? 'skipped' : 'runs';
  if (node.censor === 'only') return on ? 'runs' : 'skipped';
  return 'runs';
}

export interface AssetView {
  /** O asset a mostrar; `null` quando o modo esconde. */
  id: string | null;
  /** Mudou em relação ao original. */
  changed: boolean;
}

export function viewAsset(doc: LogicalDocument, on: boolean, id: string): AssetView {
  const c = on && id ? (doc.assets?.[id] as Json | undefined)?.censored : undefined;
  if (isObj(c)) {
    if (c.hide === true) return { id: null, changed: true };
    if (typeof c.replace_with === 'string' && c.replace_with) return { id: c.replace_with, changed: true };
  }
  return { id, changed: false };
}

const sceneUse = new WeakMap<object, boolean>();
const CENSOR_KEYS = new Set(['censor', 'censored_text', 'censored_prompt', 'censored_label', 'censored_caption']);
const marked = (v: unknown): boolean => (Array.isArray(v) ? v.some(marked) : isObj(v) && Object.entries(v).some(([k, x]) => CENSOR_KEYS.has(k) || marked(x)));

/** O projeto usa o modo stream? Basta uma marca em qualquer cena ou asset. Cada cena só é lida de novo quando muda. */
export function usesStreamMode(doc: LogicalDocument): boolean {
  if (Object.values(doc.assets ?? {}).some((a) => isObj(a) && isObj(a.censored))) return true;
  return Object.values(doc.scenes).some((scene) => {
    let used = sceneUse.get(scene);
    if (used === undefined) {
      used = marked((scene as Json).nodes);
      sceneUse.set(scene, used);
    }
    return used;
  });
}
