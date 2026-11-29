import type { Command, DocumentStore, LogicalDocument, Operation } from '../document';
import { VNError, formatPointer } from '../document';
import { joinPath, type ProjectFs } from '../project-manager/fs';
import { slugify, uniqueName } from '../project-manager/ids';

/**
 * Modelo do Asset Manager (M6-09): importação (Data Model §10.1), palco (§10.2), galeria (§10.5), versão
 * censurada (§10.4) e crédito de terceiros (§10.1, Req §11.3). Tudo vira operações JSON Patch sobre
 * `assets` do documento lógico (M6-02), então cada ação é um passo de undo e passa pelo salvamento contínuo.
 */
export const ASSET_TYPES = ['background', 'sprite', 'image', 'audio_music', 'audio_sfx', 'audio_voice', 'video', 'font', 'other'] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  background: 'Cenário',
  sprite: 'Sprite',
  image: 'Imagem',
  audio_music: 'Música',
  audio_sfx: 'Efeito sonoro',
  audio_voice: 'Voz',
  video: 'Vídeo',
  font: 'Fonte',
  other: 'Outro',
};

export interface AssetCredit {
  author: string;
  license?: string;
  url?: string;
  notice?: string;
  license_file?: string;
}

export interface AssetCensored {
  replace_with?: string;
  hide?: true;
}

export interface AssetRecord {
  path: string;
  type: AssetType;
  hash?: string;
  tags?: string[];
  anchor?: [number, number];
  scale?: number;
  nine_slice?: number[];
  always_include?: boolean;
  gallery?: boolean;
  gallery_order?: number;
  censored?: AssetCensored;
  credit?: AssetCredit;
  [key: string]: unknown;
}

export const assetsOf = (doc: LogicalDocument): Record<string, AssetRecord> => (doc.assets ?? {}) as Record<string, AssetRecord>;

// ---------------------------------------------------------------------------------------------
// Importação: o que cada arquivo vira
// ---------------------------------------------------------------------------------------------

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp'];
const AUDIO_EXT = ['ogg', 'wav', 'mp3'];
/** Formatos que o Studio converte quando puder ou recusa com mensagem clara (§10.1). */
const REFUSED: Record<string, string> = {
  gif: 'GIF não é aceito: converta para uma sequência de imagens PNG.',
  webm: 'WebM não é aceito diretamente: converta para OGV.',
  mp4: 'MP4 não é aceito: converta para OGV.',
  mov: 'MOV não é aceito: converta para OGV.',
  flac: 'FLAC não é aceito: converta para OGG.',
  m4a: 'M4A não é aceito: converta para OGG.',
  bmp: 'BMP não é aceito: converta para PNG.',
  psd: 'PSD não é aceito: exporte para PNG.',
};
const IGNORED = new Set(['thumbs.db', '.ds_store', 'desktop.ini']);
const LICENSE_NAME = /^(readme|license|licence|licen[cs]a|copying|notice|credits?|ofl)([-_. ].*)?$/i;

const BACKGROUND_DIRS = ['bg', 'background', 'backgrounds', 'cenario', 'cenarios', 'scenery', 'scenes', 'sets'];
const SPRITE_DIRS = ['sprite', 'sprites', 'char', 'chars', 'character', 'characters', 'personagem', 'personagens'];
const IMAGE_DIRS = ['ui', 'gui', 'interface', 'icons', 'icones', 'images', 'imagens', 'cg'];
const MUSIC_DIRS = ['music', 'musica', 'musicas', 'bgm', 'ost', 'songs'];
const SFX_DIRS = ['sfx', 'se', 'sound', 'sounds', 'sons', 'efeitos'];
const VOICE_DIRS = ['voice', 'voices', 'voz', 'vozes', 'vo'];

const extensionOf = (name: string): string => (name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '');
const stem = (name: string): string => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);
const baseName = (path: string): string => path.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? '';

export const isLicenseFileName = (name: string): boolean => {
  const ext = extensionOf(name);
  return (ext === '' || ext === 'txt' || ext === 'md') && LICENSE_NAME.test(stem(name));
};

/** `type` proposto pela pasta e pela extensão; `ambiguous` quando o Studio precisa que a pessoa confirme. */
export function proposeType(relPath: string): { type: AssetType; ambiguous: boolean } | { refused: string } {
  const parts = relPath.replace(/\\/g, '/').split('/');
  const name = parts[parts.length - 1] ?? '';
  const dirs = parts.slice(0, -1).map((d) => d.toLowerCase());
  const has = (list: string[]) => dirs.some((d) => list.includes(d));
  const ext = extensionOf(name);
  if (REFUSED[ext]) return { refused: REFUSED[ext] };
  if (ext === 'ttf' || ext === 'otf') return { type: 'font', ambiguous: false };
  if (ext === 'ogv') return { type: 'video', ambiguous: false };
  if (ext === 'svg') return { type: 'image', ambiguous: false };
  if (IMAGE_EXT.includes(ext)) {
    if (has(BACKGROUND_DIRS)) return { type: 'background', ambiguous: false };
    if (has(SPRITE_DIRS)) return { type: 'sprite', ambiguous: false };
    if (has(IMAGE_DIRS)) return { type: 'image', ambiguous: false };
    return { type: 'image', ambiguous: true };
  }
  if (AUDIO_EXT.includes(ext)) {
    if (has(MUSIC_DIRS)) return { type: 'audio_music', ambiguous: false };
    if (has(VOICE_DIRS)) return { type: 'audio_voice', ambiguous: false };
    if (has(SFX_DIRS)) return { type: 'audio_sfx', ambiguous: false };
    return { type: 'audio_sfx', ambiguous: true };
  }
  return { type: 'other', ambiguous: false };
}

const ID_PREFIX: Record<AssetType, string> = {
  background: 'bg',
  sprite: 'char',
  image: 'img',
  audio_music: 'music',
  audio_sfx: 'sfx',
  audio_voice: 'voice',
  video: 'video',
  font: 'font',
  other: 'other',
};
const TYPE_DIR: Record<AssetType, string> = {
  background: 'backgrounds',
  sprite: 'sprites',
  image: 'images',
  audio_music: 'audio/music',
  audio_sfx: 'audio/sfx',
  audio_voice: 'audio/voice',
  video: 'video',
  font: 'fonts',
  other: 'other',
};

/** ID legível a partir do nome do arquivo (`Train_beach.png` → `bg/train_beach`), sem repetir os já usados. */
export function assetIdFor(type: AssetType, fileName: string, taken: Iterable<string>): string {
  const name = slugify(stem(fileName), 'asset');
  const base = `${ID_PREFIX[type]}/${name}`;
  return uniqueName(base.slice(0, 120), taken);
}

export interface ImportCandidate {
  /** Caminho de origem (fora do projeto). */
  source: string;
  /** Caminho dentro da pasta importada, só para mostrar. */
  rel: string;
  type: AssetType;
  ambiguous: boolean;
  /** Fora da importação quando recusado ou desmarcado. */
  include: boolean;
  id: string;
  /** Destino relativo a `assets/`. */
  dest: string;
  refused?: string;
}

export interface ImportPlan {
  /** Nome da pasta importada (ou `importados`, quando vêm arquivos soltos). */
  folderName: string;
  candidates: ImportCandidate[];
  /** `ReadMe.txt`, `LICENSE`, `OFL.txt`, `CREDITS` encontrados na pasta (caminhos de origem). */
  licenseFiles: string[];
}

async function walk(fs: ProjectFs, dir: string, prefix = ''): Promise<{ source: string; rel: string }[]> {
  const out: { source: string; rel: string }[] = [];
  for (const entry of await fs.readDir(dir)) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const source = joinPath(dir, entry.name);
    if (entry.isDir) out.push(...(await walk(fs, source, rel)));
    else out.push({ source, rel });
  }
  return out;
}

export type ImportSource = { kind: 'folder'; path: string } | { kind: 'files'; paths: string[] };

/** Lê a origem e propõe tipo, ID e destino de cada arquivo. Nada é copiado nem gravado ainda. */
export async function planImport(fs: ProjectFs, source: ImportSource, existing: Record<string, AssetRecord>, existingPaths: Iterable<string> = Object.values(existing).map((a) => a.path)): Promise<ImportPlan> {
  const files =
    source.kind === 'folder'
      ? await walk(fs, source.path)
      : source.paths.map((p) => ({ source: p, rel: baseName(p) }));
  const folderName = source.kind === 'folder' ? slugify(baseName(source.path), 'importados') : 'importados';
  const takenIds = new Set(Object.keys(existing));
  const takenPaths = new Set([...existingPaths].map((p) => p.toLowerCase()));
  const candidates: ImportCandidate[] = [];
  const licenseFiles: string[] = [];
  for (const file of files) {
    const name = baseName(file.rel);
    if (IGNORED.has(name.toLowerCase()) || name.startsWith('.')) continue;
    if (isLicenseFileName(name)) {
      licenseFiles.push(file.source);
      continue;
    }
    const proposal = proposeType(file.rel);
    if ('refused' in proposal) {
      candidates.push({ source: file.source, rel: file.rel, type: 'other', ambiguous: false, include: false, id: '', dest: '', refused: proposal.refused });
      continue;
    }
    const id = assetIdFor(proposal.type, name, takenIds);
    takenIds.add(id);
    const dest = uniqueDest(TYPE_DIR[proposal.type], folderName, file.rel, takenPaths);
    takenPaths.add(dest.toLowerCase());
    candidates.push({ source: file.source, rel: file.rel, type: proposal.type, ambiguous: proposal.ambiguous, include: true, id, dest });
  }
  return { folderName, candidates, licenseFiles };
}

function uniqueDest(typeDir: string, folderName: string, rel: string, taken: Set<string>): string {
  const first = [typeDir, folderName, ...rel.replace(/\\/g, '/').split('/')].join('/');
  if (!taken.has(first.toLowerCase())) return first;
  const dot = first.lastIndexOf('.');
  const head = dot > first.lastIndexOf('/') ? first.slice(0, dot) : first;
  const tail = dot > first.lastIndexOf('/') ? first.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${head}_${n}${tail}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** Troca o tipo de um candidato: o ID e o destino acompanham (o ID guarda o prefixo do tipo). */
export function retype(plan: ImportPlan, index: number, type: AssetType, existing: Record<string, AssetRecord>): ImportPlan {
  const target = plan.candidates[index];
  if (!target || target.refused) return plan;
  const taken = new Set([...Object.keys(existing), ...plan.candidates.filter((_, i) => i !== index).map((c) => c.id)]);
  const takenPaths = new Set([...Object.values(existing).map((a) => a.path), ...plan.candidates.filter((_, i) => i !== index && !_.refused).map((c) => c.dest)].map((p) => p.toLowerCase()));
  const next: ImportCandidate = {
    ...target,
    type,
    ambiguous: false,
    id: assetIdFor(type, baseName(target.rel), taken),
    dest: uniqueDest(TYPE_DIR[type], plan.folderName, target.rel, takenPaths),
  };
  return { ...plan, candidates: plan.candidates.map((c, i) => (i === index ? next : c)) };
}

// ---------------------------------------------------------------------------------------------
// Crédito: "De onde veio?"
// ---------------------------------------------------------------------------------------------

export interface CreditDraft {
  author: string;
  license: string;
  url: string;
  notice: string;
  /** Caminho de origem do arquivo da licença (será copiado para o projeto). */
  licenseSource: string | null;
}

export const emptyCredit = (): CreditDraft => ({ author: '', license: '', url: '', notice: '', licenseSource: null });

/** Erros do formulário de crédito; lista vazia = pode gravar. */
export function validateCredit(c: CreditDraft): string[] {
  const errors: string[] = [];
  if (!c.author.trim()) errors.push('Informe o autor: é quem deve ser creditado.');
  if (c.url.trim()) {
    try {
      const u = new URL(c.url.trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocolo');
    } catch {
      errors.push('O link precisa ser um endereço completo, como https://exemplo.com/pacote.');
    }
  }
  return errors;
}

/** Monta o `credit` (sem campos vazios). `licenseFile` é o caminho já relativo a `assets/`. */
export function buildCredit(c: CreditDraft, licenseFile?: string): AssetCredit {
  const out: AssetCredit = { author: c.author.trim() };
  if (c.license.trim()) out.license = c.license.trim();
  if (c.url.trim()) out.url = c.url.trim();
  if (c.notice.trim()) out.notice = c.notice.trim();
  if (licenseFile) out.license_file = licenseFile;
  return out;
}

export interface ImportArgs {
  candidates: ImportCandidate[];
  credit: AssetCredit | null;
}

const assetPtr = (id: string, ...rest: (string | number)[]) => formatPointer(['assets', id, ...rest]);

/** Registra os arquivos já copiados. O crédito vale para todos, como na importação de uma pasta (Req §11.3). */
export const importAssets: Command<ImportArgs> = {
  id: 'assets.import',
  label: (a) => (a.candidates.length === 1 ? 'Importar asset' : `Importar ${a.candidates.length} assets`),
  build(doc, a) {
    const taken = new Set(Object.keys(assetsOf(doc)));
    return a.candidates.map((c): Operation => {
      if (taken.has(c.id)) throw new VNError('INVALID_PATCH', `/assets/${c.id}: já existe um asset com este ID.`);
      taken.add(c.id);
      const record: AssetRecord = { path: c.dest, type: c.type };
      if (a.credit) record.credit = { ...a.credit };
      return { op: 'add', path: assetPtr(c.id), value: record };
    });
  },
};

/**
 * Copia os arquivos escolhidos (e a licença) para `assets/` e só então registra os assets no documento.
 * Se uma cópia falhar, o que já foi copiado é apagado e nada é registrado.
 */
export async function commitImport(
  fs: ProjectFs,
  root: string,
  store: DocumentStore,
  plan: ImportPlan,
  credit: CreditDraft | null,
): Promise<{ added: string[]; licenseFile?: string }> {
  const chosen = plan.candidates.filter((c) => c.include && !c.refused);
  if (!chosen.length) throw new VNError('INVALID_PATCH', 'Nenhum arquivo selecionado para importar.');
  const copied: string[] = [];
  let licenseFile: string | undefined;
  try {
    if (credit?.licenseSource) {
      licenseFile = `licenses/${plan.folderName}/${baseName(credit.licenseSource)}`;
      const dest = joinPath(root, 'assets', licenseFile);
      await fs.copyFile(credit.licenseSource, dest);
      copied.push(dest);
    }
    for (const c of chosen) {
      const dest = joinPath(root, 'assets', c.dest);
      await fs.copyFile(c.source, dest);
      copied.push(dest);
    }
  } catch (e) {
    for (const p of copied) await fs.removeFile(p).catch(() => undefined);
    throw new VNError('INVALID_PATCH', `Não foi possível copiar os arquivos: ${e instanceof Error ? e.message : String(e)}`);
  }
  const op = { candidates: chosen, credit: credit ? buildCredit(credit, licenseFile) : null };
  const ops = importAssets.build(store.getState().doc, op);
  const label = typeof importAssets.label === 'function' ? importAssets.label(op) : importAssets.label;
  store.applyEdit(ops, { label, autoTest: true });
  return { added: chosen.map((c) => c.id), licenseFile };
}

// ---------------------------------------------------------------------------------------------
// Edição de um asset
// ---------------------------------------------------------------------------------------------

const need = (doc: LogicalDocument, id: string): AssetRecord => {
  const a = assetsOf(doc)[id];
  if (!a) throw new VNError('NOT_FOUND', `/assets/${id}: asset não existe.`);
  return a;
};

/** Grava (ou apaga, com `undefined`) um campo do asset. */
export const setAssetField: Command<{ id: string; key: string; value: unknown }> = {
  id: 'assets.field.set',
  label: (a) => `Alterar ${a.key} de ${a.id}`,
  build(doc, a) {
    const rec = need(doc, a.id);
    const path = assetPtr(a.id, a.key);
    if (a.value === undefined) return a.key in rec ? [{ op: 'remove', path }] : [];
    return [{ op: 'add', path, value: a.value as never }];
  },
};

export const setCredit: Command<{ id: string; credit: AssetCredit | null }> = {
  id: 'assets.credit.set',
  label: (a) => (a.credit ? `Crédito de ${a.id}` : `Tirar crédito de ${a.id}`),
  build(doc, a) {
    const rec = need(doc, a.id);
    const path = assetPtr(a.id, 'credit');
    if (!a.credit) return rec.credit ? [{ op: 'remove', path }] : [];
    return [{ op: 'add', path, value: a.credit as never }];
  },
};

/** Marca ou desmarca "Mostrar na galeria". Desmarcar tira também a ordem. */
export const setGallery: Command<{ id: string; on: boolean }> = {
  id: 'assets.gallery.set',
  label: (a) => (a.on ? `Pôr ${a.id} na galeria` : `Tirar ${a.id} da galeria`),
  build(doc, a) {
    const rec = need(doc, a.id);
    const ops: Operation[] = [];
    if (a.on) ops.push({ op: 'add', path: assetPtr(a.id, 'gallery'), value: true });
    else {
      if ('gallery' in rec) ops.push({ op: 'remove', path: assetPtr(a.id, 'gallery') });
      if ('gallery_order' in rec) ops.push({ op: 'remove', path: assetPtr(a.id, 'gallery_order') });
    }
    return ops;
  },
};

/** Seção da galeria a que um tipo de asset pertence; `null` para os tipos que não entram nela. */
export const gallerySectionOf = (type: AssetType): 'images' | 'music' | null =>
  type === 'image' || type === 'background' ? 'images' : type === 'audio_music' ? 'music' : null;

export const gallerySections = (doc: LogicalDocument): string[] => ((doc.project as { gallery?: { sections?: string[] } } | undefined)?.gallery?.sections ?? []) as string[];

/** Assets da mesma seção marcados para a galeria, na ordem em que aparecem (ordenados primeiro, depois pelo id). */
export function galleryOrder(doc: LogicalDocument, section: 'images' | 'music'): string[] {
  const all = assetsOf(doc);
  return Object.keys(all)
    .filter((id) => all[id]?.gallery === true && gallerySectionOf(all[id].type) === section)
    .sort((a, b) => {
      const oa = all[a]?.gallery_order;
      const ob = all[b]?.gallery_order;
      if (oa !== undefined && ob !== undefined && oa !== ob) return oa - ob;
      if (oa !== undefined && ob === undefined) return -1;
      if (oa === undefined && ob !== undefined) return 1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
}

/** Move um asset na ordem da galeria e renumera a seção inteira (0, 1, 2…), para a ordem ficar explícita. */
export const moveInGallery: Command<{ id: string; to: number }> = {
  id: 'assets.gallery.move',
  label: (a) => `Mudar a ordem de ${a.id} na galeria`,
  build(doc, a) {
    const rec = need(doc, a.id);
    const section = gallerySectionOf(rec.type);
    if (!section || rec.gallery !== true) throw new VNError('INVALID_PATCH', `/assets/${a.id}: não está na galeria.`);
    const order = galleryOrder(doc, section).filter((id) => id !== a.id);
    order.splice(Math.max(0, Math.min(order.length, a.to)), 0, a.id);
    const all = assetsOf(doc);
    const ops: Operation[] = [];
    order.forEach((id, i) => {
      if (all[id]?.gallery_order !== i) ops.push({ op: 'add', path: assetPtr(id, 'gallery_order'), value: i });
    });
    return ops;
  },
};

/** Âncora e escala do sprite (Data Model §10.2); `undefined` volta ao padrão. */
export const setStage: Command<{ id: string; anchor?: [number, number]; scale?: number }> = {
  id: 'assets.stage.set',
  label: (a) => `Palco de ${a.id}`,
  build(doc, a) {
    const rec = need(doc, a.id);
    if (rec.type !== 'sprite') throw new VNError('INVALID_PATCH', `/assets/${a.id}: âncora e escala valem só para sprites.`);
    const ops: Operation[] = [];
    const put = (key: 'anchor' | 'scale', value: unknown) => {
      if (value === undefined) {
        if (key in rec) ops.push({ op: 'remove', path: assetPtr(a.id, key) });
      } else ops.push({ op: 'add', path: assetPtr(a.id, key), value: value as never });
    };
    put('anchor', a.anchor && a.anchor[0] === 0.5 && a.anchor[1] === 1 ? undefined : a.anchor);
    put('scale', a.scale === 1 ? undefined : a.scale);
    return ops;
  },
};

export function validateStage(anchor: [number, number], scale: number): string[] {
  const errors: string[] = [];
  for (const [i, n] of anchor.entries()) if (!Number.isFinite(n) || n < 0 || n > 1) errors.push(`A âncora ${i === 0 ? 'horizontal' : 'vertical'} vai de 0 a 1.`);
  if (!Number.isFinite(scale) || scale <= 0 || scale > 10) errors.push('A escala vai de mais que 0 até 10.');
  return errors;
}

/**
 * Versão censurada (Data Model §10.4): troca por outro asset ou esconde. A substituta não pode ter
 * `censored` nem ser o próprio asset (R024) e precisa ser do mesmo tipo.
 */
export const setCensored: Command<{ id: string; censored: AssetCensored | null }> = {
  id: 'assets.censored.set',
  label: (a) => (a.censored ? `Versão censurada de ${a.id}` : `Tirar a versão censurada de ${a.id}`),
  build(doc, a) {
    const rec = need(doc, a.id);
    const path = assetPtr(a.id, 'censored');
    if (!a.censored) return rec.censored ? [{ op: 'remove', path }] : [];
    if (a.censored.replace_with !== undefined) {
      const sub = assetsOf(doc)[a.censored.replace_with];
      if (a.censored.replace_with === a.id) throw new VNError('INVALID_PATCH', 'A substituta não pode ser o próprio asset (R024).');
      if (!sub) throw new VNError('NOT_FOUND', `/assets/${a.censored.replace_with}: asset não existe.`);
      if (sub.censored) throw new VNError('INVALID_PATCH', `${a.censored.replace_with} já tem versão censurada; a substituta não pode ter a sua (R024).`);
      if (sub.type !== rec.type) throw new VNError('INVALID_PATCH', 'A substituta precisa ter o mesmo tipo do asset.');
      return [{ op: 'add', path, value: { replace_with: a.censored.replace_with } }];
    }
    return [{ op: 'add', path, value: { hide: true } }];
  },
};

// ---------------------------------------------------------------------------------------------
// Lista, selos e filtros
// ---------------------------------------------------------------------------------------------

export type AssetFilter = 'all' | 'gallery' | 'credit' | 'censored';

export const FILTER_LABELS: Record<AssetFilter, string> = {
  all: 'Todos',
  gallery: 'Na galeria',
  credit: 'De terceiros',
  censored: 'Modo stream',
};

export interface AssetRow {
  id: string;
  asset: AssetRecord;
  badges: ('gallery' | 'credit' | 'censored')[];
}

export function assetRows(doc: LogicalDocument): AssetRow[] {
  return Object.entries(assetsOf(doc))
    .map(([id, asset]) => {
      const badges: AssetRow['badges'] = [];
      if (asset.gallery === true) badges.push('gallery');
      if (asset.credit) badges.push('credit');
      if (asset.censored) badges.push('censored');
      return { id, asset, badges };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function filterRows(rows: AssetRow[], opts: { filter: AssetFilter; type: AssetType | 'all'; query: string }): AssetRow[] {
  const q = opts.query.trim().toLowerCase();
  return rows.filter((r) => {
    if (opts.filter !== 'all' && !r.badges.includes(opts.filter)) return false;
    if (opts.type !== 'all' && r.asset.type !== opts.type) return false;
    if (q && !r.id.toLowerCase().includes(q) && !r.asset.path.toLowerCase().includes(q)) return false;
    return true;
  });
}

/** Quantos assets há em cada filtro, para os rótulos dos botões. */
export function filterCounts(rows: AssetRow[]): Record<AssetFilter, number> {
  return {
    all: rows.length,
    gallery: rows.filter((r) => r.badges.includes('gallery')).length,
    credit: rows.filter((r) => r.badges.includes('credit')).length,
    censored: rows.filter((r) => r.badges.includes('censored')).length,
  };
}
