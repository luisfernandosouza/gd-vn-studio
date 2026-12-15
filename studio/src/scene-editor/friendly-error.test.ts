import { describe, expect, it } from 'vitest';
import { VNError } from '../document';
import { readFileSync } from 'node:fs';
import { friendlyError } from './friendly-error';

describe('erros do editor em linguagem simples (F3.7)', () => {
  it.each([
    [new VNError('NOT_FOUND', '/scenes/abc/nodes/@x: nó não existe.'), 'studio/scene/err/not_found'],
    [new VNError('VALIDATION_FAILED', 'Uma cena precisa de ao menos um nó.'), 'studio/scene/err/last_step'],
    [new VNError('VALIDATION_FAILED', 'Este nó não tem saída para o fluxo normal.'), 'studio/scene/err/no_exit'],
    [new VNError('VALIDATION_FAILED', 'Este desvio precisa de um destino.'), 'studio/scene/err/needs_target'],
    [new VNError('VALIDATION_FAILED', '/scenes/s1/nodes/0/x: must match pattern'), 'studio/scene/err/invalid'],
    [new VNError('CONFLICT', 'test falhou'), 'studio/scene/err/conflict'],
    [new Error('boom'), 'studio/scene/err/generic'],
    ['texto solto', 'studio/scene/err/generic'],
  ])('%s -> %s', (error, key) => {
    expect(friendlyError(error).key).toBe(key);
  });

  it('guarda o texto técnico à parte', () => {
    expect(friendlyError(new VNError('NOT_FOUND', '/scenes/abc: cena não existe.')).detail).toBe('/scenes/abc: cena não existe.');
  });

  it('nenhuma mensagem manda desfazer: o comando que falhou não aplicou nada, então Ctrl+Z desfaria outra edição', () => {
    for (const code of ['en', 'pt-BR', 'es', 'fr', 'it', 'de', 'ja', 'zh-Hans', 'zh-Hant']) {
      const strings = (JSON.parse(readFileSync(`src/i18n/locales/${code}.json`, 'utf8')) as { strings: Record<string, string> }).strings;
      for (const [key, text] of Object.entries(strings)) if (key.startsWith('studio/scene/err/')) expect(text, `${code} ${key}`).not.toMatch(/ctrl|strg|⌘|undo|desfaz/i);
    }
  });
});
