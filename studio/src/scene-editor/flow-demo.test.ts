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
    for (const scene of scenes) {
      const rows = flowOrder(scene.nodes, scene.start);
      expect(rows.map((r) => r.node.id).sort()).toEqual(scene.nodes.map((n) => n.id).sort());
      expect(rows.filter((r) => r.unreachable)).toEqual([]);
      expect(rows[0]?.node.id).toBe(scene.start ?? scene.nodes[0]?.id);
      expect(rows.filter((r) => r.via !== undefined).every((r) => r.depth > 0)).toBe(true);
    }
  });
});
