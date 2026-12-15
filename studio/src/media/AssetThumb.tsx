import './media.css';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { IconButton } from '../ui';
import { mediaCache } from './cache';
import { useMedia } from './media-context';

const IMAGE_TYPES = new Set(['image', 'background', 'sprite']);

export interface AssetThumbProps {
  /** `path` do asset em `assets.json` (relativo à pasta `assets/`). */
  path: string;
  /** `type` do asset: `image`, `background`, `sprite`, `audio_*`, `font`… */
  type: string;
  /** Nome do asset para o leitor de tela e a dica. */
  alt: string;
  /** Lado da miniatura em pixels (quadrada). */
  size?: number;
  /** Para áudio, mostra o botão de ouvir. */
  playable?: boolean;
}

/**
 * Miniatura de um asset do projeto (F2.1, #289): imagem pelo protocolo local, "Aa" para fonte e ♪ para som (com
 * botão de ouvir, se `playable`). Quando o arquivo não existe ou não abre, mostra o aviso em vez de um quadro vazio.
 * O resultado fica no `mediaCache`: ao voltar à lista a miniatura já nasce no estado certo.
 */
export function AssetThumb({ path, type, alt, size = 64, playable = false }: AssetThumbProps) {
  const media = useMedia();
  const url = media?.urlFor(path) ?? null;
  if (IMAGE_TYPES.has(type)) return url ? <ImageThumb key={url} url={url} alt={alt} size={size} /> : <Missing alt={alt} size={size} />;
  if (type.startsWith('audio')) return <AudioThumb url={url} alt={alt} size={size} playable={playable} />;
  return (
    <span className="asset-thumb asset-thumb-glyph" style={{ width: size, height: size }} role="img" aria-label={alt} title={alt}>
      {type === 'font' ? 'Aa' : '📄'}
    </span>
  );
}

function Missing({ alt, size }: { alt: string; size: number }) {
  const t = useT();
  const text = t('studio/media/missing', { name: alt });
  return (
    <span className="asset-thumb asset-thumb-missing" style={{ width: size, height: size }} role="img" aria-label={text} title={text}>
      🖼
    </span>
  );
}

/** Uma imagem por URL (a `key` é a URL: trocar o arquivo recomeça o estado). */
function ImageThumb({ url, alt, size }: { url: string; alt: string; size: number }) {
  const [failed, setFailed] = useState(mediaCache.get(url) === 'error');
  if (failed) return <Missing alt={alt} size={size} />;
  return (
    <span className="asset-thumb" style={{ width: size, height: size }}>
      <img
        src={url}
        alt={alt}
        title={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => mediaCache.set(url, 'ok')}
        onError={() => {
          mediaCache.set(url, 'error');
          setFailed(true);
        }}
      />
    </span>
  );
}

function AudioThumb({ url, alt, size, playable }: { url: string | null; alt: string; size: number; playable: boolean }) {
  const t = useT();
  const player = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => () => player.current?.pause(), []);
  const toggle = (): void => {
    if (!url) return;
    if (playing) {
      player.current?.pause();
      setPlaying(false);
      return;
    }
    player.current ??= new Audio();
    const audio = player.current;
    if (audio.src !== url) audio.src = url;
    audio.currentTime = 0;
    audio.onended = () => setPlaying(false);
    audio.onerror = () => setPlaying(false);
    void audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };
  return (
    <span className="asset-thumb asset-thumb-glyph" style={{ width: size, height: size }} title={alt}>
      {playable && url ? <IconButton label={t(playing ? 'studio/media/stop' : 'studio/media/play', { name: alt })} icon={playing ? '■' : '▶'} onClick={toggle} /> : <span role="img" aria-label={alt}>♪</span>}
    </span>
  );
}
