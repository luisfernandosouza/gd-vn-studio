/// <reference types="node" />
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PROJECT_ROOT, demoMemoryFs } from '../../preview/testing';
import { loadLogicalDocument } from '../document';
import { openProject } from '../project-manager/open';
import { flowOrder } from './flow';
import type { SceneNode } from './nodes';

describe('F3.9: o Roteiro nas cenas da demo', () => {
  it('lista cada passo uma vez, sem inalcançáveis, e cada passo vem depois de quem o abre', async () => {
    const fs = demoMemoryFs();
    const opened = await openProject(fs, PROJECT_ROOT);
    if (opened.status !== 'opened') throw new Error('demo não abriu');
    const { doc } = await loadLogicalDocument(fs, opened.project);
    const scenes = Object.values(doc.scenes) as unknown as { id: string; start?: string; nodes: SceneNode[] }[];
    expect(scenes).toHaveLength(5);
    // ordem jogada, escrita à mão a partir de cada cena (índice do passo no array; "." = um nível de recuo):
    // Encontro: a escolha abre 3 ramos; "Só quero conversar" também é a saída de erro do minijogo, por isso fica como ramo da
    // escolha e o minijogo mostra "vindo de" nela; o passo 13 junta os ramos de conversa e sorvete.
    const expected: Record<string, string> = {
      Chegada: '0 1 2',
      'Encontro no trem': '0 1 2 3 4 5 .6 ..7 ..8 ..9 ..10 .11 .12 13 14',
      'O mestre pescador': '0 1 2 .4 .3 5 6',
      'Um dia tranquilo': '0 1 2 .3 .4 .5',
      'O festival': '0 1 2',
    };
    for (const scene of scenes) {
      const title = (scene as unknown as { title: string }).title;
      const rows = flowOrder(scene.nodes, scene.start);
      const got = rows.map((r) => `${'.'.repeat(r.depth)}${scene.nodes.findIndex((n) => n.id === r.node.id)}`).join(' ');
      expect(got, title).toBe(expected[title]);
    }
    for (const scene of scenes) {
      const rows = flowOrder(scene.nodes, scene.start);
      expect(rows.map((r) => r.node.id).sort()).toEqual(scene.nodes.map((n) => n.id).sort());
      expect(rows.filter((r) => r.unreachable)).toEqual([]);
      expect(rows[0]?.node.id).toBe(scene.start ?? scene.nodes[0]?.id);
      expect(rows.filter((r) => r.via !== undefined).every((r) => r.depth > 0)).toBe(true);
    }
  });
});
