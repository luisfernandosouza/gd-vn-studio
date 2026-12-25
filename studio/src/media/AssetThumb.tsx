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
  if (type.startsWith('audio')) return <AudioThumb key={url} url={url} path={path} alt={alt} size={size} playable={playable} />;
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

/** O som que toca agora: ouvir outro, em qualquer lugar do Studio, para este. */
let stopCurrent: (() => void) | null = null;

const AUDIO_MIME: Record<string, string> = { ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav' };

type AudioState = 'idle' | 'playing' | 'failed';

/** Botão de ouvir de um som (a `key` é a URL: trocar o asset ou o arquivo para o som antigo e recomeça o estado). */
function AudioThumb({ url, path, alt, size, playable }: { url: string | null; path: string; alt: string; size: number; playable: boolean }) {
  const t = useT();
  const media = useMedia();
  const stopRef = useRef<(() => void) | null>(null);
  const [state, setState] = useState<AudioState>('idle');
  useEffect(() => () => stopRef.current?.(), []);
  const play = async (): Promise<void> => {
    if (!url) return;
    stopCurrent?.();
    const audio = new Audio();
    let blob: string | null = null;
    let live = true;
    const end = (next: AudioState): void => {
      if (!live) return;
      live = false;
      audio.onended = null;
      audio.pause();
      if (blob) URL.revokeObjectURL(blob);
      if (stopCurrent === stop) stopCurrent = null;
      if (stopRef.current === stop) stopRef.current = null;
      setState(next);
    };
    const stop = (): void => end('idle');
    stopCurrent = stop;
    stopRef.current = stop;
    audio.onended = stop;
    setState('playing');
    const attempt = async (src: string): Promise<boolean> => {
      audio.src = src;
      return audio.play().then(
        () => true,
        () => false,
      );
    };
    if (await attempt(url)) return;
    if (!live) return;
    // Nem todo webview toca som direto do protocolo do projeto (WebKitGTK): tenta com os bytes lidos pelo app.
    const bytes = (await media?.bytesFor?.(path)) ?? null;
    if (!live) return;
    if (bytes) {
      blob = URL.createObjectURL(new Blob([bytes as BlobPart], { type: AUDIO_MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? '' }));
      if (await attempt(blob)) return;
    }
    end('failed');
  };
  const label = state === 'playing' ? 'studio/media/stop' : state === 'failed' ? 'studio/media/cant_play' : 'studio/media/play';
  const icon = state === 'playing' ? '■' : state === 'failed' ? '⚠' : '▶';
  return (
    <span className="asset-thumb asset-thumb-glyph" style={{ width: size, height: size }} title={state === 'failed' ? t(label, { name: alt }) : alt}>
      {playable && url ? <IconButton label={t(label, { name: alt })} icon={icon} onClick={() => (state === 'playing' ? stopRef.current?.() : void play())} /> : <span role="img" aria-label={alt}>♪</span>}
    </span>
  );
}
