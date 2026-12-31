import type { Command, Label, LogicalDocument, Operation } from '../document';
import { applyPatch, deepEqual, VNError, withTests } from '../document';
import type { Json } from './model';

/**
 * O cenário na mesma área de edição das telas (UI Spec §9): as camadas e as áreas clicáveis viram itens de uma tela que
 * só existe na memória. Os comandos das telas valem para ela, e o resultado é gravado de volta em `sets/<id>.json`.
 */
export const SET_SCREEN = '$set';
/** Camada e área clicável podem ter o mesmo id no arquivo: aqui a área ganha este prefixo. */
const SPOT = 'spot:';
export const spotKey = (id: string): string => SPOT + id;
export const isSpotKey = (id: string): boolean => id.startsWith(SPOT);
export const spotId = (key: string): string => key.slice(SPOT.length);

export function setAsScreen(set: Json): Json {
  const layers = ((set.layers ?? []) as Json[]).map((l) => ({ ...l, type: 'layer' }));
  const spots = ((set.hotspots ?? []) as Json[]).map((h) => ({ ...h, id: spotKey(String(h.id)), type: 'hotspot' }));
  return { id: SET_SCREEN, kind: 'custom', elements: [...layers, ...spots] };
}

/** O documento com o cenário no lugar de uma tela. */
export const docWithSet = (doc: LogicalDocument, setId: string): LogicalDocument => ({ ...doc, ui: { ...doc.ui, [SET_SCREEN]: setAsScreen(doc.sets[setId] ?? {}) } });

const pick = (o: Json, ...keys: string[]): Json => Object.fromEntries(Object.entries(o).filter(([k, v]) => keys.includes(k) && v !== undefined));
const without = (o: Json, ...keys: string[]): Json => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

/** O que uma área de tela e uma de cenário têm em comum: as ações ficam de fora, porque no cenário só valem as cosméticas. */
const SPOT_FIELDS = ['area', 'label', 'cursor', 'highlight', 'editor'];
const IMAGE_FIELDS = ['id', 'asset', 'position', 'pivot', 'z', 'editor'];

/** O item como camada ou área do cenário; `null` se um cenário não tem esse tipo de item. */
export function forSet(e: Json): Json | null {
  if (e.type === 'layer' || isSpotKey(String(e.id))) return e;
  if (e.type === 'image') return { position: [0.5, 0.5], ...pick(e, ...IMAGE_FIELDS), type: 'layer' };
  return e.type === 'hotspot' ? { ...pick(e, ...SPOT_FIELDS), id: spotKey(String(e.id)), type: 'hotspot' } : null;
}
/** O item de um cenário como item de tela. */
export function forScreen(e: Json): Json {
  if (e.type === 'layer') return { position: [0.5, 0.5], ...pick(e, ...IMAGE_FIELDS), type: 'image' };
  return isSpotKey(String(e.id)) ? { ...pick(e, ...SPOT_FIELDS), id: spotId(String(e.id)), type: 'hotspot', actions: [] } : e;
}

function fromScreen(screen: Json): { layers: Json[]; hotspots: Json[] } {
  const items = (screen.elements ?? []) as Json[];
  return {
    layers: items.filter((e) => e.type === 'layer').map((e) => without(e, 'type')),
    hotspots: items.filter((e) => e.type === 'hotspot').map((e) => ({ ...without(e, 'type', 'z'), id: spotId(String(e.id)) })),
  };
}

/** Um comando de tela aplicado ao cenário `setId`. */
export const onSet = <A,>(command: Command<A>, setId: string): Command<A> => ({
  ...command,
  label: (a) => withoutPrefix(typeof command.label === 'function' ? command.label(a) : command.label),
  build(doc, args) {
    const set = doc.sets[setId];
    if (!set) throw new VNError('NOT_FOUND', `/sets/${setId}: cenário não existe.`);
    const virtual = docWithSet(doc, setId);
    const ops = command.build(virtual, args);
    if (!ops.length) return [];
    const after = applyPatch(virtual, withTests(virtual, ops)).doc as LogicalDocument;
    const { layers, hotspots } = fromScreen(after.ui[SET_SCREEN]!);
    if (!layers.length) throw new VNError('VALIDATION_FAILED', 'Um cenário precisa de ao menos uma camada.');
    const orphan = hotspots.find((h) => typeof (h.area as Json | undefined)?.layer === 'string' && !layers.some((l) => l.id === (h.area as Json).layer));
    if (orphan) throw new VNError('VALIDATION_FAILED', `A camada é a área do hotspot ${String(orphan.id)}.`);
    return [...listOps(`/sets/${setId}/layers`, set.layers as Json[], layers), ...listOps(`/sets/${setId}/hotspots`, set.hotspots as Json[] | undefined, hotspots)];
  },
});

/** O histórico mostra o id do arquivo, sem o prefixo que só existe na memória. */
const withoutPrefix = (label: Label): Label => (typeof label === 'string' ? label : { ...label, params: Object.fromEntries(Object.entries(label.params ?? {}).map(([k, v]) => [k, typeof v === 'string' && isSpotKey(v) ? spotId(v) : v])) });

/** Só os campos que mudaram; a lista inteira quando entrou, saiu ou mudou de ordem algum item. */
function listOps(path: string, old: Json[] | undefined, next: Json[]): Operation[] {
  if (!next.length) return old ? (old.length ? [{ op: 'remove', path }] : []) : [];
  if (!old) return [{ op: 'add', path, value: next as never }];
  if (old.length !== next.length || old.some((e, i) => e.id !== next[i]!.id)) return [{ op: 'replace', path, value: next as never }];
  return next.flatMap((e, i) => {
    const before = old[i]!;
    const at = `${path}/@${String(e.id)}`;
    return [...new Set([...Object.keys(before), ...Object.keys(e)])].flatMap((k): Operation[] => {
      if (!(k in e)) return [{ op: 'remove', path: `${at}/${k}` }];
      if (!(k in before)) return [{ op: 'add', path: `${at}/${k}`, value: e[k] as never }];
      return deepEqual(before[k] as never, e[k] as never) ? [] : [{ op: 'replace', path: `${at}/${k}`, value: e[k] as never }];
    });
  });
}
