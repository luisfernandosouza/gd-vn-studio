import { assetsOf } from '../assets/model';
import type { LogicalDocument } from '../document';
import { useMedia } from '../media';

/** URL de uma imagem do projeto na área de edição, ou `null` (sem arquivo ou fora do app). */
export function useAssetUrl(doc: LogicalDocument): (assetId: string) => string | null {
  const media = useMedia();
  return (id) => {
    const path = assetsOf(doc)[id]?.path;
    return path ? (media?.urlFor(path) ?? null) : null;
  };
}
