/** Resultado da leitura de uma mídia: carregou (`ok`) ou o arquivo não está lá / não decodifica (`error`). */
export type MediaStatus = 'ok' | 'error';

/**
 * Cache em memória das miniaturas (F2.1, #289): lembra o que já carregou ou falhou, para a lista não piscar nem
 * pedir o mesmo arquivo de novo ao remontar, e uma "versão" por asset que sobe quando o arquivo é trocado
 * (F4.1) e muda a URL. Descarta o mais antigo ao passar do limite.
 */
export class MediaCache {
  private readonly status = new Map<string, MediaStatus>();
  private readonly versions = new Map<string, number>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly limit = 500) {}

  get(url: string): MediaStatus | undefined {
    const s = this.status.get(url);
    if (s !== undefined) {
      this.status.delete(url);
      this.status.set(url, s); // mais recente
    }
    return s;
  }

  set(url: string, s: MediaStatus): void {
    this.status.delete(url);
    this.status.set(url, s);
    while (this.status.size > this.limit) this.status.delete(this.status.keys().next().value as string);
  }

  version(path: string): number {
    return this.versions.get(path) ?? 0;
  }

  /** O arquivo do asset mudou: a próxima URL é outra e o resultado antigo deixa de valer. */
  bump(path: string): void {
    this.versions.set(path, this.version(path) + 1);
    this.listeners.forEach((l) => l());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get size(): number {
    return this.status.size;
  }

  clear(): void {
    this.status.clear();
    this.versions.clear();
    this.listeners.forEach((l) => l());
  }
}

/** Cache único do Studio. */
export const mediaCache = new MediaCache();
