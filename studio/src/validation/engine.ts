import { validateWithEnv, type Diagnostic } from '../../../cli/src/validate/core';
import { memoryBackend } from '../../../cli/src/validate/memory-backend';
import type { LogicalDocument } from '../document';
import type { RevealTarget } from '../navigation/reveal';
import { buildProjectFiles, manifestDirs, normalizeRoot } from './files';
import { describePlace, friendlyMessage, locate } from './locate';
import { PRESETS_DIR, type ValidatorSpecs } from './specs';

/** Um erro ou aviso do Content Validator, pronto para o autor (Req §6). */
export interface Problem {
  /** Estável entre validações enquanto o problema for o mesmo (marca o que é novo, evita piscar a lista). */
  key: string;
  severity: 'error' | 'warning';
  /** Código do Data Model §11 (`R006`, `W001`…). */
  code: string;
  /** Mensagem em linguagem simples, com títulos e nomes no lugar de ids e arquivos. */
  message: string;
  /** Onde, em palavras ("o passo 3 da cena “Praia”"). */
  place: string;
  /** Texto técnico do validador ("Detalhes"). */
  detail: string;
  /** Para onde "Ir até lá" leva. */
  target: RevealTarget;
  /** Onde o validador citou o problema (`project.json/gallery`, `assets.json#id`); base dos botões que resolvem. */
  where?: string;
}

export interface ValidationInput {
  doc: LogicalDocument;
  root: string;
  /** Arquivos fora do documento lógico, por caminho absoluto (`plugin-lock.json`, pastas de plugins). */
  external: ReadonlyMap<string, string>;
  /** Regras de exportação (R021, P013; W013 e U009 viram erro). */
  export?: boolean;
}

/** Roda o Content Validator (TypeScript, o mesmo da CLI) no documento em memória. Síncrono. */
export function validateDocument(specs: ValidatorSpecs, input: ValidationInput): Problem[] {
  const root = normalizeRoot(input.root);
  const { files, index } = buildProjectFiles(input.doc, root, input.external, specs.presetFiles);
  const result = validateWithEnv({ fs: memoryBackend(files), schemas: specs.schemas, presets: PRESETS_DIR }, root, manifestDirs(root, input.external), { export: input.export });
  const seen = new Map<string, number>();
  const make = (d: Diagnostic): Problem => {
    const at = locate(d.where, root, index, input.doc);
    // o validador cita só o arquivo da cena quando o problema está no agendamento (e no valor inicial de variável da cena)
    const target: RevealTarget = at.kind === 'scene' && !at.nodeId && /^(R005|R007|R008|T\d+)$/.test(d.code) && !d.detail.includes('default de') ? { ...at, part: 'scheduling' } : at;
    const place = describePlace(target, input.doc);
    const base = `${d.code}|${d.where}|${d.detail}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return {
      key: n ? `${base}|${n}` : base,
      severity: d.severity,
      code: d.code,
      message: friendlyMessage(d.message, d.where, place),
      place,
      detail: d.detail,
      target,
      where: d.where,
    };
  };
  return [...result.errors.map(make), ...result.warnings.map(make)];
}
