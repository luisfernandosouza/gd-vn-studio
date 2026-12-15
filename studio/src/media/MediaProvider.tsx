import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { closePreviewProject, openPreviewProject } from '../../preview/native';
import { detectPlatform, type PreviewPlatform } from '../../preview/urls';
import { mediaCache } from './cache';
import { MediaContext, type MediaService } from './media-context';
import { assetUrl } from './url';

/**
 * Serviço de mídia local (F2.1, #289; decisão D4): aponta o protocolo `vnpreview` (que só serve a pasta do projeto
 * aberto) para o projeto e dá as URLs das imagens e dos sons ao Studio. Sem o provedor, as miniaturas mostram o
 * ícone do tipo.
 */
export function MediaProvider({ root, platform, children }: { root: string; platform?: PreviewPlatform; children: ReactNode }) {
  const [openedRoot, setOpenedRoot] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let held = false;
    void openPreviewProject(root).then(() => {
      held = true;
      if (alive) setOpenedRoot(root);
      else void closePreviewProject();
    });
    return () => {
      alive = false;
      if (held) void closePreviewProject();
    };
  }, [root]);
  const [, setTick] = useState(0);
  useEffect(() => mediaCache.subscribe(() => setTick((n) => n + 1)), []);
  const plat = useMemo(() => platform ?? detectPlatform(), [platform]);
  const ready = openedRoot === root;
  const service = useMemo<MediaService>(() => ({ urlFor: (path) => (ready ? assetUrl(path, plat, mediaCache.version(path)) : null) }), [ready, plat]);
  return <MediaContext.Provider value={service}>{children}</MediaContext.Provider>;
}
