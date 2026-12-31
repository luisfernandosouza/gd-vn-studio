import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchedulerEvaluation } from '@vnstudio/plugin-schema';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { translate } from '../i18n';
import { ConnectedAvailabilityPanel } from './AvailabilityPanel';
import { explainScene, formatValue, type ExplainEnv } from './explain';
import { useSchedulerFeed, toEvaluation, type SchedulerSource } from './feed';

afterEach(cleanup);

const CH = 'ch1';
const [S_ARRIVAL, S_BEACH, S_MASTER, S_NIGHT, S_FEST, S_QUIET] = ['s-arrival', 's-beach', 's-master', 's-night', 's-fest', 's-quiet'];

function makeStore(): DocumentStore {
  const doc = {
    project: {},
    variables: { global: [{ key: 'fishing_skill', name: 'Fishing skill', type: 'integer', default: 0 }], character: [] },
    theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {}, characters: {},
    chapters: { [CH]: { id: CH, title: 'Beach', exclusive_groups: [{ id: 'g_night', description: 'Night event' }] } },
    scenes: {
      [S_ARRIVAL]: { id: S_ARRIVAL, chapter: CH, title: 'Arrival', nodes: [] },
      [S_BEACH]: { id: S_BEACH, chapter: CH, title: 'Beach day', scheduling: { priority: 100 }, nodes: [] },
      [S_MASTER]: { id: S_MASTER, chapter: CH, title: 'The fishing master', scheduling: { priority: 500 }, nodes: [] },
      [S_NIGHT]: { id: S_NIGHT, chapter: CH, title: 'Night market', nodes: [] },
      [S_FEST]: { id: S_FEST, chapter: 'other', title: 'Festival', nodes: [] },
      [S_QUIET]: { id: S_QUIET, chapter: CH, title: 'Quiet day', scheduling: { priority: 900 }, nodes: [] },
    },
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}

const ev = (over: Partial<SchedulerEvaluation> = {}): SchedulerEvaluation => ({
  selection_count: 4,
  chapter: CH,
  action: 'start_scene',
  chosen: S_QUIET,
  reason: 'fallback',
  candidates: [
    { scene: S_ARRIVAL, eligible: false, blocked_by: 'max_plays', detail: { plays: 1, max_plays: 1 } },
    { scene: S_MASTER, eligible: false, blocked_by: 'conditions', failed: [{ path: 'conditions[1]', variable: 'global.fishing_skill', operator: 'greater_than_or_equal', expected: 10, actual: 3 }] },
    { scene: S_NIGHT, eligible: false, blocked_by: 'exclusive_group', detail: { group: 'g_night', members: 2, max_plays: 1 } },
    { scene: S_BEACH, eligible: true, blocked_by: 'lower_priority' },
    { scene: S_QUIET, eligible: true },
  ],
  ...over,
});

const env = (): ExplainEnv => {
  const store = makeStore();
  const doc = store.getState().doc as unknown as { scenes: Record<string, { title: string; scheduling?: { priority?: number } }> };
  return {
    t: (k, p) => translate('en', k, p),
    sceneTitle: (id) => doc.scenes[id]?.title ?? id,
    chapterTitle: () => 'Beach',
    varLabel: (id) => (id === 'global.fishing_skill' ? 'Fishing skill' : id),
    groupName: (id) => (id === 'g_night' ? 'Night event' : id),
    priorityOf: (id) => (doc.scenes[id] ? (doc.scenes[id].scheduling?.priority ?? 100) : undefined),
  };
};

describe('explain', () => {
  it('traduz cada regra em frase, como na spec (Req §4)', () => {
    const e = env();
    const evaluation = ev();
    expect(explainScene(evaluation, S_MASTER, e).reasons).toEqual(['Fishing skill must be at least 10, but is 3']);
    expect(explainScene(evaluation, S_ARRIVAL, e).reasons).toEqual(['Already played 1 of 1 allowed times']);
    expect(explainScene(evaluation, S_NIGHT, e).reasons).toEqual(['Another scene in the group “Night event” has already happened']);
    expect(explainScene(evaluation, S_BEACH, e)).toMatchObject({ verdict: 'passed_over', reasons: ['“Quiet day” has higher priority (900 against 100)'] });
    expect(explainScene(evaluation, S_QUIET, e)).toMatchObject({ verdict: 'chosen', reasons: ['Chosen as the chapter’s fallback because nothing else was available'] });
  });

  it('cobre cooldown, modo manual, desempate, evento e pedido recusado', () => {
    const e = env();
    const one = (c: SchedulerEvaluation['candidates'][number], over: Partial<SchedulerEvaluation> = {}) => explainScene(ev({ candidates: [c], ...over }), c.scene, e).reasons;
    expect(one({ scene: S_ARRIVAL, eligible: false, blocked_by: 'cooldown', detail: { last_selection: 3, selection_count: 4, cooldown: 2 } })).toEqual(['Still cooling down: 1 selections since it last played, and it needs more than 2']);
    expect(one({ scene: S_ARRIVAL, eligible: false, blocked_by: 'mode_manual', detail: { mode: 'manual' } })[0]).toMatch(/manual/);
    expect(one({ scene: S_BEACH, eligible: true, blocked_by: 'tie_break' })).toEqual(['It tied on priority and “Quiet day” won the tiebreak']);
    expect(one({ scene: S_MASTER, eligible: false, blocked_by: 'conditions', failed: [{ path: 'conditions[0]', event: 'storm' }] })).toEqual(['The event “storm” has not happened since the last selection']);
    expect(one({ scene: S_MASTER, eligible: false, blocked_by: 'conditions', failed: [{ path: 'conditions[0].any[0]', variable: 'global.flag', operator: 'equals', expected: true, actual: false }] })).toEqual(['global.flag must be yes, but is no']);
    const refused = explainScene(ev({ chosen: null, candidates: [], request_refused: { scene: S_MASTER, by: 'content' } }), S_MASTER, e);
    expect(refused.verdict).toBe('refused');
  });

  it('prioridades conhecidas entram na frase; cena de outro capítulo e decisão sem candidatas têm veredito próprio', () => {
    const e = env();
    const withNumbers = explainScene(ev({ chosen: S_MASTER }), S_BEACH, e);
    expect(withNumbers.reasons).toEqual(['“The fishing master” has higher priority (500 against 100)']);
    expect(explainScene(ev(), S_FEST, e)).toMatchObject({ verdict: 'not_candidate', reasons: ['It is not in the current chapter (“Beach”), and it is not a scene with no chapter'] });
    expect(explainScene(ev({ action: 'exit_chapter', chosen: null, reason: 'completion', candidates: [] }), S_BEACH, e)).toMatchObject({ verdict: 'no_candidates' });
  });

  it('formata valores', () => {
    const e = env();
    expect(formatValue(e, [1, 'a'])).toBe('1, a');
    expect(formatValue(e, undefined)).toBe('no value');
  });
});

describe('feed', () => {
  it('toEvaluation tira seq e phase e recusa lixo', () => {
    const { chosen, ...rest } = ev();
    void chosen;
    expect(toEvaluation({ ...rest, chosen: S_QUIET, seq: 9, phase: 'RUNNING' })).toEqual(ev());
    expect(toEvaluation({ seq: 1 })).toBeNull();
  });
});

function fakeSource() {
  const handlers = new Set<(n: { method: string; params: Record<string, unknown> }) => void>();
  const explainSelection = vi.fn(async (scene?: string) => ev({ selection_count: 9, ...(scene ? {} : {}) }));
  const source: SchedulerSource = { client: { onNotification: (h) => (handlers.add(h), () => handlers.delete(h)) }, explainSelection };
  const emit = (e: SchedulerEvaluation) => act(() => handlers.forEach((h) => h({ method: 'scheduler.evaluated', params: { ...e, seq: 1, phase: 'RUNNING' } })));
  return { source, emit, explainSelection };
}

describe('AvailabilityPanel', () => {
  it('sem Preview, explica como começar', () => {
    render(<ConnectedAvailabilityPanel store={makeStore()} sceneId={S_MASTER} source={null} />);
    expect(screen.getByText(/Open the Preview/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check now' })).toBeDisabled();
  });

  it('mostra o motivo em frase quando chega scheduler.evaluated e navega pela linha do tempo', () => {
    const { source, emit } = fakeSource();
    const opened: string[] = [];
    render(<ConnectedAvailabilityPanel store={makeStore()} sceneId={S_MASTER} source={source} onOpenScene={(id) => opened.push(id)} />);
    expect(screen.getByText(/Waiting for the first scene selection/)).toBeInTheDocument();
    emit(ev());
    const status = screen.getByRole('status');
    expect(within(status).getByText('“The fishing master” did not appear: it was ruled out')).toBeInTheDocument();
    expect(within(status).getByText('Fishing skill must be at least 10, but is 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '#4 · Beach: “Quiet day” was chosen' })).toBeInTheDocument();
    // candidata descartada clicável
    fireEvent.click(screen.getByRole('button', { name: 'Arrival' }));
    expect(within(screen.getByRole('status')).getByText('Already played 1 of 1 allowed times')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open scene' }));
    expect(opened).toEqual([S_ARRIVAL]);
    fireEvent.click(screen.getByRole('button', { name: 'Back to this scene' }));
    expect(within(screen.getByRole('status')).getByText('Fishing skill must be at least 10, but is 3')).toBeInTheDocument();
  });

  it('"Verificar agora" chama preview.explain_selection com a cena e mostra o resultado', async () => {
    const { source, explainSelection } = fakeSource();
    render(<ConnectedAvailabilityPanel store={makeStore()} sceneId={S_MASTER} source={source} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    });
    expect(explainSelection).toHaveBeenCalledWith(S_MASTER);
    expect(screen.getByText('Fishing skill must be at least 10, but is 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Now · Beach' })).toBeInTheDocument();
  });

  it('um erro do runtime aparece como aviso', async () => {
    const { source, explainSelection } = fakeSource();
    explainSelection.mockRejectedValueOnce(new Error('INVALID_PREVIEW_STATE'));
    render(<ConnectedAvailabilityPanel store={makeStore()} sceneId={S_MASTER} source={source} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('INVALID_PREVIEW_STATE');
  });

  it('acompanha o idioma do Studio', () => {
    expect(translate('pt-BR', 'studio/avail/need/greater_than_or_equal', { variable: 'Habilidade de pesca', expected: 10, actual: 3 })).toBe('Habilidade de pesca precisa ser pelo menos 10, mas está em 3');
    expect(translate('pt-BR', 'studio/avail/why/max_plays', { plays: 1, max: 1 })).toBe('Já tocou 1 de 1 vezes permitidas');
  });
});

describe('useSchedulerFeed', () => {
  it('recomeça vazio ao trocar de sessão', () => {
    const a = fakeSource();
    const b = fakeSource();
    const seen: number[] = [];
    function Probe({ source }: { source: SchedulerSource }) {
      const f = useSchedulerFeed(source);
      seen.push(f.evaluations.length);
      return null;
    }
    const { rerender } = render(<Probe source={a.source} />);
    a.emit(ev());
    expect(seen.at(-1)).toBe(1);
    rerender(<Probe source={b.source} />);
    expect(seen.at(-1)).toBe(0);
  });
});
