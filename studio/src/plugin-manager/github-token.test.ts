import { describe, expect, it } from 'vitest';
import { githubTokenFromApp } from './native-io';

describe('token do GitHub no app (#237)', () => {
  it('devolve o token do comando nativo', async () => {
    expect(await githubTokenFromApp(async (cmd) => (cmd === 'github_token_read' ? 'ghp_abc' : null))).toBe('ghp_abc');
  });

  it('sem token ou com falha do comando, devolve undefined e não derruba a instalação', async () => {
    expect(await githubTokenFromApp(async () => null)).toBeUndefined();
    expect(await githubTokenFromApp(async () => '')).toBeUndefined();
    expect(await githubTokenFromApp(async () => Promise.reject(new Error('sem CLI')))).toBeUndefined();
  });
});
