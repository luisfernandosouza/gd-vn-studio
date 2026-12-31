import { beforeEach, describe, expect, it } from 'vitest';
import type { LogicalDocument } from '../document';
import { useI18n } from '../i18n';
import type { Problem } from './engine';
import { checkEmptyTexts, tidyStepProblems } from './steps';

type Json = Record<string, unknown>;
const docOf = (nodes: Json[], start?: string): LogicalDocument => ({ scenes: { s: { id: 's', title: 'Praia', nodes, ...(start ? { start } : {}) } }, chapters: {} }) as unknown as LogicalDocument;
const problem = (code: string, detail: string, nodeId?: string): Problem => ({ key: code + detail, severity: 'error', code, message: 'técnica', place: '', detail, target: { kind: 'scene', sceneId: 's', ...(nodeId ? { nodeId } : {}) } });

beforeEach(() => useI18n.setState({ locale: 'pt-BR' }));

describe('problemas de passo em linguagem simples', () => {
  it('passo sem o essencial: um problema só, que diz o que escolher e leva ao passo', () => {
    const doc = docOf([{ id: 'a', type: 'line', text: 'oi' }, { id: 'b', type: 'background', asset: '' }]);
    const [one, ...rest] = tidyStepProblems([problem('S000', 'S000 scenes/x.json: nodes/1: não corresponde a nenhuma das formas aceitas'), problem('R004', "R004 scenes/x.json#b: asset ''", 'b')], doc);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ severity: 'error', message: 'O passo 2 da cena “Praia” está incompleto: escolha a imagem deste cenário.', target: { nodeId: 'b' } });
    expect(one!.detail).toContain('nodes/1');
    expect(one!.detail).toContain('R004');
  });

  it('outro erro de formato diz qual é o passo; o número é o do Roteiro', () => {
    const doc = docOf([{ id: 'b', type: 'wait', seconds: 'x' }, { id: 'a', type: 'line', text: 'oi', next: 'b' }], 'a');
    expect(tidyStepProblems([problem('S000', 'S000 scenes/x.json: nodes/0/seconds: deveria ser um número')], doc)[0]).toMatchObject({ message: 'O passo 2 da cena “Praia” tem um valor que o jogo não entende. Veja os detalhes.', target: { nodeId: 'b' } });
  });

  it('não mexe nos problemas de passos completos, de outras regras e do agendamento', () => {
    const doc = docOf([{ id: 'b', type: 'background', asset: 'bg/x' }]);
    const list = [problem('R004', 'R004 scenes/x.json#b: asset bg/x', 'b'), problem('S000', 'S000 scenes/x.json: title: falta')];
    expect(tidyStepProblems(list, doc)).toEqual(list);
  });

  it('W030: fala e opção sem texto', () => {
    const doc = docOf([{ id: 'a', type: 'line', text: ' ' }, { id: 'b', type: 'choice', options: [{ id: 'o', text: 'Sim' }, { id: 'p', text: '' }] }, { id: 'c', type: 'line', text: 'oi' }]);
    expect(checkEmptyTexts(doc).map((p) => [p.code, p.severity, p.where])).toEqual([['W030', 'warning', 'scenes/s#a'], ['W030', 'warning', 'scenes/s#b']]);
  });
});
