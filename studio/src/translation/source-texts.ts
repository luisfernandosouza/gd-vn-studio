import type { LogicalDocument } from '../document';

/** Um texto traduzível do projeto, no idioma-fonte (`default_locale`), com a chave da tabela do Data Model §9. */
export interface SourceText {
  /** Caminho de texto: a chave no arquivo de tradução e na planilha. */
  key: string;
  /** O que o tradutor lê: capítulo › cena › personagem. */
  context: string;
  text: string;
  /** Aceita a marcação do Data Model §9.1 (falas, opções, `prompt`, textos de tela). */
  markup: boolean;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Chave aceita pelo schema de `locales/` (`locale.schema.json`): o que não casa não pode ser gravado. */
export const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*(\/[A-Za-z0-9_.-]+)+$/;

export const SEP = ' › ';

/**
 * Todos os textos traduzíveis, na ordem de leitura: título do jogo, cada capítulo (título e cenas, nós na
 * ordem do arquivo), cenas sem capítulo, personagens, finais, telas e sets. Textos de plugins e as chaves
 * `runtime/…` vêm dos manifestos e do preset, que o documento lógico não carrega.
 */
export function collectSourceTexts(doc: LogicalDocument): SourceText[] {
  const out: SourceText[] = [];
  const seen = new Set<string>();
  const add = (key: string, context: string, text: unknown, markup = false): void => {
    const value = str(text);
    if (!value.trim() || !KEY_PATTERN.test(key) || seen.has(key)) return;
    seen.add(key);
    out.push({ key, context, text: value, markup });
  };

  const characterName = (id: unknown): string => {
    const c = doc.characters[str(id)];
    return c ? str(c.display_name) || str(c.name) || str(c.key) : '';
  };

  const sceneTexts = (scene: Json, chapterTitle: string): void => {
    const sid = str(scene.id);
    const where = [chapterTitle, str(scene.title) || sid].filter(Boolean).join(SEP);
    for (const node of list(scene.nodes)) {
      const base = `${sid}/${str(node.id)}`;
      const type = str(node.type);
      const who = characterName(node.speaker);
      if (type === 'line') {
        const ctx = `${where}${SEP}${who || 'narração'}`;
        add(base, ctx, node.text, true);
        add(`${base}/censored`, `${ctx}${SEP}versão censurada`, node.censored_text, true);
      } else if (type === 'choice') {
        const ctx = `${where}${SEP}escolha${who ? `${SEP}${who}` : ''}`;
        add(base, ctx, node.prompt, true);
        add(`${base}/censored`, `${ctx}${SEP}versão censurada`, node.censored_prompt, true);
        for (const option of list(node.options)) {
          const oid = str(option.id);
          add(`${base}/${oid}`, `${where}${SEP}opção de escolha`, option.text, true);
          add(`${base}/${oid}/censored`, `${where}${SEP}opção de escolha${SEP}versão censurada`, option.censored_text, true);
        }
      } else if (type === 'interact') {
        const ctx = `${where}${SEP}interação`;
        add(base, ctx, node.prompt, true);
        for (const hotspot of list(node.hotspots)) {
          const hid = str(hotspot.id);
          add(`${base}/${hid}`, `${ctx}${SEP}hotspot`, hotspot.label, true);
          add(`${base}/${hid}/censored`, `${ctx}${SEP}hotspot${SEP}versão censurada`, hotspot.censored_label, true);
        }
        if (isObj(node.exit)) {
          add(`${base}/exit`, `${ctx}${SEP}saída`, node.exit.label, true);
          add(`${base}/exit/censored`, `${ctx}${SEP}saída${SEP}versão censurada`, node.exit.censored_label, true);
        }
      } else if (type === 'audio') {
        add(base, `${where}${SEP}legenda de áudio`, node.caption, true);
        add(`${base}/censored`, `${where}${SEP}legenda de áudio${SEP}versão censurada`, node.censored_caption, true);
      }
    }
  };

  add('project/title', 'Título do jogo', doc.project.title);

  const listed = Array.isArray(doc.project.chapters) ? (doc.project.chapters as unknown[]).filter((c): c is string => typeof c === 'string') : [];
  const chapters = [...new Set([...listed, ...Object.keys(doc.chapters)])].filter((id) => doc.chapters[id]);
  const used = new Set<string>();
  for (const cid of chapters) {
    const chapter = doc.chapters[cid]!;
    const title = str(chapter.title);
    add(`chapter/${cid}/title`, `Capítulo${SEP}título`, title);
    const entry = str(chapter.entry_scene);
    const scenes = Object.values(doc.scenes)
      .filter((s) => s.chapter === cid)
      .sort((a, b) => Number(str(b.id) === entry) - Number(str(a.id) === entry));
    for (const scene of scenes) {
      used.add(str(scene.id));
      sceneTexts(scene, title);
    }
  }
  for (const scene of Object.values(doc.scenes)) if (!used.has(str(scene.id))) sceneTexts(scene, '');

  for (const c of Object.values(doc.characters)) {
    const cid = str(c.id);
    add(`character/${cid}/name`, `Personagem${SEP}nome`, c.name);
    add(`character/${cid}/display_name`, `Personagem${SEP}${str(c.name) || cid}${SEP}nome exibido`, c.display_name);
  }

  for (const ending of list(doc.project.endings)) {
    const eid = str(ending.id);
    add(`ending/${eid}/title`, `Final${SEP}título`, ending.title);
    add(`ending/${eid}/description`, `Final${SEP}${str(ending.title) || eid}${SEP}descrição`, ending.description);
  }

  const elementTexts = (screen: string, elements: unknown): void => {
    for (const e of list(elements)) {
      const eid = str(e.id);
      const base = `ui/${screen}/${eid}`;
      const ctx = `Tela ${screen}${SEP}${str(e.type) || 'elemento'} ${eid}`;
      add(base, ctx, e.text || e.label, true);
      add(`${base}/tooltip`, `${ctx}${SEP}dica`, e.tooltip, true);
      add(`${base}/empty`, `${ctx}${SEP}texto vazio`, e.empty_text, true);
      for (const option of list(e.options)) add(`${base}/option/${String(option.value)}`, `${ctx}${SEP}opção`, option.text, true);
      elementTexts(screen, e.children);
    }
  };
  for (const [id, screen] of Object.entries(doc.ui)) elementTexts(id, screen.elements);

  for (const [id, set] of Object.entries(doc.sets)) {
    for (const h of list(set.hotspots)) add(`sets/${id}/${str(h.id)}`, `Set ${id}${SEP}hotspot`, h.label, true);
  }
  return out;
}
