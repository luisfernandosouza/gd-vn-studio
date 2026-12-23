import { useStore } from 'zustand';
import type { DocumentStore } from '../document/store';
import { useT } from '../i18n';

const IMAGE_TYPES = new Set(['image', 'background', 'sprite']);

export interface Counts {
  chapters: number;
  scenes: number;
  characters: number;
  /** Só com o documento aberto: os arquivos lidos ao abrir não separam os tipos de asset. */
  images?: number;
}

function CountList({ counts }: { counts: Counts }) {
  const t = useT();
  return (
    <ul className="summary-counts">
      <li>{t('studio/project/chapters', { count: counts.chapters })}</li>
      <li>{t('studio/project/scenes', { count: counts.scenes })}</li>
      <li>{t('studio/project/characters', { count: counts.characters })}</li>
      {counts.images !== undefined && <li>{t('studio/project/images', { count: counts.images })}</li>}
    </ul>
  );
}

function LiveCounts({ store }: { store: DocumentStore }) {
  const chapters = useStore(store, (s) => Object.keys(s.doc.chapters).length);
  const scenes = useStore(store, (s) => Object.keys(s.doc.scenes).length);
  const characters = useStore(store, (s) => Object.keys(s.doc.characters).length);
  const images = useStore(store, (s) => Object.values(s.doc.assets).filter((a) => IMAGE_TYPES.has(String((a as { type?: unknown }).type))).length);
  return <CountList counts={{ chapters, scenes, characters, images }} />;
}

/**
 * Contadores do resumo (F1.3, #263): com o documento aberto, contam o documento e mudam a cada edição;
 * sem ele, valem os arquivos lidos ao abrir.
 */
export function SummaryCounts({ store, fallback }: { store: DocumentStore | null; fallback: Counts }) {
  return store ? <LiveCounts store={store} /> : <CountList counts={fallback} />;
}
