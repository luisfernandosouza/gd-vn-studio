/**
 * Importar roteiro (Req §10): lê o texto no formato do roteirista e devolve cenas e itens, sem olhar o
 * projeto. Casar nomes com personagens e assets é trabalho de `plan.ts`.
 *
 *   # título        inicia uma cena
 *   Nome: fala      fala de um personagem (sem nome = narração)
 *   [cenário: …]    [música: …]   [mostrar: …]   [esconder: …]
 *   ? opção         linhas `?` seguidas viram uma escolha
 */
export type TagKind = 'background' | 'music' | 'show' | 'hide';

export type ScriptItem =
  | { kind: 'line'; speaker?: string; text: string; row: number }
  | { kind: 'tag'; tag: TagKind; arg: string; row: number }
  | { kind: 'choice'; options: string[]; row: number };

export interface ParsedScene {
  /** Ausente quando o texto começa sem `# título`. */
  title?: string;
  items: ScriptItem[];
}

export interface ScriptWarning {
  /** Linha (1 a N) do texto original. */
  row: number;
  text: string;
  reason: 'unknown_tag' | 'empty_speech' | 'empty_scene';
}

export interface ParsedScript {
  scenes: ParsedScene[];
  warnings: ScriptWarning[];
}

/** Minúsculas, sem acento, só letras e dígitos separados por um espaço. */
export function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const TAGS: Record<string, TagKind> = {
  cenario: 'background',
  fundo: 'background',
  background: 'background',
  bg: 'background',
  musica: 'music',
  music: 'music',
  mostrar: 'show',
  show: 'show',
  esconder: 'hide',
  ocultar: 'hide',
  hide: 'hide',
};

const TAG_LINE = /^\[\s*([^:\]]+?)\s*(?::\s*([^\]]*?))?\s*\]$/;
const SPEECH_LINE = /^([^:[\]?#]{1,40}?)\s*:\s+(\S.*)$/;
const EMPTY_SPEECH = /^([^:[\]?#]{1,40}?)\s*:\s*$/;

function speakerName(raw: string): string | null {
  const name = raw.trim();
  if (!name || /[.!?,;]$/.test(name) || name.split(/\s+/).length > 5) return null;
  return name;
}

export function parseScript(source: string): ParsedScript {
  const scenes: ParsedScene[] = [];
  const warnings: ScriptWarning[] = [];
  let scene: ParsedScene | null = null;
  let choice: Extract<ScriptItem, { kind: 'choice' }> | null = null;
  const current = (): ParsedScene => (scene ??= (scenes.push({ items: [] }), scenes[scenes.length - 1]!));

  source
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\r|\n/)
    .forEach((raw, i) => {
      const row = i + 1;
      const line = raw.trim();
      if (!line) {
        choice = null;
        return;
      }
      const heading = /^#+\s*(.*)$/.exec(line);
      if (heading) {
        choice = null;
        scene = { title: heading[1]!.trim() || undefined, items: [] };
        scenes.push(scene);
        return;
      }
      const option = /^\?\s*(\S.*)$/.exec(line);
      if (option) {
        if (!choice) {
          choice = { kind: 'choice', options: [], row };
          current().items.push(choice);
        }
        choice.options.push(option[1]!.trim());
        return;
      }
      choice = null;
      const tag = TAG_LINE.exec(line);
      if (tag) {
        const kind = TAGS[norm(tag[1]!)];
        if (kind) current().items.push({ kind: 'tag', tag: kind, arg: (tag[2] ?? '').trim(), row });
        else warnings.push({ row, text: line, reason: 'unknown_tag' });
        return;
      }
      const speech = SPEECH_LINE.exec(line);
      const speaker = speech && speakerName(speech[1]!);
      if (speech && speaker) {
        current().items.push({ kind: 'line', speaker, text: speech[2]!.trim(), row });
        return;
      }
      const empty = EMPTY_SPEECH.exec(line);
      if (empty && speakerName(empty[1]!)) {
        warnings.push({ row, text: line, reason: 'empty_speech' });
        return;
      }
      current().items.push({ kind: 'line', text: line, row });
    });
  return { scenes, warnings };
}
