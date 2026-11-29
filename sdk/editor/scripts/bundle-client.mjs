// Empacota o lado do plugin da bridge (src/client.ts) num único módulo ESM: é o texto que o Studio
// injeta no iframe sandbox (Plugin SDK §10.1), onde não há como resolver `import` de pacotes.
import { rolldown } from 'rolldown';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bundle = await rolldown({ input: join(root, 'src/client.ts'), platform: 'browser' });
await bundle.write({ file: join(root, 'dist/client.bundle.js'), format: 'esm' });
await bundle.close();
