import { joinPath, type ProjectFs } from '../project-manager/fs';
import { formatJson } from '../project-manager/json';
import { EDITOR_DIR } from '../project-manager/layout';

/**
 * Histórico de versões do projeto (Req §8; M7-07). Fica em `.vnstudio/history/`, fora do Git:
 *
 * - `objects/<2 primeiros do hash>/<hash>`: o texto de cada arquivo, guardado uma vez por hash (SHA-256);
 * - `points/<id>.json`: o ponto, um manifesto `arquivo → hash`. Pontos seguidos só custam o que mudou.
 *
 * Um ponto só existe quando o manifesto é gravado, e ele é gravado por último (de forma atômica): um
 * travamento no meio deixa no máximo objetos órfãos, que a próxima limpeza recolhe.
 */
export const HISTORY_DIR = `${EDITOR_DIR}/history`;
const OBJECTS_DIR = `${HISTORY_DIR}/objects`;
const POINTS_DIR = `${HISTORY_DIR}/points`;
const JOURNAL = `${EDITOR_DIR}/journal.json`;

/** `auto`: sessão, migração, plugin; `named`: dado pelo autor; `build`: antes de um build; `restore`: criado ao restaurar. */
export type PointKind = 'auto' | 'named' | 'build' | 'restore';

export interface HistoryPoint {
  id: string;
  kind: PointKind;
  /** Nome dado pelo autor (pontos nomeados). */
  name?: string;
  /** Motivo de um ponto automático (`session`, `migration`, `plugin-install`, `before-restore`, `recovery`…). */
  reason?: string;
  /** Milissegundos desde 1970. */
  at: number;
  /** Ponto de onde esta restauração veio. */
  restoredFrom?: string;
  /** `build_id` de cada build gerado a partir deste ponto (BS §9.3): diz qual estado do projeto produziu o build enviado. */
  buildIds?: string[];
  /** Caminho relativo → hash do conteúdo. */
  files: Record<string, string>;
}

export const DAY_MS = 86_400_000;
/** Pontos automáticos ficam 30 dias; depois, um por semana (Req §8). */
export const AUTO_KEEP_DAYS = 30;

/** Pastas que não entram no histórico: o próprio editor, o Git, saídas e dependências, plugins e arquivos de arte. */
const SKIPPED_DIRS = new Set(['.vnstudio', '.git', 'build', 'node_modules', 'plugins', 'assets']);
const TRACKED_FILE = /\.json$/i;

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Os arquivos de conteúdo do projeto (JSON), relativos à raiz, em ordem. */
export async function collectTrackedFiles(fs: ProjectFs, root: string, dir = '', out: string[] = []): Promise<string[]> {
  const abs = dir ? joinPath(root, dir) : root;
  if (!(await fs.exists(abs))) return out;
  for (const entry of await fs.readDir(abs)) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDir) {
      if (!SKIPPED_DIRS.has(entry.name)) await collectTrackedFiles(fs, root, rel, out);
    } else if (TRACKED_FILE.test(entry.name)) out.push(rel);
  }
  return out;
}

const objectPath = (root: string, hash: string) => joinPath(root, OBJECTS_DIR, hash.slice(0, 2), hash);
const pointPath = (root: string, id: string) => joinPath(root, POINTS_DIR, `${id}.json`);

export async function listPoints(fs: ProjectFs, root: string): Promise<HistoryPoint[]> {
  const dir = joinPath(root, POINTS_DIR);
  if (!(await fs.exists(dir))) return [];
  const points: HistoryPoint[] = [];
  for (const entry of await fs.readDir(dir)) {
    if (entry.isDir || !entry.name.endsWith('.json')) continue;
    try {
      const point = JSON.parse(await fs.readText(joinPath(dir, entry.name))) as HistoryPoint;
      if (typeof point?.id === 'string' && point.files && typeof point.at === 'number') points.push(point);
    } catch {
      // manifesto ilegível: não é um ponto
    }
  }
  return points.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
}

export interface CreatePointOptions {
  kind: PointKind;
  name?: string;
  reason?: string;
  restoredFrom?: string;
  now?: () => number;
}

const sameFiles = (a: Record<string, string>, b: Record<string, string>) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
};

/**
 * Guarda o estado atual do projeto. Um ponto automático idêntico ao último não é criado (devolve o
 * último); nomeados, de build e de restauração sempre criam, porque marcam um momento.
 */
export async function createPoint(fs: ProjectFs, root: string, options: CreatePointOptions): Promise<HistoryPoint> {
  const files: Record<string, string> = {};
  for (const rel of await collectTrackedFiles(fs, root)) {
    const text = await fs.readText(joinPath(root, rel));
    const hash = await sha256(text);
    files[rel] = hash;
    const path = objectPath(root, hash);
    if (!(await fs.exists(path))) await fs.writeText(path, text);
  }
  const existing = await listPoints(fs, root);
  const last = existing[0];
  if (options.kind === 'auto' && last && sameFiles(last.files, files)) return last;
  const at = (options.now ?? Date.now)();
  let id = `${String(at).padStart(13, '0')}-${(await sha256(JSON.stringify(files) + (options.name ?? ''))).slice(0, 6)}`;
  for (let n = 2; existing.some((p) => p.id === id); n++) id = `${id.replace(/\.\d+$/, '')}.${n}`;
  const point: HistoryPoint = { id, kind: options.kind, at, files };
  if (options.name !== undefined) point.name = options.name;
  if (options.reason !== undefined) point.reason = options.reason;
  if (options.restoredFrom !== undefined) point.restoredFrom = options.restoredFrom;
  await fs.writeText(pointPath(root, id), formatJson(point));
  return point;
}

/** Anota no ponto de `before-build` o `build_id` que ele gerou (BS §9.3). Regrava o manifesto do ponto de forma atômica. */
export async function tagPointWithBuild(fs: ProjectFs, root: string, pointId: string, buildId: string): Promise<void> {
  const path = pointPath(root, pointId);
  const point = JSON.parse(await fs.readText(path)) as HistoryPoint;
  if (point.buildIds?.includes(buildId)) return;
  point.buildIds = [...(point.buildIds ?? []), buildId];
  await fs.writeText(path, formatJson(point));
}

/** Um ponto de segurança que não pode atrapalhar o que o autor está fazendo: erro vira `null`. */
export async function tryCreateAutoPoint(fs: ProjectFs, root: string, reason: string, now?: () => number): Promise<HistoryPoint | null> {
  try {
    return await createPoint(fs, root, { kind: 'auto', reason, now });
  } catch {
    return null;
  }
}

/**
 * Restaura um ponto: guarda antes o estado atual (nada se perde), regrava os arquivos do ponto, apaga os
 * arquivos de conteúdo que ele não tinha e cria **outro ponto** (`restore`) com o resultado. O lote passa
 * pelo diário do autosave (`.vnstudio/journal.json`), então um travamento no meio é refeito ao reabrir.
 * Quem chama grava o que estiver pendente antes e recarrega o documento depois.
 */
export async function restorePoint(fs: ProjectFs, root: string, id: string, now?: () => number): Promise<HistoryPoint> {
  const target = (await listPoints(fs, root)).find((p) => p.id === id);
  if (!target) throw new Error(`Ponto ${id} não encontrado.`);
  await createPoint(fs, root, { kind: 'auto', reason: 'before-restore', now });
  const writes: Record<string, string> = {};
  for (const [rel, hash] of Object.entries(target.files)) {
    const text = await fs.readText(objectPath(root, hash));
    const current = (await fs.exists(joinPath(root, rel))) ? await fs.readText(joinPath(root, rel)) : null;
    if (current !== text) writes[rel] = text;
  }
  const deletes = (await collectTrackedFiles(fs, root)).filter((rel) => !(rel in target.files));
  if (Object.keys(writes).length || deletes.length) {
    await fs.writeText(joinPath(root, JOURNAL), formatJson({ writes, deletes }));
    for (const [rel, text] of Object.entries(writes)) await fs.writeText(joinPath(root, rel), text);
    for (const rel of deletes) await fs.removeFile(joinPath(root, rel));
    await fs.removeFile(joinPath(root, JOURNAL));
  }
  return createPoint(fs, root, { kind: 'restore', restoredFrom: id, now });
}

/** Início (UTC, segunda-feira) da semana de um instante. */
function weekOf(at: number): number {
  const day = Math.floor(at / DAY_MS);
  return day - ((day + 3) % 7);
}

/** Quais pontos a retenção mantém (Req §8): tudo que não é automático; dos automáticos, 30 dias e depois um por semana (o mais recente). */
export function pointsToKeep(points: readonly HistoryPoint[], now: number): Set<string> {
  const keep = new Set<string>();
  const seenWeeks = new Set<number>();
  for (const p of [...points].sort((a, b) => b.at - a.at)) {
    if (p.kind !== 'auto' || now - p.at <= AUTO_KEEP_DAYS * DAY_MS) {
      keep.add(p.id);
      continue;
    }
    const week = weekOf(p.at);
    if (!seenWeeks.has(week)) {
      seenWeeks.add(week);
      keep.add(p.id);
    }
  }
  return keep;
}

/** Aplica a retenção e recolhe os objetos que nenhum ponto usa mais. Devolve quantos pontos e objetos saíram. */
export async function applyRetention(fs: ProjectFs, root: string, now: number = Date.now()): Promise<{ points: number; objects: number }> {
  const points = await listPoints(fs, root);
  const keep = pointsToKeep(points, now);
  let removedPoints = 0;
  for (const p of points) {
    if (keep.has(p.id)) continue;
    await fs.removeFile(pointPath(root, p.id));
    removedPoints++;
  }
  const used = new Set(points.filter((p) => keep.has(p.id)).flatMap((p) => Object.values(p.files)));
  let removedObjects = 0;
  for (const { hash } of await listObjects(fs, root)) {
    if (used.has(hash)) continue;
    await fs.removeFile(objectPath(root, hash));
    removedObjects++;
  }
  return { points: removedPoints, objects: removedObjects };
}

async function listObjects(fs: ProjectFs, root: string): Promise<{ hash: string; path: string }[]> {
  const base = joinPath(root, OBJECTS_DIR);
  if (!(await fs.exists(base))) return [];
  const out: { hash: string; path: string }[] = [];
  for (const shard of await fs.readDir(base)) {
    if (!shard.isDir) continue;
    for (const file of await fs.readDir(joinPath(base, shard.name))) if (!file.isDir) out.push({ hash: file.name, path: joinPath(base, shard.name, file.name) });
  }
  return out;
}

/** Espaço usado pelo histórico, em bytes (aparece nas preferências do projeto). */
export async function historySize(fs: ProjectFs, root: string): Promise<number> {
  const enc = new TextEncoder();
  let total = 0;
  for (const { path } of await listObjects(fs, root)) total += enc.encode(await fs.readText(path)).length;
  const dir = joinPath(root, POINTS_DIR);
  if (await fs.exists(dir)) for (const e of await fs.readDir(dir)) if (!e.isDir) total += enc.encode(await fs.readText(joinPath(dir, e.name))).length;
  return total;
}
