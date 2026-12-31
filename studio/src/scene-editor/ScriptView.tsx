import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { addNode, moveNode, placeNode, removeNode, runCommand, setField } from './commands';
import { pasteNodes, removeNodes, setCensorMany, stepClipboard } from './multi';
import type { DocumentStore } from '../document/store';
import { useEditor } from './context';
import { canMoveInFlow, flowOrder } from './flow';
import { sceneEdges } from './graph';
import { canPlaceAfter, planMoveNode, planPlaceNode, type MoveWarnings } from './move';
import { Field } from './fields';
import { stepIcon, stepStyle } from './step-style';
import { rowRenders } from './render-probe';
import { summarizeNode, type SceneNode } from './nodes';
import { StepPicker } from './StepPicker';
import { NODE_SPECS } from './inspector-spec';
import '../stream-mode/stream-mode.css';
import { canCensor, stepView, viewText } from '../stream-mode/model';
import { useStreamView } from '../stream-mode/view';

/** "＋ Inserir passo". Recebe `store` e `sceneId` por props e é `memo`: não redesenha o seletor de cada linha a cada tecla (F6.2, #328). */
export const AddNodeMenu = memo(function AddNodeMenu({ store, sceneId, afterId, label, onAdded }: { store: DocumentStore; sceneId: string; afterId?: string; label?: string; /** O passo novo fica selecionado e pronto para editar. */ onAdded: (id: string) => void }) {
  const t = useT();
  return (
    <StepPicker
      label={label ?? t('studio/scene/add_step')}
      compact={afterId !== undefined}
      onPick={(type) => {
        const id = uuidv7();
        runCommand(store, addNode, { sceneId, type, id, itemId: uuidv7(), companionId: uuidv7(), afterId, beforeFinalEnd: afterId === undefined });
        onAdded(id);
      }}
    />
  );
});

/** Vista de roteiro: os passos na ordem em que a história é jogada (F3.9), com a fala editável na própria linha. */
export function ScriptView({ nodes, start, selected, onSelect, onAdded, onError }: { nodes: SceneNode[]; start?: string; selected: string | null; onSelect: (id: string) => void; onAdded: (id: string) => void; onError: (e: unknown) => void }) {
  const t = useT();
  const ctx = useEditor();
  const stream = useStreamView((s) => s.on);
  const name = (id: string): string => ctx.characters.find((c) => c.id === id)?.name ?? id;
  const sceneTitle = (id: string): string => ctx.scenes.find((s) => s.id === id)?.title ?? id;
  const tr = { t, sceneTitle, activityName: (id: string) => ctx.activityDefs?.[id]?.name ?? id, stepName: (id: string) => ctx.nodeLabels[id] ?? id };
  const rows = useMemo(() => flowOrder(nodes, start, t), [nodes, start, t]);
  // as arestas e os índices valem para a cena toda: calculados uma vez, não por linha (F6.2, #328)
  const edges = useMemo(() => sceneEdges(nodes), [nodes]);
  const indexOf = useMemo(() => new Map(nodes.map((n, k) => [n.id, k])), [nodes]);
  const stepLabel = (id: string): string => (ctx.nodeLabels[id] ?? id).replace(/^\d+\.\s*/, '');
  const [moveNotice, setMoveNotice] = useState<string[]>([]);
  // F5.11: o filtro mostra só os passos com anotação do autor (a anotação em si aparece sob cada passo).
  const [onlyNotes, setOnlyNotes] = useState(false);
  const noteOf = (n: SceneNode): string => (typeof n.note === 'string' ? n.note : '');
  const isShown = (n: SceneNode): boolean => !onlyNotes || noteOf(n).trim() !== '';
  // Uma única linha entra na ordem de Tab (foco itinerante): a selecionada, ou a primeira à vista se o filtro a escondeu.
  const tabStop = rows.find((r) => r.node.id === selected && isShown(r.node))?.node.id ?? rows.find((r) => isShown(r.node))?.node.id;
  const withNotes = nodes.filter((n) => noteOf(n).trim() !== '').length;
  const act = (fn: () => void) => (): void => {
    try {
      fn();
    } catch (e) {
      onError(e);
    }
  };
  // Mover avisa o que muda no fluxo além da troca pedida (F1.5, regra D3); Ctrl+Z desfaz.
  const move = (nodeId: string, toIndex: number) =>
    act(() => {
      const { warnings } = planMoveNode(ctx.store.getState().doc, { sceneId: ctx.sceneId, nodeId, toIndex });
      runCommand(ctx.store, moveNode, { sceneId: ctx.sceneId, nodeId, toIndex });
      notice(nodeId, warnings);
    });
  const notice = (nodeId: string, warnings: MoveWarnings): void => {
      const label = (id: string): string => (ctx.nodeLabels[id] ?? id).replace(/^\d+\.\s*/, '');
      const moved = label(nodeId);
      const notes: string[] = [];
      if (warnings.rerouted.length) notes.push(t('studio/scene/move/rerouted', { step: moved, from: warnings.rerouted.map(label).join(', ') }));
      if (warnings.unreachable.length) notes.push(t('studio/scene/move/unreachable', { steps: warnings.unreachable.map(label).join(', ') }));
      setMoveNotice(notes);
    };
  const pendingFocus = useRef<{ id: string; where: 'row' | 'text' } | null>(null);
  // Seleção de vários passos (F5.1): `selected` é o principal; Ctrl/Cmd+clique soma ou tira, Shift+clique pega o intervalo do roteiro.
  const [extra, setExtra] = useState<string[]>([]);
  const chosenIds = useMemo(() => {
    const set = new Set(extra);
    if (selected) set.add(selected);
    return rows.map((x) => x.node.id).filter((id) => set.has(id));
  }, [extra, selected, rows]);
  const chosenSet = useMemo(() => new Set(chosenIds), [chosenIds]);
  const copyChosen = (): void => stepClipboard.set(nodes.filter((n) => chosenSet.has(n.id)).sort((a, b) => (indexOf.get(a.id) ?? 0) - (indexOf.get(b.id) ?? 0)));
  const pasteAfter = (afterId: string | undefined): void => {
    const copied = stepClipboard.get();
    if (copied.length === 0) return;
    const made: string[] = [];
    let dropped = 0;
    runCommand(ctx.store, pasteNodes, { sceneId: ctx.sceneId, nodes: copied, afterId, newId: () => (made[made.length] = uuidv7()), onDrop: () => dropped++ });
    setMoveNotice(dropped > 0 ? [t('studio/scene/multi/dropped', { count: dropped })] : []);
    const first = made[0];
    if (first) {
      onSelect(first);
      setExtra(made.slice(1, copied.length));
    }
  };
  const lastChosen = (): string | undefined => chosenIds[chosenIds.length - 1];
  const removeChosen = (): void => {
    const ids = [...chosenIds];
    const all = rows.map((x) => x.node.id);
    const near = all.slice(all.indexOf(ids[ids.length - 1]!) + 1).find((id) => !chosenSet.has(id)) ?? [...all].reverse().find((id) => !chosenSet.has(id));
    if (ids.length === 1) runCommand(ctx.store, removeNode, { sceneId: ctx.sceneId, nodeId: ids[0]! });
    else runCommand(ctx.store, removeNodes, { sceneId: ctx.sceneId, nodeIds: ids });
    setExtra([]);
    if (near) {
      pendingFocus.current = { id: near, where: 'row' };
      onSelect(near);
    }
  };
  const pick = (id: string, e: MouseEvent): void => {
    if ((e.ctrlKey || e.metaKey) && selected && id !== selected) {
      setExtra((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    } else if (e.shiftKey && selected) {
      const ids = rows.map((x) => x.node.id).filter((nid) => isShown(rows.find((x) => x.node.id === nid)!.node));
      const a = ids.indexOf(selected);
      const b = ids.indexOf(id);
      if (a >= 0 && b >= 0) setExtra(ids.slice(Math.min(a, b), Math.max(a, b) + 1).filter((x) => x !== selected));
    } else {
      setExtra([]);
      onSelect(id);
    }
  };
  // Teclado (F3.10): Enter cria fala, Tab troca a personagem, ↑/↓ navegam, Alt+↑/↓ movem, Delete apaga.
  useEffect(() => {
    const want = pendingFocus.current;
    if (!want) return;
    pendingFocus.current = null;
    const li = document.querySelector(`.se-script [data-node="${want.id}"]`);
    const target = want.where === 'text' ? li?.querySelector<HTMLElement>('.se-inline textarea') : li?.querySelector<HTMLElement>('.se-row');
    (target ?? li?.querySelector<HTMLElement>('.se-row'))?.focus();
  });
  const visibleRows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.se-script .se-row')];
  const focusNeighbor = (from: HTMLElement, dir: -1 | 1): void => {
    const all = visibleRows();
    const next = all[all.indexOf(from) + dir];
    if (!next) return;
    next.focus();
    const id = next.closest('li')?.getAttribute('data-node');
    if (id) onSelect(id);
  };
  const addLineAfter = (node: SceneNode): void => {
    const id = uuidv7();
    const speaker = node.type === 'line' && typeof node.speaker === 'string' && node.speaker ? node.speaker : undefined;
    runCommand(ctx.store, addNode, { sceneId: ctx.sceneId, type: 'line', id, afterId: node.id, ...(speaker ? { fields: { speaker } } : {}) });
    pendingFocus.current = { id, where: 'text' };
    onSelect(id);
  };
  /** Troca a personagem da fala pela seguinte da lista (sem personagem → primeira → … → sem personagem). */
  const cycleSpeaker = (node: SceneNode, back: boolean): void => {
    const order: (string | undefined)[] = [undefined, ...ctx.characters.map((c) => c.id)];
    const at = Math.max(0, order.indexOf(typeof node.speaker === 'string' && node.speaker ? node.speaker : undefined));
    const next = order[(at + (back ? -1 : 1) + order.length) % order.length];
    runCommand(ctx.store, setField, { sceneId: ctx.sceneId, nodeId: node.id, path: '/speaker', value: next });
  };
  const moveByKey = (r: number, dir: -1 | 1, where: 'row' | 'text'): void => {
    const row = rows[r];
    if (!row || !canMoveInFlow(rows, nodes, r, dir, edges)) return;
    const i = indexOf.get(row.node.id) ?? -1;
    pendingFocus.current = { id: row.node.id, where };
    move(row.node.id, i + dir)();
  };
  const onRowKey = (e: KeyboardEvent<HTMLElement>, r: number): void => {
    if (e.target !== e.currentTarget) return;
    const node = rows[r]?.node;
    if (!node) return;
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveByKey(r, e.key === 'ArrowUp' ? -1 : 1, 'row');
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      focusNeighbor(e.currentTarget, e.key === 'ArrowUp' ? -1 : 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      act(() => addLineAfter(node))();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && ['c', 'x', 'v', 'd'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      const k = e.key.toLowerCase();
      if (k === 'c' || k === 'x') {
        copyChosen();
        if (k === 'x') act(removeChosen)();
      } else if (k === 'v') act(() => pasteAfter(lastChosen()))();
      else
        act(() => {
          copyChosen();
          pasteAfter(lastChosen());
        })();
    } else if (e.key === 'Escape' && extra.length > 0) {
      e.preventDefault();
      setExtra([]);
    } else if (e.key === 'Delete' && chosenIds.length > 1) {
      e.preventDefault();
      act(removeChosen)();
    } else if (e.key === 'Delete') {
      e.preventDefault();
      const all = visibleRows();
      const near = all[all.indexOf(e.currentTarget) + 1] ?? all[all.indexOf(e.currentTarget) - 1];
      const nearId = near?.closest('li')?.getAttribute('data-node');
      act(() => runCommand(ctx.store, removeNode, { sceneId: ctx.sceneId, nodeId: node.id }))();
      if (nearId) {
        pendingFocus.current = { id: nearId, where: 'row' };
        onSelect(nearId);
      }
    }
  };
  /** Teclas dentro do texto da fala: Enter nova fala (Shift+Enter quebra linha), Tab personagem, Alt+↑/↓ move, Esc volta à linha. */
  const onTextKey = (e: KeyboardEvent<HTMLElement>, r: number): void => {
    if (!(e.target instanceof HTMLTextAreaElement)) return;
    const node = rows[r]?.node;
    if (!node) return;
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveByKey(r, e.key === 'ArrowUp' ? -1 : 1, 'text');
    } else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      act(() => addLineAfter(node))();
    } else if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey && ctx.characters.length > 0) {
      e.preventDefault();
      act(() => cycleSpeaker(node, e.shiftKey))();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.currentTarget.closest('li')?.querySelector<HTMLElement>('.se-row')?.focus();
    }
  };
  // Arrastar pela alça: a linha mostra onde o passo entra; Esc ou soltar fora desiste.
  const [drag, setDrag] = useState<{ id: string; drop: { row: string; side: 'before' | 'after'; afterId: string | null } | null } | null>(null);
  const dropAt = (id: string, x: number, y: number): NonNullable<typeof drag>['drop'] => {
    const li = document.elementFromPoint(x, y)?.closest<HTMLElement>('.se-script > li[data-node]');
    const row = li?.getAttribute('data-node');
    if (!li || !row) return null;
    const box = li.getBoundingClientRect();
    const at = rows.findIndex((x) => x.node.id === row);
    // na metade de cima, "antes desta" é "depois da de cima"; a primeira de um ramo só aceita depois dela
    const upper = y < box.top + box.height / 2 && rows[at]?.via === undefined && !rows[at]?.unreachable;
    const above = rows[at - 1]?.node.id;
    const same = at > 0 && rows[at - 1]!.depth === rows[at]!.depth;
    const afterId = !upper ? row : at === 0 ? null : same ? above! : row;
    if (!canPlaceAfter(nodes, ctx.store.getState().doc.scenes[ctx.sceneId]?.start as string | undefined, id, afterId)) return null;
    return { row, side: afterId === row ? 'after' : 'before', afterId };
  };
  const grab = (id: string, e: PointerEvent<HTMLElement>): void => {
    e.preventDefault();
    const view = e.currentTarget.closest('.se-view');
    let drop: NonNullable<typeof drag>['drop'] = null;
    const onMove = (ev: globalThis.PointerEvent): void => {
      const box = view?.getBoundingClientRect();
      if (view && box) view.scrollTop += ev.clientY < box.top + 24 ? -12 : ev.clientY > box.bottom - 24 ? 12 : 0;
      drop = dropAt(id, ev.clientX, ev.clientY);
      setDrag({ id, drop });
    };
    const finish = (apply: boolean): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      setDrag(null);
      if (!apply || !drop) return;
      const args = { sceneId: ctx.sceneId, nodeId: id, afterId: drop.afterId };
      act(() => {
        const { ops, warnings } = planPlaceNode(ctx.store.getState().doc, args);
        if (ops.length === 0) return;
        runCommand(ctx.store, placeNode, args);
        notice(id, warnings);
        onSelect(id);
      })();
    };
    const onUp = (): void => finish(true);
    const onCancel = (): void => finish(false);
    const onKey = (ev: globalThis.KeyboardEvent): void => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      finish(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
  };
  // Objeto estável: as linhas (memo) chamam sempre a versão mais recente das funções sem receber funções novas a cada tecla.
  const latest = useRef<RowHandlers | null>(null);
  useEffect(() => {
    latest.current = { onSelect, onText: (id) => id !== selected && (setExtra([]), onSelect(id)), onAdded, onPick: pick, onRowKey, onTextKey, move: (id, to) => move(id, to)(), remove: (nodeId) => act(() => runCommand(ctx.store, removeNode, { sceneId: ctx.sceneId, nodeId }))(), grab };
  });
  const handlers = useMemo<RowHandlers>(
    () => ({
      onSelect: (id) => latest.current?.onSelect(id),
      onText: (id) => latest.current?.onText(id),
      onAdded: (id) => latest.current?.onAdded(id),
      onPick: (id, e) => latest.current?.onPick(id, e),
      onRowKey: (e, r) => latest.current?.onRowKey(e, r),
      onTextKey: (e, r) => latest.current?.onTextKey(e, r),
      move: (id, to) => latest.current?.move(id, to),
      remove: (id) => latest.current?.remove(id),
      grab: (id, e) => latest.current?.grab(id, e),
    }),
    [],
  );
  return (
    <>
    {moveNotice.length > 0 && (
      <div className="se-move-notice" role="status">
        {moveNotice.map((n) => (
          <p key={n}>{n}</p>
        ))}
        <p>{t('studio/scene/move/undo_hint')}</p>
        <button type="button" onClick={() => setMoveNotice([])}>
          {t('studio/scene/move/dismiss')}
        </button>
      </div>
    )}
    {withNotes > 0 && (
      <label className="se-notes-filter">
        <input type="checkbox" checked={onlyNotes} onChange={(e) => setOnlyNotes(e.target.checked)} />
        {t('studio/scene/notes_filter', { count: withNotes })}
      </label>
    )}
    {chosenIds.length > 1 && (
      <div className="se-multi" role="toolbar" aria-label={t('studio/scene/multi/label')}>
        <span role="status">{t('studio/scene/multi/count', { count: chosenIds.length })}</span>
        <button type="button" onClick={copyChosen}>{t('studio/scene/multi/copy')}</button>
        <button type="button" onClick={() => act(() => { copyChosen(); pasteAfter(lastChosen()); })()}>{t('studio/scene/multi/duplicate')}</button>
        <button type="button" onClick={() => act(removeChosen)()}>{t('studio/scene/multi/delete')}</button>
        {ctx.stream !== false && (['only', 'skip', undefined] as const).map((v) => (
          <button key={String(v)} type="button" onClick={() => act(() => runCommand(ctx.store, setCensorMany, { sceneId: ctx.sceneId, nodeIds: chosenIds.filter((id) => canCensor(nodes.find((n) => n.id === id)!)), value: v }))()}>
            {t(v === 'only' ? 'studio/stream/only_censored' : v === 'skip' ? 'studio/stream/only_uncensored' : 'studio/scene/multi/both')}
          </button>
        ))}
        <button type="button" onClick={() => setExtra([])}>{t('studio/scene/multi/clear')}</button>
      </div>
    )}
    {nodes.some((n) => n.type === 'line') && <p className="se-hint se-keys">{t('studio/scene/keys_hint')}</p>}
    <ol className="se-script" aria-label={t('studio/scene/view_script')}>
      {rows.map((row, r) => {
        const node = row.node;
        if (!isShown(node)) return null;
        const skipped = stepView(stream, node) === 'skipped';
        const summary = stream
          ? node.type === 'line'
            ? `${typeof node.speaker === 'string' && node.speaker ? `${name(node.speaker)}: ` : ''}${viewText(true, node.text, node.censored_text)}`
            : summarizeNode({ ...node, prompt: viewText(true, node.prompt, node.censored_prompt) }, name, tr)
          : node.type === 'line'
            ? ''
            : summarizeNode(node, name, tr);
        return (
          <ScriptRow
            key={node.id}
            node={node}
            r={r}
            i={indexOf.get(node.id) ?? -1}
            depth={row.depth}
            unreachable={row.unreachable}
            headingBefore={row.unreachable && !rows[r - 1]?.unreachable}
            via={row.via}
            cameFrom={row.cameFrom.map(stepLabel).join(', ')}
            isStart={node.id === start}
            selected={chosenSet.has(node.id)}
            tabStop={node.id === tabStop}
            stream={stream}
            skipped={skipped}
            summary={summary}
            canUp={canMoveInFlow(rows, nodes, r, -1, edges)}
            canDown={canMoveInFlow(rows, nodes, r, 1, edges)}
            store={ctx.store}
            sceneId={ctx.sceneId}
            handlers={handlers}
            drop={drag?.drop && drag.drop.row === node.id ? drag.drop.side : null}
            dragged={drag?.id === node.id}
          />
        );
      })}
    </ol>
    </>
  );
}

interface RowHandlers {
  onSelect: (id: string) => void;
  /** O cursor entrou no texto ou na personagem da fala: o inspetor acompanha. */
  onText: (id: string) => void;
  onAdded: (id: string) => void;
  onPick: (id: string, e: MouseEvent) => void;
  onRowKey: (e: KeyboardEvent<HTMLElement>, r: number) => void;
  onTextKey: (e: KeyboardEvent<HTMLElement>, r: number) => void;
  move: (nodeId: string, toIndex: number) => void;
  remove: (nodeId: string) => void;
  /** Começa a arrastar o passo pela alça. */
  grab: (nodeId: string, e: PointerEvent<HTMLElement>) => void;
}

interface ScriptRowProps {
  /** Linha de soltar: onde o passo arrastado entraria. */
  drop: 'before' | 'after' | null;
  dragged: boolean;
  node: SceneNode;
  r: number;
  i: number;
  depth: number;
  unreachable: boolean;
  headingBefore: boolean;
  via: string | undefined;
  cameFrom: string;
  isStart: boolean;
  selected: boolean;
  tabStop: boolean;
  stream: boolean;
  skipped: boolean;
  summary: string;
  canUp: boolean;
  canDown: boolean;
  store: DocumentStore;
  sceneId: string;
  handlers: RowHandlers;
}

/**
 * Uma linha do roteiro. É `memo` e só recebe valores simples (e o `node`, que o immer mantém igual quando a linha não
 * mudou): digitar numa fala redesenha essa linha, não as outras 499 (F6.2, #328).
 */
const ScriptRow = memo(function ScriptRow(p: ScriptRowProps) {
  useEffect(() => {
    rowRenders.count++;
  });
  const t = useT();
  const { node, r, handlers } = p;
  const band = node.censor === 'only' ? t('studio/stream/only_censored') : node.censor === 'skip' ? t('studio/stream/only_uncensored') : null;
  const noteText = typeof node.note === 'string' ? node.note : '';
  return (
    <li data-node={node.id} data-depth={p.depth} className={[p.selected ? 'selected' : '', p.unreachable ? 'se-unreachable' : '', p.drop ? `se-drop-${p.drop}` : '', p.dragged ? 'se-dragged' : ''].filter(Boolean).join(' ') || undefined} style={p.depth ? { marginLeft: `${p.depth * 1.5}rem` } : undefined}>
      {p.headingBefore && <p className="se-flow-heading">{t('studio/scene/flow/unreachable_heading')}</p>}
      {p.via !== undefined && <p className="se-via">↳ {p.via}</p>}
      <div className="se-row" role="group" aria-label={[t(`studio/scene/node/${node.type}`), node.type === 'line' && typeof node.text === 'string' ? node.text : p.summary].filter(Boolean).join(': ')} tabIndex={p.tabStop ? 0 : -1} aria-current={p.selected || undefined} aria-keyshortcuts="Enter Delete Control+C Control+V Control+D Alt+ArrowUp Alt+ArrowDown" onClick={(e) => handlers.onPick(node.id, e)} onKeyDown={(e) => handlers.onRowKey(e, r)}>
        <span className="se-grip" aria-hidden="true" title={t('studio/scene/drag_step')} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.button === 0 && handlers.grab(node.id, e)}>
          ⠿
        </span>
        <span className="se-number">{r + 1}</span>
        <span className="se-type" style={stepStyle(node.type)}>
          <span aria-hidden="true" className="se-type-icon">{stepIcon(node.type)}</span> {t(`studio/scene/node/${node.type}`)}
        </span>
        {p.isStart && <span className="se-start">{t('studio/scene/start_badge')}</span>}
        {p.unreachable && <span className="se-unreachable-badge">{t('studio/scene/flow/unreachable')}</span>}
        {p.cameFrom !== '' && <span className="se-came-from">{t('studio/scene/flow/came_from', { steps: p.cameFrom })}</span>}
        {band && canCensor(node) && (
          <span className={`sm-band sm-band-${node.censor as string}`} title={t('studio/nav/stream_mark')}>
            {band}
          </span>
        )}
        {p.stream ? (
          <span className={`se-summary${p.skipped ? ' sm-skipped' : ''}`} data-stream-view={p.skipped ? 'skipped' : 'shown'}>
            {p.summary}
            {p.skipped && ` ${t('studio/scene/stream_skipped')}`}
          </span>
        ) : node.type === 'line' ? (
          <span className="se-inline" onClick={(e) => e.stopPropagation()} onFocus={() => handlers.onText(node.id)} onKeyDown={(e) => handlers.onTextKey(e, r)}>
            <Field compact node={node} spec={NODE_SPECS.line.fields[0]!} />
            <Field compact node={node} spec={NODE_SPECS.line.fields[1]!} />
          </span>
        ) : (
          <span className="se-summary">{p.summary}</span>
        )}
        <span className="se-actions" onClick={(e) => e.stopPropagation()}>
          <button type="button" aria-label={t('studio/scene/move_up')} disabled={!p.canUp} onClick={() => handlers.move(node.id, p.i - 1)}>
            ↑
          </button>
          <button type="button" aria-label={t('studio/scene/move_down')} disabled={!p.canDown} onClick={() => handlers.move(node.id, p.i + 1)}>
            ↓
          </button>
          <button type="button" aria-label={t('studio/scene/remove')} onClick={() => handlers.remove(node.id)}>
            ✕
          </button>
        </span>
      </div>
      {noteText.trim() !== '' && (
        <p className="se-note" onClick={() => handlers.onSelect(node.id)}>
          {noteText}
        </p>
      )}
      <AddNodeMenu store={p.store} sceneId={p.sceneId} afterId={node.id} label={t('studio/scene/insert_after')} onAdded={handlers.onAdded} />
    </li>
  );
});
