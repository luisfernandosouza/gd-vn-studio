import { NOTO_ADVANCES, NOTO_ASCENT, NOTO_DESCENT } from './noto-metrics';
import type { FontRef } from './theme-style';

/**
 * O que a organização da tela precisa medir e o arquivo não diz: o tamanho das imagens e o dos textos.
 * No canvas quem mede é `use-measure.ts`, com a arte e as fontes do projeto; sem elas (arquivo que ainda não
 * carregou, testes) vale a tabela da fonte do preset.
 */
export interface Measure {
  /** Tamanho original da imagem do asset, ou `null` enquanto não se sabe. */
  image: (assetId: string) => [number, number] | null;
  /** Largura de uma linha de texto, sem marcação. */
  textWidth: (text: string, font: FontRef) => number;
  lineHeight: (font: FontRef) => number;
}

const advances = new Map<number, number>(NOTO_ADVANCES.flatMap(([first, widths]) => widths.map((w, i): [number, number] => [first + i, w])));
/** Letra fora da tabela: ideogramas e kana ocupam a largura toda; o resto, a de uma letra média. */
const advanceOf = (code: number): number => advances.get(code) ?? (code >= 0x2e80 ? 1000 : 600);

/** Medidas pela tabela da fonte do preset. As alturas arredondam para cima, como o Godot faz. */
export const tableMeasure: Measure = {
  image: () => null,
  textWidth: (text, font) => {
    let sum = 0;
    for (const ch of text) sum += advanceOf(ch.codePointAt(0) ?? 0);
    return Math.ceil((sum * font.size) / 1000);
  },
  lineHeight: (font) => Math.ceil((NOTO_ASCENT * font.size) / 1000) + Math.ceil((NOTO_DESCENT * font.size) / 1000),
};

/** Texto sem a marcação do Data Model §9.1 (`[b]`, `[color=…]`); `[[` e `]]` são colchetes, como no runtime. */
export function stripMarkup(text: string): string {
  return text.replace(/\[\[|\]\]|\[[^\]]*\]/g, (m) => (m === '[[' ? '[' : m === ']]' ? ']' : ''));
}

/** Linhas do texto quebradas por palavra em `width` pixels. O Godot conta o espaço que fica no fim da linha. */
export function wrapLines(text: string, font: FontRef, width: number, measure: Measure): string[] {
  const out: string[] = [];
  const space = measure.textWidth(' ', font);
  for (const paragraph of text.split('\n')) {
    let line = '';
    const words = paragraph.split(' ');
    words.forEach((word, i) => {
      const next = line === '' ? word : `${line} ${word}`;
      if (line !== '' && measure.textWidth(next, font) + (i < words.length - 1 ? space : 0) > width) {
        out.push(line);
        line = word;
      } else line = next;
    });
    out.push(line);
  }
  return out;
}

export const widestLine = (text: string, font: FontRef, measure: Measure): number => Math.max(0, ...text.split('\n').map((l) => measure.textWidth(l, font)));
