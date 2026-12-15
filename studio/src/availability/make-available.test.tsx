import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchedulerEvaluation } from '@vnstudio/plugin-schema';
import { createDocumentStore, type LogicalDocument } from '../document';
import { translate, useI18n } from '../i18n';
import { MemoryFs } from '../project-manager/memory-fs';
import { AvailabilityPanel } from './AvailabilityPanel';
import type { ExplainEnv } from './explain';
import { planMakeAvailable, valueFor } from './make-available';
import { restartWithVariables, type RestartSession } from './restart';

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
});

describe('recomeçar o Preview com as variáveis (F4.8)', () => {
  function session(state = 'RUNNING', started?: { fail?: number }) {
    const calls: string[] = [];
    let failures = started?.fail ?? 0;
    const s: RestartSession = {
      getSnapshot: () => ({ status: 'ready', runState: state }),
      getState: async () => ({ variables: { 'global.fishing_skill': 3, 'global.mood': 7, 'sys.scenes.x.plays': 2 } }),
      stop: async () => void calls.push('stop'),
      start: async (p) => {
        calls.push(`start ${JSON.stringify(p)}`);
        if (failures-- > 0) throw new Error('recusou');
      },
    };
    return { s, calls };
  }

  it('para o jogo, mantém as outras variáveis (sem sys.*) e sobrescreve as ajustadas', async () => {
    const { s, calls } = session();
    await restartWithVariables(s, 'master', [{ variable: 'global.fishing_skill', value: 10 }]);
    expect(calls).toEqual(['stop', `start ${JSON.stringify({ scene: 'master', variables: { 'global.fishing_skill': 10, 'global.mood': 7 } })}`]);
  });

  it('se o runtime recusa o conjunto inteiro, recomeça só com os ajustes; sem Preview pronto, falha', async () => {
    const { s, calls } = session('LOADED', { fail: 1 });
    await restartWithVariables(s, 'master', [{ variable: 'global.fishing_skill', value: 10 }]);
    expect(calls.map((c) => c.split(' ')[0])).toEqual(['start', 'start']);
    expect(calls[1]).toBe(`start ${JSON.stringify({ scene: 'master', variables: { 'global.fishing_skill': 10 } })}`);
    await expect(restartWithVariables({ ...s, getSnapshot: () => ({ status: 'loading' }) }, 'master', [])).rejects.toThrow('not_ready');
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
  const feed = { evaluations: [evaluation], current: null, error: null, refresh: vi.fn(async () => {}), clear: vi.fn() };

  it('mostra o que vai mudar e recomeça a cena com os ajustes; atualiza a consulta depois', async () => {
    const make = vi.fn(async () => {});
    render(<AvailabilityPanel store={store()} sceneId="s-master" feed={feed} connected onMakeAvailable={make} />);
    expect(screen.getByText(/becomes 10/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Make this scene available' }));
    await waitFor(() => expect(make).toHaveBeenCalledWith('s-master', [{ variable: 'global.fishing_skill', value: 10 }]));
    await waitFor(() => expect(feed.refresh).toHaveBeenCalledWith('s-master'));
  });

  it('se o Preview recusa, avisa; e sem a ação ou com a cena já elegível, não há botão', async () => {
    const make = vi.fn(async () => Promise.reject(new Error('x')));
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
