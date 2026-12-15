import { useState } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { searchSteps } from './search';

/** Busca de texto na cena ou no projeto, com "Ir até lá" (F5.2, #316): o clique abre a cena e seleciona o passo. */
export function SearchBar({ doc, sceneId, onGo }: { doc: LogicalDocument; sceneId: string; onGo: (sceneId: string, nodeId: string) => void }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'scene' | 'project'>('scene');
  const hits = searchSteps(doc, query, scope === 'scene' ? sceneId : undefined);
  return (
    <div className="se-search" role="search">
      <input type="search" aria-label={t('studio/scene/search/label')} placeholder={t('studio/scene/search/placeholder')} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
      <select aria-label={t('studio/scene/search/scope')} value={scope} onChange={(e) => setScope(e.target.value as 'scene' | 'project')}>
        <option value="scene">{t('studio/scene/search/this_scene')}</option>
        <option value="project">{t('studio/scene/search/project')}</option>
      </select>
      {query.trim() !== '' && (
        <div className="se-search-results" role="status">
          {hits.length === 0 ? (
            <p>{t('studio/scene/search/none')}</p>
          ) : (
            <>
              <p>{t('studio/scene/search/count', { count: hits.length })}</p>
              <ul>
                {hits.map((h) => (
                  <li key={`${h.sceneId}/${h.nodeId}`}>
                    <button type="button" onClick={() => onGo(h.sceneId, h.nodeId)}>
                      <strong>{h.sceneTitle}</strong> · {t('studio/scene/search/step', { n: h.step })}: {h.snippet}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
