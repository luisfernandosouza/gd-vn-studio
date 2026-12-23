import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** A CSP do app empacotado vale só em produção (em `npm run dev` não há CSP); este teste a guarda. */
describe('CSP do Studio empacotado', () => {
  const conf = JSON.parse(readFileSync(resolve(process.cwd(), 'src-tauri/tauri.conf.json'), 'utf8'));
  const csp: string = conf.app.security.csp;
  const directive = (name: string) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(name + ' '));

  it('permite o `new Function` do Ajv, usado pelo Content Validator (spec 04 §6) e pelos schemas dos plugins', () => {
    expect(directive('script-src')).toContain("'unsafe-eval'");
  });

  it('continua sem scripts de fora nem inline', () => {
    const s = directive('script-src')!;
    expect(s).toContain("'self'");
    expect(s).not.toMatch(/'unsafe-inline'|https?:|\*/);
  });

  it('libera por HTTPS só os hosts do catálogo e dos pacotes dos plugins (índice, releases e seus redirecionamentos)', () => {
    const connect = directive('connect-src')!;
    for (const host of ['raw.githubusercontent.com', 'api.github.com', 'github.com', 'objects.githubusercontent.com']) {
      expect(connect).toContain(`https://${host}`);
    }
    expect(connect).not.toMatch(/https:(\s|$)|\*\.|https:\/\/\*/);
  });

  it('deixa o iframe das extensões tocar som e usar fonte em data: (ele herda a CSP do app)', () => {
    for (const name of ['img-src', 'media-src', 'font-src']) {
      expect(directive(name)).toContain('data:');
      expect(directive(name)).toContain('blob:');
    }
  });

  it('libera o protocolo do projeto aberto para imagens e sons (F2.1), sem liberar o disco', () => {
    for (const name of ['img-src', 'media-src']) {
      expect(directive(name)).toContain('vnpreview:');
      expect(directive(name)).toContain('http://vnpreview.localhost');
      expect(directive(name)).not.toMatch(/file:|\*/);
    }
  });
});
