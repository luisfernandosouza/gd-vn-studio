import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchedulerEvaluation } from '@vnstudio/plugin-schema';
import { createDocumentStore, type LogicalDocument } from '../document';
import { translate, useI18n } from '../i18n';
import { MemoryFs } from '../project-manager/memory-fs';
import { AvailabilityPanel } from './AvailabilityPanel';
import type { ExplainEnv } from './explain';
import { effective, planMakeAvailable, valueFor } from './make-available';
import { makeSceneAvailable, type MakeResult, type RestartSession } from './restart';

useI18n.setState({ locale: 'en' });
afterEach(cleanup);

const env: ExplainEnv = {
  t: (k, p) => translate('en', k, p),
  sceneTitle: (id) => id,
  chapterTitle: () => 'Beach',
  varLabel: (id) => (id === 'global.fishing_skill' ? 'Fishing skill' : id),
  groupName: (id) => id,
  priorityOf: () => 100,
};
const cand = (failed: Record<string, unknown>[], blocked_by: string = 'conditions') => ({ scene: 'master', eligible: false, blocked_by, failed }) as never;
const f = (operator: string, expected: unknown, actual?: unknown, variable = 'global.fishing_skill') => ({ path: 'conditions[0]', variable, operator, expected, actual });

describe('valores que satisfazem as condições (F4.8)', () => {
  it('cada operador dá o menor ajuste que a torna verdadeira', () => {
    expect(valueFor(f('equals', 'sim') as never)).toBe('sim');
    expect(valueFor(f('not_equals', true) as never)).toBe(false);
    expect(valueFor(f('not_equals', 3) as never)).toBe(4);
    expect(valueFor(f('greater_than', 9) as never)).toBe(10);
    expect(valueFor(f('greater_than_or_equal', 10) as never)).toBe(10);
    expect(valueFor(f('less_than', 5) as never)).toBe(4);
    expect(valueFor(f('less_than_or_equal', 5) as never)).toBe(5);
    expect(valueFor(f('in', ['a', 'b']) as never)).toBe('a');
    expect(valueFor(f('contains', 'x', ['a']) as never)).toEqual(['a', 'x']);
    expect(valueFor(f('contains', 'b', 'a') as never)).toBe('ab');
    expect(valueFor(f('not_in', ['a']) as never)).toBeUndefined();
    expect(valueFor(f('is_default', true) as never)).toBeUndefined();
  });

  it('planeja só o que variáveis resolvem; o resto vira frase e tira o botão', () => {
    const ok = planMakeAvailable(cand([f('greater_than_or_equal', 10, 3)]), env);
    expect(ok).toEqual({ adjustments: [{ variable: 'global.fishing_skill', value: 10 }], unfixable: [] });
    // limite de vezes, grupo e prioridade não se resolvem com variável
    expect(planMakeAvailable(cand([], 'max_plays'), env)).toEqual({ adjustments: [], unfixable: [] });
    // variável do sistema e evento não são ajustáveis
    const mixed = planMakeAvailable(cand([f('greater_than', 1, 0), f('equals', 3, 0, 'sys.scenes.x.plays'), { path: 'c', event: 'story.done' }]), env);
    expect(mixed.adjustments).toHaveLength(1);
    expect(mixed.unfixable).toHaveLength(2);
    // duas condições que pedem valores diferentes na mesma variável: não escolhe nenhuma
    const conflict = planMakeAvailable(cand([f('greater_than_or_equal', 10, 3), f('less_than', 5, 3)]), env);
    expect(conflict.adjustments).toEqual([]);
    expect(conflict.unfixable[0]).toContain('Fishing skill');
  });

  it('num not, o runtime reporta a comparação interna (verdadeira): o plano nega o operador', () => {
    // not (skill equals 3), com skill = 3: o que falta é skill diferente de 3
    const p = planMakeAvailable(cand([{ ...f('equals', 3, 3), path: 'conditions[0].not' }]), env);
    expect(p).toEqual({ adjustments: [{ variable: 'global.fishing_skill', value: 4 }], unfixable: [] });
    const gt = planMakeAvailable(cand([{ ...f('greater_than', 5, 9), path: 'conditions[0].not' }]), env);
    expect(gt.adjustments).toEqual([{ variable: 'global.fishing_skill', value: 5 }]); // not(>5) ≡ ≤5
    // sem negação segura (in, contains, not dentro de any): frase, não ajuste
    expect(planMakeAvailable(cand([{ ...f('in', [1, 2], 1), path: 'conditions[0].not' }]), env).adjustments).toEqual([]);
    expect(planMakeAvailable(cand([{ ...f('equals', 3, 3), path: 'conditions[0].not.any[0]' }]), env).unfixable).toHaveLength(1);
    expect(effective({ ...f('equals', 3, 3), path: 'conditions[0].not' } as never)?.operator).toBe('not_equals');
  });

  it('num any basta uma alternativa: duas alternativas na mesma variável não são conflito', () => {
    const p = planMakeAvailable(cand([{ ...f('equals', 1, 0), path: 'conditions[0].any[0]' }, { ...f('equals', 2, 0), path: 'conditions[0].any[1]' }]), env);
    expect(p).toEqual({ adjustments: [{ variable: 'global.fishing_skill', value: 1 }], unfixable: [] });
    // a primeira alternativa não dá para ajustar (evento): usa a seguinte
    const q = planMakeAvailable(cand([{ path: 'conditions[0].any[0]', event: 'story.done' }, { ...f('equals', 2, 0), path: 'conditions[0].any[1]' }]), env);
    expect(q.adjustments).toEqual([{ variable: 'global.fishing_skill', value: 2 }]);
    // uma alternativa com duas folhas só serve se as duas cabem
    const r = planMakeAvailable(cand([{ ...f('equals', 1, 0), path: 'conditions[0].any[0].all[0]' }, { ...f('equals', 2, 0), path: 'conditions[0].any[0].all[1]' }, { ...f('equals', 7, 0), path: 'conditions[0].any[1]' }]), env);
    expect(r.adjustments).toEqual([{ variable: 'global.fishing_skill', value: 7 }]);
    // um any e uma condição obrigatória que pedem coisas diferentes: a alternativa que combina é a escolhida
    const m = planMakeAvailable(cand([f('greater_than_or_equal', 10, 3), { ...f('equals', 2, 0), path: 'conditions[1].any[0]' }, { ...f('greater_than_or_equal', 10, 3, 'global.mood'), path: 'conditions[1].any[1]' }]), env);
    expect(m.adjustments).toEqual([{ variable: 'global.fishing_skill', value: 10 }, { variable: 'global.mood', value: 10 }]);
  });
});

describe('tornar a cena disponível no Preview (F4.8)', () => {
  type Rule = { variable: string; atLeast: number };
  /** Um runtime de mentira: `conditions` é uma lista e só a PRIMEIRA folha falsa é reportada (curto-circuito, como o `_explain`). */
  function runtime(rules: Rule[], state = 'RUNNING') {
    const vars: Record<string, unknown> = { 'global.mood': 7, 'sys.scenes.x.plays': 2 };
    for (const r of rules) vars[r.variable] = 0;
    const calls: string[] = [];
    const explain = async (): Promise<SchedulerEvaluation> => {
      const i = rules.findIndex((r) => (vars[r.variable] as number) < r.atLeast);
      const r = rules[i];
      return { selection_count: 1, chapter: 'ch1', action: 'start_scene', chosen: r ? 'other' : 'master', reason: 'fallback', candidates: [r ? { scene: 'master', eligible: false, blocked_by: 'conditions', failed: [{ path: `conditions[${i}]`, variable: r.variable, operator: 'greater_than_or_equal', expected: r.atLeast, actual: vars[r.variable] }] } : { scene: 'master', eligible: true }] } as unknown as SchedulerEvaluation;
    };
    const s: RestartSession = {
      getSnapshot: () => ({ status: 'ready', runState: state }),
      getState: async () => ({ variables: { ...vars } }),
      setVariables: async (v) => void (calls.push(`set ${JSON.stringify(v)}`), Object.assign(vars, v)),
      explainSelection: async () => (calls.push('explain'), explain()),
      stop: async () => void calls.push('stop'),
      start: async (p) => void calls.push(`start ${JSON.stringify(p)}`),
    };
    return { s, calls };
  }
  const replan = (ev: SchedulerEvaluation) => planMakeAvailable(ev.candidates.find((c) => c.scene === 'master'), env);

  it('lista com duas folhas falsas: o runtime só conta a primeira, então confere e replaneja antes de recomeçar', async () => {
    const { s, calls } = runtime([{ variable: 'global.fishing_skill', atLeast: 10 }, { variable: 'global.bait', atLeast: 5 }]);
    const first = replan(await s.explainSelection('master'));
    expect(first.adjustments).toEqual([{ variable: 'global.fishing_skill', value: 10 }]); // a segunda folha ainda não aparece
    calls.length = 0;
    const r = await makeSceneAvailable(s, 'master', first.adjustments, replan);
    expect(r).toEqual({ status: 'done' });
    // set(skill) → explain (ainda falta bait) → set(skill+bait) → explain (ok) → só então recomeça, com as outras variáveis
    expect(calls.map((c) => c.split(' ')[0])).toEqual(['set', 'explain', 'set', 'explain', 'stop', 'start']);
    expect(calls.at(-1)).toBe(`start ${JSON.stringify({ scene: 'master', variables: { 'global.mood': 7, 'global.fishing_skill': 10, 'global.bait': 5 } })}`);
  });

  it('se o que falta não se resolve com variável, devolve o que falta e NÃO recomeça', async () => {
    const { s, calls } = runtime([{ variable: 'global.fishing_skill', atLeast: 10 }]);
    const original = s.explainSelection.bind(s);
    // depois do primeiro ajuste, a cena passa a falhar por um evento
    let n = 0;
    s.explainSelection = async (scene) => {
      const ev = await original(scene);
      return n++ === 0 ? ({ ...ev, chosen: 'other', candidates: [{ scene: 'master', eligible: false, blocked_by: 'conditions', failed: [{ path: 'conditions[1]', event: 'story.done' }] }] } as unknown as SchedulerEvaluation) : ev;
    };
    const r = (await makeSceneAvailable(s, 'master', [{ variable: 'global.fishing_skill', value: 10 }], replan)) as Extract<MakeResult, { status: 'remaining' }>;
    expect(r.status).toBe('remaining');
    expect(r.plan.unfixable).toHaveLength(1);
    expect(calls.some((c) => c === 'stop' || c.startsWith('start'))).toBe(false);
  });

  it('não fica em laço: se um ajuste não muda nada, para e diz o que falta', async () => {
    const { s, calls } = runtime([{ variable: 'global.fishing_skill', atLeast: 10 }]);
    s.setVariables = async () => void calls.push('set (sem efeito)');
    const r = await makeSceneAvailable(s, 'master', [{ variable: 'global.fishing_skill', value: 10 }], replan);
    expect(r.status).toBe('remaining');
    expect(calls.filter((c) => c.startsWith('set'))).toHaveLength(1);
  });

  it('recomeça só com os ajustes quando o runtime recusa o conjunto inteiro; sem jogo em andamento, falha', async () => {
    const { s, calls } = runtime([{ variable: 'global.fishing_skill', atLeast: 10 }]);
    let first = true;
    const start = s.start;
    s.start = async (p) => {
      if (first) {
        first = false;
        calls.push('start recusado');
        throw new Error('recusou');
      }
      return start(p);
    };
    expect(await makeSceneAvailable(s, 'master', [{ variable: 'global.fishing_skill', value: 10 }], replan)).toEqual({ status: 'done' });
    expect(calls.at(-1)).toBe(`start ${JSON.stringify({ scene: 'master', variables: { 'global.fishing_skill': 10 } })}`);
    const idle = runtime([], 'LOADED').s;
    await expect(makeSceneAvailable(idle, 'master', [], replan)).rejects.toThrow('not_running');
    await expect(makeSceneAvailable({ ...idle, getSnapshot: () => ({ status: 'loading' }) }, 'master', [], replan)).rejects.toThrow('not_ready');
  });
});

describe('botão "Tornar esta cena disponível" (F4.8)', () => {
  const evaluation = {
    selection_count: 2,
    chapter: 'ch1',
    action: 'start_scene',
    chosen: 's-quiet',
    reason: 'fallback',
    candidates: [
      { scene: 's-master', eligible: false, blocked_by: 'conditions', failed: [{ path: 'conditions[1]', variable: 'global.fishing_skill', operator: 'greater_than_or_equal', expected: 10, actual: 3 }] },
      { scene: 's-quiet', eligible: true },
    ],
  } as unknown as SchedulerEvaluation;
  const store = () => {
    const doc = { project: {}, variables: { global: [] }, theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {}, characters: {}, chapters: { ch1: { id: 'ch1', title: 'Beach' } }, scenes: { 's-master': { id: 's-master', chapter: 'ch1', title: 'The master', nodes: [] }, 's-quiet': { id: 's-quiet', chapter: 'ch1', title: 'Quiet', nodes: [] } } } as unknown as LogicalDocument;
    const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
    return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
  };
  const feed = { evaluations: [evaluation], current: evaluation, error: null, refresh: vi.fn(async () => {}), clear: vi.fn() };

  it('mostra o que vai mudar e recomeça a cena com os ajustes; atualiza a consulta depois', async () => {
    const make = vi.fn(async (): Promise<MakeResult> => ({ status: 'done' }));
    render(<AvailabilityPanel store={store()} sceneId="s-master" feed={feed} connected onMakeAvailable={make} />);
    expect(screen.getByText(/becomes 10/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Make this scene available' }));
    await waitFor(() => expect(make).toHaveBeenCalledWith('s-master', [{ variable: 'global.fishing_skill', value: 10 }], expect.any(Function)));
    await waitFor(() => expect(feed.refresh).toHaveBeenCalledWith('s-master'));
  });

  it('quando a cena continua indisponível depois dos ajustes, mostra o que falta e não diz que deu certo', async () => {
    const stuck = { ...evaluation, candidates: [{ scene: 's-master', eligible: false, blocked_by: 'conditions', failed: [{ path: 'conditions[1]', event: 'story.done' }] }, { scene: 's-quiet', eligible: true }] } as unknown as SchedulerEvaluation;
    const make = vi.fn(async (): Promise<MakeResult> => ({ status: 'remaining', evaluation: stuck, plan: { adjustments: [], unfixable: ['Needs the event story.done'] } }));
    render(<AvailabilityPanel store={store()} sceneId="s-master" feed={feed} connected onMakeAvailable={make} />);
    fireEvent.click(screen.getByRole('button', { name: 'Make this scene available' }));
    expect(await screen.findByText('Needs the event story.done')).toBeInTheDocument();
    expect(screen.getByText(/still not available/)).toBeInTheDocument();
  });

  it('sem jogo rodando no Preview, pede para começar', async () => {
    const make = vi.fn(async (): Promise<MakeResult> => Promise.reject(new Error('not_running')));
    render(<AvailabilityPanel store={store()} sceneId="s-master" feed={feed} connected onMakeAvailable={make} />);
    fireEvent.click(screen.getByRole('button', { name: 'Make this scene available' }));
    expect(await screen.findByText(/not running in the Preview/)).toBeInTheDocument();
  });

  it('se o Preview recusa, avisa; e sem a ação ou com a cena já elegível, não há botão', async () => {
    const make = vi.fn(async (): Promise<MakeResult> => Promise.reject(new Error('x')));
    const { unmount } = render(<AvailabilityPanel store={store()} sceneId="s-master" feed={feed} connected onMakeAvailable={make} />);
    fireEvent.click(screen.getByRole('button', { name: 'Make this scene available' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not restart');
    unmount();
    render(<AvailabilityPanel store={store()} sceneId="s-master" feed={feed} connected />);
    expect(screen.queryByRole('button', { name: 'Make this scene available' })).toBeNull();
    cleanup();
    render(<AvailabilityPanel store={store()} sceneId="s-quiet" feed={feed} connected onMakeAvailable={make} />);
    expect(screen.queryByRole('button', { name: 'Make this scene available' })).toBeNull();
  });
});
