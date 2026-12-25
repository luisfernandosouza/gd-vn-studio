import { createContext, useContext } from 'react';

export interface MediaService {
  /** URL do asset (caminho de `assets.json`) ou `null` se o caminho for recusado ou o serviço ainda não abriu. */
  urlFor: (path: string) => string | null;
  /** Bytes do asset lidos pelo app, sem o protocolo; `null` se o caminho for recusado ou o arquivo não abrir. */
  bytesFor?: (path: string) => Promise<Uint8Array | null>;
}

export const MediaContext = createContext<MediaService | null>(null);

/** O serviço de mídia, ou `null` fora do provedor (testes, telas sem projeto). */
export function useMedia(): MediaService | null {
  return useContext(MediaContext);
}
