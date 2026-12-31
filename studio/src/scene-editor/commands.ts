import type { Command, DocumentStore, LogicalDocument, Operation } from '../document';
import { VNError } from '../document';
import { followingNode, handlePath, type Handle } from './graph';
import { PLAY_ONLY_FIELDS } from './inspector-spec';
import { planMoveNode, planPlaceNode, type PlaceNodeArgs } from './move';
import { createNode, TERMINAL_TYPES, type Json, type NodeType, type SceneNode } from './nodes';
import { fieldLab, lab } from '../document/label';

/**
 * Comandos do editor de cenas (M6-05). Cada um devolve operações JSON Patch sobre o documento lógico
 * (M6-02), então cada ação do autor é um passo de undo e passa pelo mesmo caminho dos plugins e do
 * salvamento contínuo. Os nós são endereçados por `@<id>`, não por índice (Plugin SDK §10.4.1).
 */
export const sceneNodes = (doc: LogicalDocument, sceneId: string): SceneNode[] => {
  const scene = doc.scenes[sceneId];
  if (!scene) throw new VNError('NOT_FOUND', `/scenes/${sceneId}: cena não existe.`);
  return (scene.nodes ?? []) as SceneNode[];
};

const nodeBase = (sceneId: string, nodeId: string): string => `/scenes/${sceneId}/nodes/@${nodeId}`;
const findNode = (doc: LogicalDocument, sceneId: string, nodeId: string): { node: SceneNode; index: number } => {
  const nodes = sceneNodes(doc, sceneId);
  const index = nodes.findIndex((n) => n.id === nodeId);
  if (index < 0) throw new VNError('NOT_FOUND', `/scenes/${sceneId}/nodes/@${nodeId}: nó não existe.`);
  return { node: nodes[index] as SceneNode, index };
};

export interface CreateSceneArgs {
  id: string;
  chapter: string | null;
  title: string;
  /** Id do nó inicial (uma fala vazia, porque a cena precisa de ao menos um nó). */
  firstNodeId: string;
}

export const createScene: Command<CreateSceneArgs> = {
  id: 'scene.create',
  label: lab('create_scene'),
  build: (_doc, a) => [{ op: 'add', path: `/scenes/${a.id}`, value: { id: a.id, chapter: a.chapter, title: a.title, nodes: [createNode('line', a.firstNodeId)] } }],
};

export interface AddNodeArgs {
  sceneId: string;
  type: NodeType;
  id: string;
  /** Depois de qual nó inserir; ausente = no fim da cena. */
  afterId?: string;
  /** Com `afterId` ausente: entra antes do "Fim da cena" que fecha a lista, em vez de depois dele (botão "Adicionar passo"). */
  beforeFinalEnd?: boolean;
  /** Id do primeiro item de Escolha, Desvio ou Interação: com ele o nó nasce válido (o schema exige ao menos um item). */
  itemId?: string;
  /** Com `itemId` num Desvio sem passo seguinte: id do "Fim da cena" criado logo depois dele e alvo do primeiro caso. */
  companionId?: string;
  /** Campos a mesclar no nó novo (usado ao recriar ou colar nós). */
  fields?: Json;
}

/**
 * Insere um nó. Se o nó anterior tinha `next` explícito, o novo entra no meio do fluxo (`anterior.next`
 * passa a ser o novo, e o novo herda o destino antigo), para a inserção nunca pular nenhum nó.
 */
export const addNode: Command<AddNodeArgs> = {
  id: 'scene.node.add',
  label: lab('add_node'),
  build(doc, a) {
    const nodes = sceneNodes(doc, a.sceneId);
    const ops: Operation[] = [];
    let afterId = a.afterId;
    // O primeiro caso de um Desvio precisa de destino, e nunca pode apontar para trás nem para o próprio Desvio (laço infinito).
    // Aponta para o passo que vem depois do ponto de inserção; só se não houver nenhum (cena vazia ou fim da lista sem "Fim
    // da cena") cria junto um "Fim da cena", no mesmo passo de desfazer.
    const last = nodes[nodes.length - 1];
    const followingId =
      afterId !== undefined ? nodes[nodes.findIndex((n) => n.id === afterId) + 1]?.id : a.beforeFinalEnd && last?.type === 'end' ? last.id : undefined;
    const born = a.itemId !== undefined && a.type === 'branch';
    const needsCompanion = born && followingId === undefined;
    if (needsCompanion && !a.companionId) throw new VNError('VALIDATION_FAILED', 'Um Desvio novo no fim da cena precisa do id do "Fim da cena" que o acompanha.');
    const node: SceneNode = { ...createNode(a.type, a.id, a.itemId ? { itemId: a.itemId, target: followingId ?? a.companionId ?? a.id } : undefined), ...a.fields };
    const companion: SceneNode | null = needsCompanion ? createNode('end', a.companionId as string) : null;
    /** Insere o nó (e o companheiro logo depois) antes de `path`. */
    const place = (path: string): void => {
      ops.push({ op: 'add', path, value: node });
      if (companion) ops.push({ op: 'add', path, value: companion });
    };
    if (afterId === undefined) {
      if (a.beforeFinalEnd && last?.type === 'end') {
        const before = nodes[nodes.length - 2];
        if (before) afterId = before.id;
        else {
          place(`/scenes/${a.sceneId}/nodes/@${last.id}`);
          return ops;
        }
      } else {
        place(`/scenes/${a.sceneId}/nodes/-`);
        return ops;
      }
    }
    const { node: prev, index } = findNode(doc, a.sceneId, afterId);
    const following = nodes[index + 1];
    const explicit = typeof prev.next === 'string' ? prev.next : undefined;
    if (explicit && !TERMINAL_TYPES.has(prev.type)) {
      node.next ??= explicit;
      ops.push({ op: 'replace', path: `${nodeBase(a.sceneId, prev.id)}/next`, value: a.id });
    }
    place(following ? `/scenes/${a.sceneId}/nodes/@${following.id}` : `/scenes/${a.sceneId}/nodes/-`);
    return ops;
  },
};

export interface NodeRef {
  sceneId: string;
  nodeId: string;
}

const REF_KEYS = ['next', 'goto', 'else', 'on_fail', 'on_error'] as const;

/** Tira as referências ao nó removido, redirecionando-as para o nó que o seguia no fluxo. */
function retarget(value: unknown, removed: string, successor: string | undefined, path: string, ops: Operation[]): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => retarget(v, removed, successor, `${path}/${i}`, ops));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [k, v] of Object.entries(value)) {
    const p = `${path}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`;
    if (v === removed && ((REF_KEYS as readonly string[]).includes(k) || path.includes('/outcomes'))) {
      if (successor) ops.push({ op: 'replace', path: p, value: successor });
      else if (k === 'goto' && ((value as Json).type === 'jump' || /\/cases\/\d+$/.test(path))) throw new VNError('VALIDATION_FAILED', 'Este nó é o destino de um desvio e não tem nó seguinte para assumir o lugar.');
      else ops.push({ op: 'remove', path: p });
    } else retarget(v, removed, successor, p, ops);
  }
}

export const removeNode: Command<NodeRef> = {
  id: 'scene.node.remove',
  label: lab('remove_node'),
  build(doc, { sceneId, nodeId }) {
    const nodes = sceneNodes(doc, sceneId);
    const { node, index } = findNode(doc, sceneId, nodeId);
    if (nodes.length === 1) throw new VNError('VALIDATION_FAILED', 'Uma cena precisa de ao menos um nó.');
    const successor = TERMINAL_TYPES.has(node.type) ? undefined : followingNode(nodes, index)?.id;
    const ops: Operation[] = [];
    nodes.forEach((other, i) => {
      if (other.id === nodeId) return;
      const base = `/scenes/${sceneId}/nodes/${i}`;
      retarget(other, nodeId, successor, base, ops);
      // o nó que seguia para este pelo array passa a seguir para o sucessor explícito dele
      if (i === index - 1 && !TERMINAL_TYPES.has(other.type) && !other.next && node.next) ops.push({ op: 'add', path: `${base}/next`, value: node.next });
    });
    const scene = doc.scenes[sceneId] as Json;
    if (scene.start === nodeId) ops.push(successor ? { op: 'replace', path: `/scenes/${sceneId}/start`, value: successor } : { op: 'remove', path: `/scenes/${sceneId}/start` });
    // índices dos `retarget` valem antes da remoção; a remoção vai por último
    ops.push({ op: 'remove', path: nodeBase(sceneId, nodeId) });
    return ops;
  },
};

/** Move um passo no array preservando as ligações dos outros passos (regra D3, `move.ts`). */
export const moveNode: Command<NodeRef & { toIndex: number }> = {
  id: 'scene.node.move',
  label: lab('move_node'),
  build(doc, args) {
    sceneNodes(doc, args.sceneId);
    return planMoveNode(doc, args).ops;
  },
};

/** Encaixa um passo depois de outro na ordem do Roteiro (arrastar). */
export const placeNode: Command<PlaceNodeArgs> = {
  id: 'scene.node.place',
  label: lab('move_node'),
  build: (doc, args) => planPlaceNode(doc, args).ops,
};

export interface SetFieldArgs extends NodeRef {
  /** Caminho dentro do nó, ex.: `/text`, `/options/@abc/text`. */
  path: string;
  /** `undefined` apaga o campo. */
  value: unknown;
}

function exists(root: unknown, path: string): boolean {
  let cur: unknown = root;
  for (const seg of path.split('/').slice(1)) {
    if (Array.isArray(cur)) cur = seg.startsWith('@') ? cur.find((v) => (v as Json)?.id === seg.slice(1)) : cur[Number(seg)];
    else if (cur && typeof cur === 'object') cur = (cur as Json)[seg.replace(/~1/g, '/').replace(/~0/g, '~')];
    else return false;
    if (cur === undefined) return false;
  }
  return true;
}

/** Operações que criam os objetos intermediários que faltam (`/transition` antes de `/transition/kind`). */
function missingParents(root: unknown, path: string, base: string): Operation[] {
  const segs = path.split('/').slice(1);
  const ops: Operation[] = [];
  for (let i = 1; i < segs.length; i++) {
    const prefix = `/${segs.slice(0, i).join('/')}`;
    if (!exists(root, prefix)) ops.push({ op: 'add', path: `${base}${prefix}`, value: {} });
  }
  return ops;
}

export const setField: Command<SetFieldArgs> = {
  id: 'scene.node.set',
  label: ({ path }) => fieldLab(path, 'edit_node'),
  build(doc, { sceneId, nodeId, path, value }) {
    const { node } = findNode(doc, sceneId, nodeId);
    const full = `${nodeBase(sceneId, nodeId)}${path}`;
    const present = exists(node, path);
    if (value === undefined) return present ? [{ op: 'remove', path: full }] : [];
    // Som que passa de tocar para parar: os campos que o inspetor deixa de mostrar saem junto. Um `censor` esquecido ali
    // é erro de validação (R023), e o asset seguiria contando como usado.
    const leftovers: Operation[] =
      node.type === 'audio' && path === '/action' && value === 'stop'
        ? PLAY_ONLY_FIELDS.filter((p) => exists(node, p)).map((p) => ({ op: 'remove', path: `${nodeBase(sceneId, nodeId)}${p}` }))
        : [];
    return [...missingParents(node, path, nodeBase(sceneId, nodeId)), { op: present ? 'replace' : 'add', path: full, value }, ...leftovers];
  },
};

export interface SetSceneFieldArgs {
  sceneId: string;
  /** Caminho dentro da cena, ex.: `/title`, `/scheduling/priority`. */
  path: string;
  value: unknown;
}

/** Edita um campo da própria cena (título, agendamento, nó inicial…); `undefined` apaga. */
export const setSceneField: Command<SetSceneFieldArgs> = {
  id: 'scene.set',
  label: ({ path }) => fieldLab(path, 'edit_scene'),
  build(doc, { sceneId, path, value }) {
    const scene = doc.scenes[sceneId];
    if (!scene) throw new VNError('NOT_FOUND', `/scenes/${sceneId}: cena não existe.`);
    const full = `/scenes/${sceneId}${path}`;
    const present = exists(scene, path);
    if (value === undefined) return present ? [{ op: 'remove', path: full }] : [];
    return [...missingParents(scene, path, `/scenes/${sceneId}`), { op: present ? 'replace' : 'add', path: full, value }];
  },
};

/** Troca a origem do cenário: `asset` e `set` são excludentes (`oneOf` no schema do nó `background`). */
export const setBackgroundSource: Command<NodeRef & { source: 'asset' | 'set'; value: string }> = {
  id: 'scene.node.background.source',
  label: lab('change_background'),
  build(doc, { sceneId, nodeId, source, value }) {
    const { node } = findNode(doc, sceneId, nodeId);
    const other = source === 'asset' ? 'set' : 'asset';
    const base = nodeBase(sceneId, nodeId);
    const ops: Operation[] = [];
    if (node[other] !== undefined) ops.push({ op: 'remove', path: `${base}/${other}` });
    ops.push({ op: node[source] !== undefined ? 'replace' : 'add', path: `${base}/${source}`, value });
    return ops;
  },
};

export interface AddItemArgs extends NodeRef {
  list: 'options' | 'cases' | 'hotspots';
  item: Json & { id: string };
}

export const addItem: Command<AddItemArgs> = {
  id: 'scene.node.item.add',
  label: ({ list }) => lab(list === 'options' ? 'add_option' : list === 'cases' ? 'add_case' : 'add_hotspot_area'),
  build: (_doc, { sceneId, nodeId, list, item }) => [{ op: 'add', path: `${nodeBase(sceneId, nodeId)}/${list}/-`, value: item }],
};

export const removeItem: Command<Omit<AddItemArgs, 'item'> & { itemId: string }> = {
  id: 'scene.node.item.remove',
  label: lab('remove_item'),
  build: (_doc, { sceneId, nodeId, list, itemId }) => [{ op: 'remove', path: `${nodeBase(sceneId, nodeId)}/${list}/@${itemId}` }],
};

export interface ConnectArgs extends NodeRef {
  handle: Handle;
  /** Destino; `null` desfaz a ligação. */
  target: string | null;
}

/**
 * Liga (ou desliga) uma alça de saída a um nó. `next` para o nó que já é o seguinte do array não grava
 * nada: o fluxo sequencial é o padrão do formato (§8.2) e o diff fica limpo.
 */
export const connect: Command<ConnectArgs> = {
  id: 'scene.node.connect',
  label: lab('link_nodes'),
  build(doc, { sceneId, nodeId, handle, target }) {
    const nodes = sceneNodes(doc, sceneId);
    const { node, index } = findNode(doc, sceneId, nodeId);
    const rel = handlePath(node, handle);
    if (!rel) throw new VNError('VALIDATION_FAILED', 'Este nó não tem saída para o fluxo normal.');
    if (target !== null && !nodes.some((n) => n.id === target)) throw new VNError('NOT_FOUND', `Nó ${target} não existe nesta cena.`);
    const full = `${nodeBase(sceneId, nodeId)}${rel}`;
    if (handle === 'next') {
      const implicit = nodes[index + 1]?.id;
      if (target === null) {
        // sem `next` o fluxo seguiria o array; para "terminar aqui" o formato não tem valor, então só limpamos o explícito
        return typeof node.next === 'string' ? [{ op: 'remove', path: full }] : [];
      }
      if (target === implicit) return typeof node.next === 'string' ? [{ op: 'remove', path: full }] : [];
      return [{ op: typeof node.next === 'string' ? 'replace' : 'add', path: full, value: target }];
    }
    if (handle === 'goto' || handle.startsWith('case:')) {
      if (target === null) throw new VNError('VALIDATION_FAILED', 'Este desvio precisa de um destino.');
      return [{ op: 'replace', path: full, value: target }];
    }
    if (handle.startsWith('outcome:')) {
      const hasResult = (node.on_result as Json | undefined) !== undefined;
      const name = handle.slice('outcome:'.length);
      if (!hasResult) return target === null ? [] : [{ op: 'add', path: `${nodeBase(sceneId, nodeId)}/on_result`, value: { outcomes: { [name]: target } } }];
    }
    const present = exists(node, rel);
    if (target === null) return present ? [{ op: 'remove', path: full }] : [];
    if (handle === 'exit' && !present) {
      const exit = node.exit as Json | undefined;
      return exit ? [{ op: 'add', path: full, value: target }] : [{ op: 'add', path: `${nodeBase(sceneId, nodeId)}/exit`, value: { goto: target } }];
    }
    return [{ op: present ? 'replace' : 'add', path: full, value: target }];
  },
};

export const setPosition: Command<NodeRef & { x: number; y: number }> = {
  id: 'scene.node.position',
  label: lab('move_in_graph'),
  build(doc, { sceneId, nodeId, x, y }) {
    const { node } = findNode(doc, sceneId, nodeId);
    const base = nodeBase(sceneId, nodeId);
    const value = { ...((node.editor as Json | undefined) ?? {}), x: Math.round(x), y: Math.round(y) };
    return [{ op: node.editor ? 'replace' : 'add', path: `${base}/editor`, value }];
  },
};

/** Roda um comando passando a chave de junção do undo (digitar numa fala é um passo só). */
export function runCommand<A>(store: DocumentStore, command: Command<A>, args: A, coalesceKey?: string): void {
  const ops = command.build(store.getState().doc, args);
  if (!ops.length) return;
  const label = typeof command.label === 'function' ? command.label(args) : command.label;
  store.applyEdit(ops, { label, autoTest: true, coalesceKey });
}
