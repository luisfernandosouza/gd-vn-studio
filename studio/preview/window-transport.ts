/**
 * Transporte do Preview em janela (PP §1.2): WebSocket em `127.0.0.1:<porta>`, um quadro de texto por mensagem
 * JSON-RPC. O runtime nativo abre o servidor depois de subir, então o Studio tenta de novo até o prazo.
 * Fechamentos com 4401 (token errado ou sem `hello` em 5 s) e 4409 (outra conexão já ativa) chegam em `onclose`.
 */
import type { PreviewTransport } from './client';

export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null;
  onerror: (() => void) | null;
  send(text: string): void;
  close(code?: number): void;
}

export type SocketFactory = (url: string) => SocketLike;

export interface WindowTransportOptions {
  port: number;
  /** Por quanto tempo tentar conectar enquanto o runtime sobe. */
  connectTimeoutMs?: number;
  retryMs?: number;
  createSocket?: SocketFactory;
  /** O processo do runtime morreu? Para de tentar antes do prazo. */
  alive?: () => Promise<boolean>;
}

export class WindowTransport implements PreviewTransport {
  onmessage: ((text: string) => void) | null = null;
  /** O runtime fechou a conexão (ou o processo morreu antes de conectar). */
  onclose: ((code: number, reason: string) => void) | null = null;
  private socket: SocketLike | null = null;
  private readonly queue: string[] = [];
  private open = false;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly deadline: number;

  constructor(private readonly o: WindowTransportOptions) {
    this.deadline = Date.now() + (o.connectTimeoutMs ?? 15_000);
    this.attempt();
  }

  private attempt(): void {
    if (this.closed) return;
    const create = this.o.createSocket ?? ((url) => new WebSocket(url) as unknown as SocketLike);
    const socket = create(`ws://127.0.0.1:${this.o.port}`);
    this.socket = socket;
    let everOpened = false;
    let settled = false;
    // Conexão recusada: o navegador dispara `error` e `close`; o Node (undici) pode disparar só `error`.
    // Uma tentativa falha conta uma vez, venha de onde vier.
    const failBeforeOpen = () => {
      if (settled || this.closed || everOpened) return;
      settled = true;
      void this.retry();
    };
    socket.onopen = () => {
      everOpened = true;
      this.open = true;
      for (const text of this.queue.splice(0)) socket.send(text);
    };
    socket.onmessage = (ev) => {
      if (typeof ev.data === 'string') this.onmessage?.(ev.data);
    };
    socket.onerror = failBeforeOpen;
    socket.onclose = (ev) => {
      if (this.closed) return;
      if (everOpened) {
        if (settled) return;
        settled = true;
        this.open = false;
        this.onclose?.(ev.code, ev.reason ?? '');
        return;
      }
      failBeforeOpen();
    };
  }

  private async retry(): Promise<void> {
    if (this.closed) return;
    const alive = this.o.alive ? await this.o.alive().catch(() => true) : true;
    if (this.closed) return;
    if (!alive || Date.now() >= this.deadline) {
      this.onclose?.(1006, alive ? 'o runtime não abriu a porta a tempo' : 'o runtime encerrou antes de conectar');
      return;
    }
    this.timer = setTimeout(() => this.attempt(), this.o.retryMs ?? 150);
  }

  send(text: string): void {
    if (this.open && this.socket) this.socket.send(text);
    else this.queue.push(text);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.onmessage = null;
    try {
      this.socket?.close(1000);
    } catch {
      // já fechado
    }
  }
}
