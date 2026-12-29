import './media.css';
import { useState, type ReactNode } from 'react';
import { mediaCache } from './cache';
import { useMedia } from './media-context';

/**
 * Imagem de um asset que preenche o espaço do pai (F4.6, #311): o canvas do Editor de telas mostra a arte de
 * verdade. Sem projeto aberto, sem arquivo ou com erro de leitura, mostra o `fallback` (o nome do asset).
 */
export function MediaImage({ path, alt, fallback }: { path: string; alt: string; fallback: ReactNode }) {
  const media = useMedia();
  const url = media?.urlFor(path) ?? null;
  return url ? <LoadedImage key={url} url={url} alt={alt} fallback={fallback} /> : <>{fallback}</>;
}

function LoadedImage({ url, alt, fallback }: { url: string; alt: string; fallback: ReactNode }) {
  const [failed, setFailed] = useState(mediaCache.get(url) === 'error');
  if (failed) return <>{fallback}</>;
  return (
    <img
      className="media-image"
      src={url}
      alt={alt}
      draggable={false}
      onLoad={() => mediaCache.set(url, 'ok')}
      onError={() => {
        mediaCache.set(url, 'error');
        setFailed(true);
      }}
    />
  );
}
