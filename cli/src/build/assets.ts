/**
 * Processamento de assets e cache de import (Build System §6, tarefa M5-07).
 *
 * - Seleção (§6.1): só entram os assets referenciados pelo bundle compilado, os de `build.icon` e
 *   `build.splash` e os marcados com `always_include`; os demais dão B008 e ficam fora do bundle, da
 *   cópia e de `licenses.json`. O compilador de referência não poda (ver `compileLicenses`), então a poda
 *   é do build: {@link pruneBundle} devolve o bundle que vai de fato para o jogo, com o `content_hash`
 *   refeito.
 * - Conversões (§6.2): WAV de música e voz vira OGG Vorbis qualidade 0,6 (B009); o caminho do asset no
 *   bundle passa a ser o `.ogg`. Sem `ffmpeg` o WAV é mantido e o build avisa.
 * - Import do Godot (§6.2): para cada imagem, música, voz e fonte é escrito um `<arquivo>.import` mínimo
 *   com `compress/mode` conforme `build.textures`, `mipmaps` desligado, `loop` na música, e o campo
 *   `import` do asset sobrescreve campo a campo. Os nomes das chaves foram conferidos no Godot 4.7.2 com
 *   import real (M5-09, BS §15 item 2): o Godot mantém os valores escritos aqui e completa o resto.
 * - Cache (§6.3): {@link AssetCache} guarda as conversões e o `.godot/imported/` do último build com um
 *   índice `{caminho → hash do arquivo + hash das configurações}`.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import type { CompiledBundle } from '../bundle/compile.js';
import { bundleContentHash } from '../bundle/compile.js';
import type { JsonObject } from '../bundle/jcs.js';
import { canonicalize } from '../bundle/jcs.js';

export const ASSET_ROOT = 'res://vn_content/assets/';
/** Qualidade do Vorbis (§6.2): 0,6 na escala do `ffmpeg` (`-q:a`, 0 a 10) é 6. */
export const VORBIS_QUALITY = 6;
/** Qualidade do WebP do modo `lossy` (§6.2). */
export const LOSSY_QUALITY = 0.85;

const obj = (v: unknown): JsonObject => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as JsonObject) : {});
const IMAGE_TYPES = new Set(['background', 'sprite', 'image']);

// ------------------------------------------------------------------ seleção (§6.1)

export interface Selection {
  /** Ids que entram no jogo. */
  keep: Set<string>;
  /** Ids registrados e sem uso (B008), em ordem. */
  unused: string[];
}

/**
 * Ids de asset citados no bundle compilado. As seções `assets` (os próprios registros) e `aliases`
 * (ids antigos) não contam, nem as listas `renamed_from`; fontes de reserva só valem para os idiomas
 * que o build leva (`project.locales` já vem filtrado por `build.locales`).
 */
export function referencedAssets(bundle: JsonObject, registered: Set<string>): Set<string> {
  const found = new Set<string>();
  const locales = new Set<string>(((obj(bundle.project).locales as string[] | undefined) ?? []).map(String));
  const walk = (v: unknown, path: string): void => {
    if (typeof v === 'string') {
      if (registered.has(v)) found.add(v);
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x, path);
    } else if (v !== null && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as JsonObject)) {
        if (k === 'renamed_from') continue;
        if (path === 'theme.fonts.fallbacks' && !locales.has(k)) continue;
        walk(x, path ? `${path}.${k}` : k);
      }
    }
  };
  for (const [k, v] of Object.entries(bundle)) if (k !== 'assets' && k !== 'aliases') walk(v, k);
  return found;
}

/**
 * Escolhe os assets do jogo. `extra` traz o que o bundle não cita (`build.icon`, `build.splash`).
 * `always_include` está no registro do bundle (o compilador copia o asset inteiro, menos `credit`).
 */
export function selectAssets(bundle: JsonObject, extra: Iterable<string> = []): Selection {
  const assets = obj(bundle.assets);
  const registered = new Set(Object.keys(assets).filter((id) => String(obj(assets[id]).path ?? '').startsWith(ASSET_ROOT)));
  const used = referencedAssets(bundle, registered);
  for (const id of extra) if (registered.has(id)) used.add(id);
  // `always_include` também entra antes das substitutas: o plugin que o usa pede o asset pelo mesmo caminho.
  for (const id of registered) if (obj(assets[id]).always_include === true) used.add(id);
  // Modo stream (Data Model §10.4): o jogador pode ligar o filtro, então a substituta de um asset usado é usada (#394).
  // Na edição censurada o compilador já trocou o arquivo e tirou o `replace_with`. A substituta não tem outra (R024).
  for (const id of [...used]) {
    const safe = obj(obj(assets[id]).censored).replace_with;
    if (typeof safe === 'string' && registered.has(safe)) used.add(safe);
  }
  const keep = new Set<string>();
  const unused: string[] = [];
  for (const id of [...registered].sort()) {
    if (used.has(id)) keep.add(id);
    else unused.push(id);
  }
  // O que não é arquivo do projeto (fontes do preset) segue como está.
  for (const id of Object.keys(assets)) if (!registered.has(id)) keep.add(id);
  return { keep, unused };
}

// ------------------------------------------------------------------ plano de conversões (§6.2)

export interface AssetPlan {
  id: string;
  /** Caminho relativo a `assets/` no projeto. */
  from: string;
  /** Caminho relativo a `vn_content/assets/` no jogo. */
  to: string;
  type: string;
  convert?: 'wav-to-ogg';
}

const isWavVoiceOrMusic = (type: string, path: string): boolean => (type === 'audio_music' || type === 'audio_voice') && /\.wav$/i.test(path);

/** Um plano por asset que vira arquivo no jogo. `convertWav: false` mantém o WAV (sem `ffmpeg`). */
export function planAssets(bundle: JsonObject, keep: Set<string>, convertWav: boolean): AssetPlan[] {
  const plans: AssetPlan[] = [];
  // Arquivos que já ocupam um nome no jogo: `tema.wav` convertido não pode cair em cima do `tema.ogg` de outro
  // asset (um dos dois sumia e o jogo tocava o som errado). Sem diferença de maiúsculas, como no Windows e no macOS.
  const taken = new Map<string, string>(); // nome no jogo → arquivo de origem
  for (const id of keep) {
    const path = String(obj(obj(bundle.assets)[id]).path ?? '');
    if (path.startsWith(ASSET_ROOT)) taken.set(path.slice(ASSET_ROOT.length).toLowerCase(), path.slice(ASSET_ROOT.length));
  }
  for (const [id, a] of Object.entries(obj(bundle.assets))) {
    const path = String(obj(a).path ?? '');
    if (!keep.has(id) || !path.startsWith(ASSET_ROOT)) continue;
    const from = path.slice(ASSET_ROOT.length);
    const type = String(obj(a).type ?? '');
    const plan: AssetPlan = { id, from, to: from, type };
    if (convertWav && isWavVoiceOrMusic(type, from)) {
      plan.to = from.replace(/\.wav$/i, '.ogg');
      for (let n = 1; (taken.get(plan.to.toLowerCase()) ?? from) !== from; n++) plan.to = `${from}${n > 1 ? `_${n}` : ''}.ogg`;
      taken.set(plan.to.toLowerCase(), from);
      plan.convert = 'wav-to-ogg';
    }
    plans.push(plan);
  }
  return plans;
}

/**
 * Bundle que vai para o jogo: sem os assets fora do plano (B008), com os caminhos convertidos, o
 * `content_hash` refeito e `licenses.json` só com o que entrou.
 */
export function pruneBundle(compiled: CompiledBundle, keep: Set<string>, plans: AssetPlan[]): CompiledBundle {
  const bundle = JSON.parse(JSON.stringify(compiled.bundle)) as unknown as JsonObject;
  const assets = obj(bundle.assets);
  for (const id of Object.keys(assets)) if (!keep.has(id)) delete assets[id];
  for (const p of plans) if (p.to !== p.from) obj(assets[p.id]).path = ASSET_ROOT + p.to;
  bundle.content_hash = bundleContentHash(bundle);

  const licenses = JSON.parse(JSON.stringify(compiled.licenses)) as unknown as { entries: JsonObject[] };
  const entries: JsonObject[] = [];
  for (const e of licenses.entries ?? []) {
    if (Array.isArray(e.assets)) {
      const left = (e.assets as string[]).filter((id) => keep.has(id));
      if (!left.length) continue;
      e.assets = left;
    }
    entries.push(e);
  }
  licenses.entries = entries;
  return { ...compiled, bundle: bundle as unknown as CompiledBundle['bundle'], licenses: licenses as unknown as CompiledBundle['licenses'] };
}

// ------------------------------------------------------------------ import do Godot (§6.2)

export type ImportParams = Record<string, string | number | boolean>;

function flatten(v: JsonObject, prefix = ''): ImportParams {
  const out: ImportParams = {};
  for (const [k, x] of Object.entries(v)) {
    const key = prefix ? `${prefix}/${k}` : k;
    if (x !== null && typeof x === 'object' && !Array.isArray(x)) Object.assign(out, flatten(x as JsonObject, key));
    else if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') out[key] = x;
  }
  return out;
}

/** Importador do Godot por extensão, e como cada um liga o laço do arquivo inteiro (o WAV não tem `loop`). */
const AUDIO_IMPORTERS: Record<string, { importer: string; type: string; loop: ImportParams }> = {
  ogg: { importer: 'oggvorbisstr', type: 'AudioStreamOggVorbis', loop: { loop: true } },
  mp3: { importer: 'mp3', type: 'AudioStreamMP3', loop: { loop: true } },
  wav: { importer: 'wav', type: 'AudioStreamWAV', loop: { 'edit/loop_mode': 2, 'edit/loop_begin': 0, 'edit/loop_end': -1 } },
};

/** Configuração de import de um asset, ou `undefined` se o Godot usa o padrão (vídeo e sfx sem `import`). */
export function importFor(type: string, path: string, textures: 'lossless' | 'lossy', override: unknown): { importer: string; type: string; params: ImportParams } | undefined {
  const own = flatten(obj(override));
  let base: { importer: string; type: string; params: ImportParams } | undefined;
  if (IMAGE_TYPES.has(type)) {
    const params: ImportParams = {
      'compress/mode': textures === 'lossy' ? 1 : 0,
      'mipmaps/generate': false,
    };
    if (textures === 'lossy') params['compress/lossy_quality'] = LOSSY_QUALITY;
    if (/\.svg$/i.test(path)) params['svg/scale'] = 1;
    base = { importer: 'texture', type: 'CompressedTexture2D', params };
  } else if (type.startsWith('audio_')) {
    const importer = AUDIO_IMPORTERS[(/\.(\w+)$/.exec(path)?.[1] ?? '').toLowerCase()];
    // Efeito sonoro fica no padrão do Godot (§6.2), a não ser que o asset peça outra coisa no campo `import`.
    if (importer && (type !== 'audio_sfx' || Object.keys(own).length)) {
      base = { importer: importer.importer, type: importer.type, params: type === 'audio_music' ? { ...importer.loop } : {} };
    }
  } else if (type === 'font') {
    base = { importer: 'font_data_dynamic', type: 'FontFile', params: { antialiasing: 1, hinting: 1, multichannel_signed_distance_field: false } };
  }
  if (!base) return undefined;
  if (base.importer === 'wav' && 'loop' in own) {
    // `loop` do campo `import` vale para todo formato no Preview; no import do WAV ele se chama `edit/loop_mode`.
    base.params = own.loop === true ? { ...AUDIO_IMPORTERS.wav!.loop } : {};
    delete own.loop;
  }
  return { ...base, params: { ...base.params, ...own } };
}

const gdValue = (v: string | number | boolean): string => (typeof v === 'string' ? JSON.stringify(v) : String(v));

/** Texto do `<arquivo>.import` (o Godot completa `path`, `uid` e `dest_files` ao importar). */
export function importFileText(i: { importer: string; type: string; params: ImportParams }): string {
  const lines = ['[remap]', '', `importer="${i.importer}"`, `type="${i.type}"`, '', '[params]', ''];
  for (const k of Object.keys(i.params).sort()) lines.push(`${k}=${gdValue(i.params[k]!)}`);
  return lines.join('\n') + '\n';
}

// ------------------------------------------------------------------ conversão

export type Converter = (input: string, output: string) => Promise<void>;

/** WAV → OGG Vorbis qualidade 0,6 com `ffmpeg`. */
export const ffmpegConvert: Converter = (input, output) =>
  new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-y', '-v', 'error', '-i', input, '-vn', '-c:a', 'libvorbis', '-q:a', String(VORBIS_QUALITY), output], (err, _o, stderr) =>
      err ? reject(new Error(`ffmpeg falhou ao converter ${input}: ${stderr || err.message}`)) : resolve(),
    );
  });

export function ffmpegAvailable(): Promise<boolean> {
  return new Promise((resolve) => execFile('ffmpeg', ['-version'], (err) => resolve(!err)));
}

// ------------------------------------------------------------------ cache (§6.3)

/** Hash das configurações de import escritas pelo build, por caminho (relativo ao staging); o `save` do cache lê. */
export const SETTINGS_FILE = '.vnstudio-import.json';

const sha = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const fileHash = async (p: string): Promise<string> => sha(await readFile(p));
const posix = (p: string): string => p.split(sep).join('/');

interface ImportEntry {
  file: string;
  settings: string;
  /** Arquivos de `.godot/imported/` (relativos a ele) e o `.import` completo gerado pelo Godot. */
  imported: string[];
}

export interface CacheStats {
  convertedHits: number;
  convertedMisses: number;
  restored: number;
  missed: number;
}

/**
 * `~/.vnstudio/import-cache/<project_id>/<versão do Godot>/`: conversões (`converted/`), `.godot/imported/`
 * do último build (`imported/`) e `index.json` com `{caminho → hash do arquivo + hash das configurações}`.
 * Descartável: apagar só deixa o próximo build mais lento.
 */
export class AssetCache {
  readonly stats: CacheStats = { convertedHits: 0, convertedMisses: 0, restored: 0, missed: 0 };

  constructor(readonly dir: string) {}

  static forProject(projectId: string, godotVersion: string, root = join(homedir(), '.vnstudio', 'import-cache')): AssetCache {
    return new AssetCache(join(root, projectId, godotVersion));
  }

  private get indexPath(): string {
    return join(this.dir, 'index.json');
  }

  private async readIndex(): Promise<Record<string, ImportEntry>> {
    try {
      return JSON.parse(await readFile(this.indexPath, 'utf8')) as Record<string, ImportEntry>;
    } catch {
      return {};
    }
  }

  /** Devolve o arquivo convertido do cache, ou converte e guarda. */
  async converted(input: string, key: string, output: string, convert: Converter): Promise<void> {
    const id = sha(`${await fileHash(input)}|${key}`);
    const cached = join(this.dir, 'converted', id);
    await mkdir(dirname(output), { recursive: true });
    if (existsSync(cached)) {
      this.stats.convertedHits++;
      await copyFile(cached, output);
      return;
    }
    this.stats.convertedMisses++;
    await convert(input, output);
    await mkdir(dirname(cached), { recursive: true });
    await copyFile(output, cached);
  }

  /**
   * Antes do import: restaura no staging o `.godot/imported/` e o `.import` completo das entradas cujo
   * par de hashes (arquivo, configurações) não mudou.
   */
  async restore(staging: string): Promise<void> {
    const index = await this.readIndex();
    for (const [path, e] of Object.entries(index)) {
      const abs = join(staging, ...path.split('/'));
      const importFile = `${abs}.import`;
      if (!existsSync(abs) || !existsSync(importFile)) continue;
      const settings = sha(await readFile(importFile, 'utf8'));
      if ((await fileHash(abs)) !== e.file || settings !== e.settings) {
        this.stats.missed++;
        continue;
      }
      const cachedImport = join(this.dir, 'imported', 'meta', ...`${path}.import`.split('/'));
      if (!existsSync(cachedImport) || !e.imported.every((f) => existsSync(join(this.dir, 'imported', 'files', ...f.split('/'))))) {
        this.stats.missed++;
        continue;
      }
      await copyFile(cachedImport, importFile);
      for (const f of e.imported) {
        const dst = join(staging, '.godot', 'imported', ...f.split('/'));
        await mkdir(dirname(dst), { recursive: true });
        await copyFile(join(this.dir, 'imported', 'files', ...f.split('/')), dst);
      }
      this.stats.restored++;
    }
    for (const path of await stagedImportables(staging)) if (!(path in index)) this.stats.missed++;
  }

  /** Depois do import: guarda o `.godot/imported/` do build e refaz o índice (entradas de arquivos que sumiram saem). */
  async save(staging: string): Promise<void> {
    const index: Record<string, ImportEntry> = {};
    let written: Record<string, string> = {};
    try {
      written = JSON.parse(await readFile(join(staging, SETTINGS_FILE), 'utf8')) as Record<string, string>;
    } catch {
      /* sem o arquivo não há o que guardar */
    }
    await rm(join(this.dir, 'imported'), { recursive: true, force: true });
    for (const path of await stagedImportables(staging)) {
      const abs = join(staging, ...path.split('/'));
      const importFile = `${abs}.import`;
      const text = await readFile(importFile, 'utf8');
      const imported = [...text.matchAll(/res:\/\/\.godot\/imported\/([^"]+)"/g)].map((m) => m[1]!);
      if (!imported.length || !imported.every((f) => existsSync(join(staging, '.godot', 'imported', ...f.split('/'))))) continue;
      // O hash das configurações é o do `.import` que o Build System escreveu, antes de o Godot completá-lo.
      const settings = written[path];
      if (!settings) continue;
      for (const f of imported) {
        const dst = join(this.dir, 'imported', 'files', ...f.split('/'));
        await mkdir(dirname(dst), { recursive: true });
        await copyFile(join(staging, '.godot', 'imported', ...f.split('/')), dst);
      }
      const meta = join(this.dir, 'imported', 'meta', ...`${path}.import`.split('/'));
      await mkdir(dirname(meta), { recursive: true });
      await writeFile(meta, text, 'utf8');
      index[path] = { file: await fileHash(abs), settings, imported };
    }
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.indexPath, canonicalize(index as unknown as JsonObject), 'utf8');
  }
}

/** Caminhos (relativos ao staging, em `/`) dos arquivos de `vn_content/assets/` que têm `.import`. */
async function stagedImportables(staging: string): Promise<string[]> {
  const root = join(staging, 'vn_content', 'assets');
  if (!existsSync(root)) return [];
  const out: string[] = [];
  for (const d of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (d.isFile() && d.name.endsWith('.import')) out.push(posix(relative(staging, join(d.parentPath, d.name))).slice(0, -'.import'.length));
  }
  return out.sort();
}

// ------------------------------------------------------------------ cópia para o staging

export interface ProcessOptions {
  projectDir: string;
  /** Pasta do staging (guarda o hash das configurações de import para o cache). */
  stagingDir: string;
  /** `vn_content/assets` do staging. */
  outDir: string;
  plans: AssetPlan[];
  textures: 'lossless' | 'lossy';
  /** Registro de assets do bundle podado (para o campo `import`). */
  assets: JsonObject;
  cache?: AssetCache;
  convert?: Converter;
}

export interface ProcessResult {
  warnings: string[];
  converted: string[];
}

/** Copia e converte os arquivos do plano, e escreve os `.import`. Arquivo ausente é erro `B005` (quem chama traduz). */
export async function processAssets(o: ProcessOptions): Promise<ProcessResult> {
  const warnings: string[] = [];
  const converted: string[] = [];
  const done = new Set<string>();
  const settings: Record<string, string> = {};
  for (const p of o.plans) {
    const src = join(o.projectDir, 'assets', ...p.from.split('/'));
    const dst = join(o.outDir, ...p.to.split('/'));
    if (!done.has(p.to)) {
      done.add(p.to);
      await mkdir(dirname(dst), { recursive: true });
      if (p.convert) {
        const convert = o.convert ?? ffmpegConvert;
        const key = `wav-to-ogg|q${VORBIS_QUALITY}`;
        if (o.cache) await o.cache.converted(src, key, dst, convert);
        else await convert(src, dst);
        converted.push(p.id);
        warnings.push(`B009 ${p.id} está em WAV e foi convertido para OGG para o jogo ficar menor.`);
      } else {
        await copyFile(src, dst);
      }
      const imp = importFor(p.type, p.to, o.textures, obj(o.assets[p.id]).import);
      if (imp) {
        const text = importFileText(imp);
        await writeFile(`${dst}.import`, text, 'utf8');
        settings[posix(relative(o.stagingDir, dst))] = sha(text);
      }
    }
  }
  await writeFile(join(o.stagingDir, SETTINGS_FILE), canonicalize(settings as unknown as JsonObject), 'utf8');
  return { warnings, converted };
}
