import { PREVIEW_PREFIXES, detectPlatform, previewOrigin, type PreviewPlatform } from '../../preview/urls';

/**
 * Caminho de um asset (`assets.json → path`, relativo à pasta `assets/`) como segmentos seguros, ou `null`.
 * Recusa o que sai da pasta ou não é um caminho relativo: vazio, `.`, `..`, separador de Windows, `:` (letra
 * de unidade, `file:`), NUL e caminho absoluto. O protocolo nativo refaz a conferência (F2.1, #289).
 */
export function safeAssetSegments(path: string): string[] | null {
  if (path === '' || path.startsWith('/') || /[\\:\0]/.test(path)) return null;
  const segments = path.split('/');
  return segments.every((s) => s !== '' && s !== '.' && s !== '..') ? segments : null;
}

/**
 * URL de um asset do projeto no protocolo `vnpreview` (mapa `/project/assets/`, PP §1.1), ou `null` se o caminho
 * for recusado. Nunca leva um caminho absoluto do disco. `version` força a leitura de novo depois de trocar o arquivo.
 */
export function assetUrl(path: string, platform: PreviewPlatform = detectPlatform(), version = 0): string | null {
  const segments = safeAssetSegments(path);
  if (!segments) return null;
  const url = `${previewOrigin(platform)}${PREVIEW_PREFIXES.assets}${segments.map(encodeURIComponent).join('/')}`;
  return version > 0 ? `${url}?v=${version}` : url;
}
