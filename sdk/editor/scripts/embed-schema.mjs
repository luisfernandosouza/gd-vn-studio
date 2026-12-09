// Embute os tipos de @vnstudio/plugin-schema no pacote (issue #235): o pacote do schema é privado, então o
// editor-sdk publicado não pode referenciá-lo. Copia o .d.ts gerado para dist/ e troca o import nos .d.ts.
import { readdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
copyFileSync(join(root, '..', 'plugin-schema', 'generated', 'schemas.d.ts'), join(dist, 'plugin-schema.d.ts'));
let n = 0;
for (const f of readdirSync(dist)) {
  if (!f.endsWith('.d.ts') || f === 'plugin-schema.d.ts') continue;
  const p = join(dist, f);
  const s = readFileSync(p, 'utf8');
  const t = s.replaceAll("'@vnstudio/plugin-schema'", "'./plugin-schema.js'");
  if (t !== s) { writeFileSync(p, t); n++; }
}
console.log(`plugin-schema embutido em ${n} arquivo(s) .d.ts`);
