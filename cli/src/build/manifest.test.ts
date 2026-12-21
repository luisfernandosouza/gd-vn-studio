import { describe, expect, it } from 'vitest';
import { CLI_VERSION } from '../version.js';
import { studioVersion } from './manifest.js';

describe('tools.studio do build-manifest (BS §9.2, #395)', () => {
  it('é a versão do Studio que chamou o build; na linha de comando, a da CLI', () => {
    expect(studioVersion({ VNSTUDIO_STUDIO_VERSION: '1.1.2' })).toBe('1.1.2');
    expect(studioVersion({})).toBe(CLI_VERSION);
    expect(studioVersion({ VNSTUDIO_STUDIO_VERSION: 'x' })).toBe(CLI_VERSION);
  });
});
