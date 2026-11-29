import type { BuildOutcome } from './io';
import { explainLine, explainStop, platformName } from './messages';
import { duration, megabytes } from './model';

export interface BuildReportProps {
  outcome: BuildOutcome;
  /** Rótulo da edição, quando o assistente gerou mais de uma. */
  title?: string;
  onReveal: (path: string) => void;
  /** Ações do que parou o build (importar a chave de saves). */
  onImportKey?: () => void;
}

/** Relatório do build (Req §7.2): por plataforma, resultado, tamanho, duração, local, versões usadas e avisos. */
export function BuildReport({ outcome, title, onReveal, onImportKey }: BuildReportProps) {
  const stop = explainStop(outcome);
  const m = outcome.manifest;
  return (
    <section className="export-report" aria-label={title ? `Relatório: ${title}` : 'Relatório do build'}>
      {title && <h3>{title}</h3>}
      {stop && (
        <div role="alert" className="export-stop" data-code={stop.code}>
          <p>
            <strong>O build parou.</strong> {stop.text}
          </p>
          {stop.action === 'import-key' && onImportKey && (
            <button type="button" onClick={onImportKey}>
              Importar chave de saves
            </button>
          )}
          <details>
            <summary>Detalhes</summary>
            <pre>{stop.detail}</pre>
          </details>
        </div>
      )}
      {outcome.platforms.length > 0 && (
        <table className="export-platforms">
          <thead>
            <tr>
              <th>Plataforma</th>
              <th>Resultado</th>
              <th>Tamanho</th>
              <th>Duração</th>
              <th>Arquivo</th>
            </tr>
          </thead>
          <tbody>
            {outcome.platforms.map((p) => {
              const failure = !p.ok ? explainLine(`${p.code ?? 'B007'} ${p.message ?? ''}`, p.platform) : undefined;
              return (
                <tr key={p.platform} data-platform={p.platform} data-ok={p.ok}>
                  <th scope="row">{platformName(p.platform)}</th>
                  <td>
                    {p.ok ? (
                      <span className="export-ok">Gerado{p.signed ? ' e assinado' : ''}</span>
                    ) : (
                      <span className="export-fail">
                        Falhou: {failure!.text}
                        <details>
                          <summary>Detalhes</summary>
                          <pre>{p.log || failure!.detail}</pre>
                        </details>
                      </span>
                    )}
                  </td>
                  <td>{p.ok && p.bytes !== undefined ? megabytes(p.bytes) : '—'}</td>
                  <td>{p.durationMs !== undefined ? duration(p.durationMs) : '—'}</td>
                  <td>
                    {p.ok && p.file ? (
                      <>
                        <span className="export-file">{p.file.split(/[\\/]/).pop()}</span>{' '}
                        <button type="button" onClick={() => onReveal(p.file!)} aria-label={`Mostrar ${platformName(p.platform)} na pasta`}>
                          Mostrar na pasta
                        </button>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {m && (
        <dl className="export-versions">
          <dt>Versões usadas</dt>
          <dd>
            Studio {m.tools.studio}, runtime {m.tools.runtime}, Godot {m.tools.godot_label}
          </dd>
          <dt>Plugins</dt>
          <dd>{m.plugins.length ? m.plugins.map((p) => `${p.id} ${p.version}`).join(', ') : 'nenhum'}</dd>
          <dt>Duração total</dt>
          <dd>{duration(outcome.durationMs)}</dd>
        </dl>
      )}
      {m && m.warnings.some((w) => !w.startsWith('grave build.protection.save_key_id')) && (
        <div className="export-warnings">
          <h4>Avisos</h4>
          <ul>
            {m.warnings.filter((w) => !w.startsWith('grave build.protection.save_key_id')).map((w, i) => {
              const f = explainLine(w);
              return (
                <li key={i} data-code={f.code}>
                  {f.text}
                  {f.code && !f.detail.endsWith(f.text) && (
                    <details>
                      <summary>Detalhes</summary>
                      <code>{f.detail}</code>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
