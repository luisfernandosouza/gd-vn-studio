import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDocumentStore, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { rowRenders } from '../scene-editor/render-probe';
import { SceneEditor } from '../scene-editor/SceneEditor';
import { bigSceneOf, makeSyntheticDocument } from './synthetic';

// F6.1 (#327): a digitação inclui o desenho do editor. No jsdom (sem layout nem GPU) o tempo absoluto não vale
// como meta; serve para comparar versões e para flagrar um desenho que cresce com o tamanho da cena.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMMatrixReadOnly ??= class {
    m22 = 1;
  } as never;
});
afterEach(cleanup);

const emptyDoc = { project: {}, variables: {}, assets: {}, theme: {}, plugins: {}, ui: {}, sets: {}, characters: {}, chapters: {}, scenes: {}, locales: {} } as unknown as LogicalDocument;

async function typeIn(size: number): Promise<number[]> {
  const doc = makeSyntheticDocument(emptyDoc, { chapters: 1, scenes: 2, lines: size * 2, assets: 10, bigScene: size });
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  const store = createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
  const { sceneId, nodeId } = bigSceneOf(doc);
  render(<SceneEditor store={store} initialSceneId={sceneId} initialNodeId={nodeId} />);
  const box = (await screen.findAllByRole('combobox')).find((e) => (e as HTMLTextAreaElement).value?.startsWith('O vento') || (e as HTMLTextAreaElement).value?.startsWith('Você') || (e as HTMLTextAreaElement).value?.startsWith('Ninguém') || (e as HTMLTextAreaElement).value?.startsWith('Ela') || (e as HTMLTextAreaElement).value?.startsWith('Preciso'));
  if (!box) throw new Error('não achei o campo de texto da fala');
  const samples: number[] = [];
  rowRenders.count = 0;
  for (let i = 0; i < 40; i++) {
    const t = performance.now();
    fireEvent.change(box, { target: { value: `Texto ${'x'.repeat(i)}` } });
    samples.push(performance.now() - t);
  }
  renders = rowRenders.count;
  return samples.slice(5);
}
let renders = 0;
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

describe('desenho do editor de cenas ao digitar (F6.1)', () => {
  it('digitar numa fala de uma cena de 500 passos não custa muito mais do que numa de 50', async () => {
    const small = median(await typeIn(50));
    cleanup();
    const big = median(await typeIn(500));
    const bigRenders = renders;
    console.info('[desempenho:desenho]', JSON.stringify({ small50: Number(small.toFixed(1)), big500: Number(big.toFixed(1)), rowRenders: bigRenders }));
    // Deterministico: digitar 40 vezes redesenha só a linha editada (~1 por tecla), não as 500 linhas. Sem a F6.2 eram 500 por tecla.
    expect(bigRenders).toBeLessThanOrEqual(40 * 3);
    // O tempo é só uma rede de segurança grosseira (a CI varia muito): a versão sem a F6.2 dava mais de 13x.
    expect(big).toBeLessThan(small * 12 + 40);
  }, 120_000);
});
