/* global document, getComputedStyle, HTMLElement */
// Auditoria de interface no Chromium (F6.4 #330 e F6.5 #331). Sobe o harness do Vite (porta 1420), abre cada aba do
// Studio nas cinco resoluções de referência e confere: sem rolagem da página, doca sempre visível, sem conteúdo cortado fora
// da janela, contraste e atributos aria (axe-core), foco visível e ordem de tabulação.
//   npm run dev &   # em outro terminal
//   node scripts/audit-ui.mjs [--url http://localhost:1420] [--shots pasta]
// Requer o Playwright com Chromium (global, ou `npm i -D playwright`).
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require(process.env.PLAYWRIGHT_PATH ?? '/opt/node-tools/node_modules/playwright'));
}

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const base = opt('--url', 'http://localhost:1420');
const shots = opt('--shots', null);
if (shots) mkdirSync(shots, { recursive: true });

// Tamanho da tela e fator de escala; a janela CSS é tela / fator (1456×819 a 125% vira 1165×655).
const ALL_RESOLUTIONS = [
  { w: 960, h: 600, f: 1 },
  { w: 1280, h: 720, f: 1 },
  { w: 1456, h: 819, f: 1.25 },
  { w: 1920, h: 1080, f: 1 },
  { w: 2560, h: 1440, f: 1 },
];

// `--only 960x600` roda uma resolução só (a auditoria completa leva alguns minutos).
const only = opt('--only', null);
const RESOLUTIONS = ALL_RESOLUTIONS.filter((r) => !only || `${r.w}x${r.h}` === only);

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];
const note = (res, tab, kind, detail) => problems.push({ res: `${res.w}x${res.h}@${res.f}`, tab, kind, detail });

async function overflow(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out = [];
    if (document.documentElement.scrollWidth > vw) out.push(`página rola na horizontal (${document.documentElement.scrollWidth} > ${vw})`);
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.position === 'fixed') continue;
      // Fora da janela e sem estar dentro de um contêiner que rola.
      if (r.right > vw + 1) {
        let p = el.parentElement;
        let scrolls = false;
        while (p && p !== document.body) {
          const o = getComputedStyle(p).overflowX;
          if (o === 'auto' || o === 'scroll' || o === 'hidden') scrolls = true;
          p = p.parentElement;
        }
        if (!scrolls) out.push(`${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''} passa da janela (${Math.round(r.right)} > ${vw})`);
      }
    }
    // A doca e o status ficam sempre à vista, e as ações de cada passo dentro da coluna do Roteiro (#391).
    const vh = document.documentElement.clientHeight;
    if (document.documentElement.scrollHeight > vh) out.push(`página rola na vertical (${document.documentElement.scrollHeight} > ${vh})`);
    const dock = document.querySelector('.dock-bar')?.getBoundingClientRect();
    if (dock && dock.bottom > vh + 1) out.push(`doca abaixo da janela (${Math.round(dock.bottom)} > ${vh})`);
    const view = document.querySelector('.se-view')?.getBoundingClientRect();
    if (view && [...document.querySelectorAll('.se-actions')].some((el) => el.getBoundingClientRect().right > view.right + 1)) out.push('botões do passo fora da coluna do Roteiro');
    return out.slice(0, 5);
  });
}

async function focusAudit(page) {
  // Percorre a tabulação e confere, em cada parada, que o elemento focado tem indicação de foco visível.
  const stops = [];
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 && s.outlineColor !== 'rgba(0, 0, 0, 0)';
      const shadow = s.boxShadow !== 'none';
      const r = el.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      return {
        id: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}`,
        visibleFocus: outline || shadow,
        inView: r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw,
        tabindex: el.getAttribute('tabindex'),
        text: (el.textContent || '').trim().slice(0, 30),
      };
    });
    if (!info) break;
    if (stops.length && stops[0].id === info.id && stops[0].text === info.text && i > 2) break;
    stops.push(info);
  }
  return stops;
}

// Estados além das abas: menus e painéis abertos, onde também há texto, foco e papéis aria a conferir.
const OVERLAYS = [
  { name: 'menu', open: (page) => page.click('button:has-text("Menu")'), key: 'menu' },
  { name: 'histórico', open: (page) => page.click('button:has-text("Action history")') },
  { name: 'problemas', open: (page) => page.click('.dock-bar button:has-text("Problems")') },
  { name: 'preview', open: (page) => page.click('.dock-bar button:has-text("Preview")') },
];

async function audit(page, res, label, scheme) {
  for (const o of await overflow(page)) note(res, label, 'layout', `${o} [${scheme}]`);
  await page.addScriptTag({ content: axeSource });
  const result = await page.evaluate(async () =>
    // eslint-disable-next-line no-undef
    axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }),
  );
  for (const v of result.violations) {
    note(res, label, `axe:${v.id}`, `${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')} (${v.nodes.length}) [${scheme}]`);
  }
  for (const s of await focusAudit(page)) {
    if (!s.visibleFocus) note(res, label, 'foco', `sem foco visível: ${s.id} "${s.text}" [${scheme}]`);
    if (s.tabindex && Number(s.tabindex) > 0) note(res, label, 'tabulação', `tabindex positivo em ${s.id}`);
  }
}

for (const res of RESOLUTIONS) for (const scheme of ['light', 'dark']) {
  const ctx = await browser.newContext({
    viewport: { width: Math.round(res.w / res.f), height: Math.round(res.h / res.f) },
    deviceScaleFactor: res.f,
    colorScheme: scheme,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/harness/index.html?screen=project`);
  await page.waitForSelector('[role=tab]');
  const tabs = await page.$$eval('[role=tab]', (els) => els.map((e) => e.getAttribute('data-tab')));
  const where = (tab) => tab;
  for (const tab of tabs) {
    await page.click(`[data-tab="${tab}"]`);
    await page.waitForTimeout(250);
    await audit(page, res, where(tab), scheme);
    if (shots) await page.screenshot({ path: `${shots}/${res.w}x${res.h}-${scheme}-${tab}.png` });
  }
  for (const overlay of OVERLAYS) {
    await page.click('[data-tab="home"]').catch(() => {});
    try {
      await overlay.open(page);
      await page.waitForTimeout(300);
      await audit(page, res, overlay.name, scheme);
      if (shots) await page.screenshot({ path: `${shots}/${res.w}x${res.h}-${scheme}-${overlay.name}.png` });
      await page.keyboard.press('Escape');
    } catch (e) {
      note(res, overlay.name, 'harness', String(e).split('\n')[0]);
    }
  }
  for (const e of errors) note(res, '-', 'erro de página', e);
  await ctx.close();
}
await browser.close();

// Resume por tipo e mensagem (as mesmas falhas se repetem em cada resolução).
const summary = new Map();
for (const p of problems) {
  const key = `${p.kind} | ${p.tab} | ${p.detail}`;
  const entry = summary.get(key) ?? { ...p, res: new Set() };
  entry.res.add(p.res);
  summary.set(key, entry);
}
for (const [, p] of summary) console.log(`[${p.kind}] aba ${p.tab} em ${[...p.res].join(', ')}: ${p.detail}`);
console.log(`\n${summary.size} problema(s) distinto(s) em ${RESOLUTIONS.length} resoluções.`);
process.exit(summary.size > 0 ? 1 : 0);
