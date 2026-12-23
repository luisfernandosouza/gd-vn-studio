/**
 * Política única de leitura de ZIP, usada pela CLI e pelo Studio (Plugin SDK §2.1, §2.3): que caminhos de
 * entrada são aceitos e quanto um arquivo pode ocupar depois de aberto. Sem dependências do Node, para o
 * Studio poder importar.
 */

export interface ZipLimits {
  /** Tamanho do arquivo ZIP. */
  maxArchiveBytes: number;
  maxEntries: number;
  /** Soma dos tamanhos descompactados. */
  maxTotalBytes: number;
  /** Razão máxima entre o total descompactado e o arquivo, conferida acima de `ratioFloorBytes`. */
  maxRatio: number;
  ratioFloorBytes: number;
}

const MB = 1024 * 1024;

/** Limites de um `.vnplugin`. */
export const PACKAGE_LIMITS: ZipLimits = {
  maxArchiveBytes: 100 * MB,
  maxEntries: 5000,
  maxTotalBytes: 256 * MB,
  maxRatio: 100,
  ratioFloorBytes: 16 * MB,
};

/** Arquivos que o próprio produto baixa e confere (Godot) ou gera (export do macOS): só os caminhos são conferidos. */
export const TRUSTED_ARCHIVE_LIMITS: ZipLimits = {
  maxArchiveBytes: Infinity,
  maxEntries: Infinity,
  maxTotalBytes: Infinity,
  maxRatio: Infinity,
  ratioFloorBytes: 0,
};

/** Por que um caminho de entrada não pode ser gravado numa pasta, ou `undefined` se pode. */
export function unsafePathReason(path: string): string | undefined {
  if (path === '') return 'nome vazio';
  if (path.includes('\0')) return 'caractere nulo';
  if (path.includes('\\')) return 'barra invertida';
  if (path.startsWith('/')) return 'caminho absoluto';
  if (path.includes(':')) return 'dois-pontos (unidade ou fluxo do Windows)';
  for (const part of path.replace(/\/$/, '').split('/')) {
    if (part === '') return 'pasta sem nome';
    if (part === '.' || part === '..') return 'sai da pasta do pacote';
    // o Windows descarta pontos e espaços no fim: `.. ` e `...` viram `..`
    if (/[. ]$/.test(part)) return 'pasta ou arquivo terminado em ponto ou espaço';
  }
  return undefined;
}

export class ZipPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipPolicyError';
  }
}

/**
 * Conferidor de um arquivo: chame `add` para cada entrada do diretório central (pastas inclusive) antes de
 * descompactar. Lança `ZipPolicyError` no primeiro problema.
 */
export function zipChecker(limits: ZipLimits, archiveBytes: number): { add(path: string, size: number): void } {
  if (archiveBytes > limits.maxArchiveBytes) throw new ZipPolicyError(`o arquivo passa de ${limits.maxArchiveBytes / MB} MB`);
  const seen = new Set<string>();
  let total = 0;
  return {
    add(path, size) {
      const reason = unsafePathReason(path);
      if (reason) throw new ZipPolicyError(`caminho não permitido (${reason}): ${path}`);
      // sem diferenciar maiúsculas: no Windows e no macOS um arquivo sobrescreveria o outro
      const key = path.toLowerCase();
      if (seen.has(key)) throw new ZipPolicyError(`entrada repetida: ${path}`);
      seen.add(key);
      if (seen.size > limits.maxEntries) throw new ZipPolicyError(`mais de ${limits.maxEntries} arquivos`);
      total += size;
      if (total > limits.maxTotalBytes) throw new ZipPolicyError(`descompactado, passa de ${limits.maxTotalBytes / MB} MB`);
      if (total > limits.ratioFloorBytes && total > archiveBytes * limits.maxRatio) {
        throw new ZipPolicyError(`compressão suspeita (mais de ${limits.maxRatio} vezes o tamanho do arquivo)`);
      }
    },
  };
}
