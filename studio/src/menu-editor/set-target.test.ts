import { describe, expect, it } from 'vitest';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { applyPatch, withTests, type LogicalDocument, type Operation } from '../document';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { openProject } from '../project-manager/open';
import { checkScreen } from './checks';
import { changeElements, deleteElements, insertElements } from './edit';
import { orderElements } from './layers';
import type { Json } from './model';
import { customizeScreen, PRESET_IDS, presetScreen } from './preset-screens';
import { forScreen, forSet, onSet, SET_SCREEN, setAsScreen } from './set-target';

async function demo(): Promise<LogicalDocument> {
  const fs = demoMemoryFs();
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('não abriu');
  const { doc } = (await openDocumentSession(fs, opened.project)).getState();
  await closeDocumentSession();
  return doc;
}
const apply = (doc: LogicalDocument, ops: Operation[]): LogicalDocument => applyPatch(doc, withTests(doc, ops)).doc as LogicalDocument;
const SET = 'beach_title';
const layers = (doc: LogicalDocument): Json[] => doc.sets[SET]!.layers as Json[];

describe('cenário como tela', () => {
  it('mudar uma camada grava só o campo que mudou', async () => {
    const doc = await demo();
    const ops = onSet(changeElements, SET).build(doc, { screenId: SET_SCREEN, changes: [{ elementId: 'shell', fields: { position: [0.1, 0.2] } }] });
    expect(ops).toEqual([{ op: 'replace', path: `/sets/${SET}/layers/@shell/position`, value: [0.1, 0.2] }]);
  });

  it('mudar a ordem e incluir uma camada não deixa rastro da tela virtual no arquivo', async () => {
    const doc = await demo();
    const back = apply(doc, onSet(orderElements, SET).build(doc, { screenId: SET_SCREEN, elementIds: ['shell'], below: 'sky' }));
    expect(layers(back).map((l) => l.id)).toEqual(['sky', 'shell', 'sea', 'lamp']);
    expect(back.sets[SET]!.hotspots).toEqual(doc.sets[SET]!.hotspots);
    const more = apply(doc, onSet(insertElements, SET).build(doc, { screenId: SET_SCREEN, items: [{ element: { id: 'n', type: 'layer', asset: 'obj/shell' } }], duplicate: false }));
    expect(layers(more).at(-1)).toEqual({ id: 'n', asset: 'obj/shell' });
  });

  it('não deixa o cenário sem camada nem uma área sem a camada dela', async () => {
    const doc = await demo();
    const remove = (elementIds: string[]) => () => onSet(deleteElements, SET).build(doc, { screenId: SET_SCREEN, elementIds });
    expect(remove(['lamp'])).toThrow(/lamp_click/);
    expect(remove(['sky', 'sea', 'lamp', 'shell', 'spot:lamp_click'])).toThrow(/ao menos uma camada/);
    const both = apply(doc, remove(['lamp', 'spot:lamp_click'])());
    expect('hotspots' in both.sets[SET]!).toBe(false);
  });

  it('copiar entre tela e cenário leva a imagem, e o cenário não ganha ações do jogo', () => {
    const image = { id: 'logo', type: 'image', asset: 'ui/logo', position: [0.2, 0.3], tooltip: 'x', actions: [{ do: 'quit' }] };
    expect(forSet(image)).toEqual({ id: 'logo', type: 'layer', asset: 'ui/logo', position: [0.2, 0.3] });
    expect(forSet({ id: 'b', type: 'button', text: 'b' })).toBeNull();
    expect(forSet({ id: 'h', type: 'hotspot', area: { rect: [0, 0, 1, 1] }, actions: [{ do: 'quit' }] })).toEqual({ id: 'spot:h', type: 'hotspot', area: { rect: [0, 0, 1, 1] } });
    const [layer] = setAsScreen({ layers: [{ id: 'sky', asset: 'bg/sky', parallax: 0.1 }] }).elements as Json[];
    expect(forScreen(layer!)).toEqual({ id: 'sky', type: 'image', asset: 'bg/sky', position: [0.5, 0.5] });
  });
});

describe('telas que vêm com o jogo', () => {
  it('aparecem no idioma do projeto, com o título dele, e nenhum texto fica em código', async () => {
    const doc = await demo();
    for (const id of PRESET_IDS.filter((x) => x !== 'minigames')) {
      const screen = presetScreen(doc, id);
      expect(screen, id).not.toBeNull();
      expect(JSON.stringify(screen)).not.toContain('$project.title');
      expect(screen).not.toHaveProperty('$schema');
    }
    expect(JSON.stringify(presetScreen(doc, 'pause'))).toContain('Voltar ao jogo');
    expect(JSON.stringify(presetScreen({ ...doc, project: { ...doc.project, default_locale: 'ja' } }, 'pause'))).not.toContain('Voltar ao jogo');
    // sem atividade livre em plugin, o jogo não tem a tela
    expect(presetScreen(doc, 'minigames')).toBeNull();
  });

  it('nenhuma chega ao autor com aviso de item sem nome', async () => {
    const doc = await demo();
    for (const id of PRESET_IDS.filter((x) => x !== 'minigames')) expect(checkScreen(doc, presetScreen(doc, id)!).filter((c) => c.code === 'no_label'), id).toEqual([]);
  });

  it('personalizar copia a tela uma vez só', async () => {
    const doc = await demo();
    const screen = presetScreen(doc, 'pause')!;
    const next = apply(doc, customizeScreen.build(doc, { screen }));
    expect(next.ui.pause).toEqual(screen);
    expect(() => customizeScreen.build(next, { screen })).toThrow();
  });
});
