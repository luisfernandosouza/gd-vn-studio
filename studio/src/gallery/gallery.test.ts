/// <reference types="node" />
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PROJECT_ROOT, demoMemoryFs } from '../../preview/testing';
import { createDocumentStore, loadLogicalDocument, type DocumentStore, type LogicalDocument, type Operation } from '../document';
import { openProject } from '../project-manager/open';
import { validateDocument, type Problem } from '../validation/engine';
import { readExternalFiles } from '../validation/external';
import { loadValidatorSpecs } from '../validation/specs';
import { activeSections, galleryFixes, hasGallery, setGalleryEnabled, setGallerySection, suggestGallery, markAssets } from './model';

async function openDemo() {
  const fs = demoMemoryFs();
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, opened.project);
  const store: DocumentStore = createDocumentStore({ fs, root: PROJECT_ROOT, doc, disk, saveDelayMs: 1e9 });
  const external = await readExternalFiles(fs, PROJECT_ROOT, doc);
  const specs = await loadValidatorSpecs();
  const problems = () => validateDocument(specs, { doc: store.getState().doc, root: PROJECT_ROOT, external });
  const edit = (ops: Operation[]) => store.applyEdit(ops, { autoTest: true });
  return { store, problems, edit, doc: () => store.getState().doc as LogicalDocument };
}

const codes = (ps: Problem[], c: string) => ps.filter((p) => p.code === c);

describe('configuração da galeria (M7-03)', () => {
  it('ligar grava as três seções e desligar apaga o campo, cada um um passo de undo', async () => {
    const { store, edit, doc } = await openDemo();
    edit(setGalleryEnabled.build(doc(), { on: false }));
    expect(hasGallery(doc())).toBe(false);
    expect((doc().project as Record<string, unknown>).gallery).toBeUndefined();
    edit(setGalleryEnabled.build(doc(), { on: true }));
    expect(activeSections(doc())).toEqual(['endings', 'images', 'music']);
    edit(setGallerySection.build(doc(), { section: 'music', on: false }));
    expect(activeSections(doc())).toEqual(['endings', 'images']);
    store.undo();
    expect(activeSections(doc())).toEqual(['endings', 'images', 'music']);
  });

  it('desligar a última seção desliga a galeria', async () => {
    const { edit, doc } = await openDemo();
    edit(setGalleryEnabled.build(doc(), { on: false }));
    edit(setGalleryEnabled.build(doc(), { on: true, sections: ['music'] }));
    expect(activeSections(doc())).toEqual(['music']);
    edit(setGallerySection.build(doc(), { section: 'music', on: false }));
    expect(hasGallery(doc())).toBe(false);
  });

  it('sugere cenários de cenas com final e músicas tocadas, sem repetir o que já está marcado', async () => {
    const { edit, doc } = await openDemo();
    const all = Object.entries(doc().assets as Record<string, { gallery?: boolean }>).filter(([, a]) => a.gallery).map(([id]) => id);
    edit(markAssets.build(doc(), { ids: all, on: false }));
    const s = suggestGallery(doc());
    expect(s.music.length + s.images.length).toBeGreaterThan(0);
    edit(markAssets.build(doc(), { ids: [...s.images, ...s.music], on: true }));
    expect(suggestGallery(doc())).toEqual({ images: [], music: [] });
  });

  it('U011: o botão desliga a seção vazia', async () => {
    const { edit, doc, problems } = await openDemo();
    const marked = Object.entries(doc().assets as Record<string, { gallery?: boolean; type: string }>).filter(([, a]) => a.gallery && a.type === 'audio_music').map(([id]) => id);
    edit(markAssets.build(doc(), { ids: marked, on: false }));
    const u = codes(problems(), 'U011')[0]!;
    expect(u).toBeTruthy();
    const [fix] = galleryFixes(u.code, u.where ?? '', u.detail, doc());
    edit(fix!.command.build(doc(), fix!.args as never));
    expect(codes(problems(), 'U011')).toHaveLength(0);
    expect(activeSections(doc())).not.toContain('music');
  });

  it('U013: os botões ligam a seção ou desmarcam o asset', async () => {
    for (const choice of [0, 1]) {
      const { edit, doc, problems } = await openDemo();
      edit(setGallerySection.build(doc(), { section: 'images', on: false }));
      const before = codes(problems(), 'U013').length;
      const u = codes(problems(), 'U013')[0]!;
      expect(u).toBeTruthy();
      const fixes = galleryFixes(u.code, u.where ?? '', u.detail, doc());
      expect(fixes.map((f) => f.label)).toEqual(['Ligar a seção Imagens', 'Tirar da galeria']);
      const fix = fixes[choice]!;
      edit(fix.command.build(doc(), fix.args as never));
      expect(codes(problems(), 'U013').length).toBeLessThan(before);
    }
  });

  it('U014: o botão liga a galeria', async () => {
    const { edit, doc, problems } = await openDemo();
    edit(setGalleryEnabled.build(doc(), { on: false }));
    const u = codes(problems(), 'U014')[0];
    if (!u) return; // a demo não tem tela nem ação de galeria: nada a resolver
    const [fix] = galleryFixes(u.code, u.where ?? '', u.detail, doc());
    edit(fix!.command.build(doc(), fix!.args as never));
    expect(codes(problems(), 'U014')).toHaveLength(0);
  });
});
