/**
 * Preferências da máquina (Req §7.1 passo 4, BS §8.4): valem para este computador, não para o projeto, então ficam no
 * armazenamento do app e nunca no `project.json` (que vai para o Git). O idioma da interface está em `i18n`
 * e a pasta de saída dos builds em `export/io`.
 */
const PCK_TEMPLATES_KEY = 'vnstudio.prefs.pckTemplatesDir';

export function pckTemplatesDir(): string | null {
  try {
    return localStorage.getItem(PCK_TEMPLATES_KEY) || null;
  } catch {
    return null;
  }
}

/** `null` apaga a escolha. */
export function setPckTemplatesDir(dir: string | null): void {
  try {
    if (dir) localStorage.setItem(PCK_TEMPLATES_KEY, dir);
    else localStorage.removeItem(PCK_TEMPLATES_KEY);
  } catch {
    // sem armazenamento: vale só nesta sessão
  }
}
