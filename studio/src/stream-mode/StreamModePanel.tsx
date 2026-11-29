import './stream-mode.css';
import { useId, useState, useSyncExternalStore } from 'react';
import type { DocumentStore, LogicalDocument } from '../document';
import { useDocumentSession } from '../document/session';
import { useReveal } from '../navigation/reveal';
import { clearStepMark, collectMarks, type StreamMark } from './model';
import { useStreamView } from './view';

function useDoc(store: DocumentStore | null): LogicalDocument | undefined {
  return useSyncExternalStore(
    (notify) => (store ? store.subscribe(notify) : () => undefined),
    () => store?.getState().doc,
  );
}

const SECTIONS = [
  { key: 'assets', title: 'Assets', empty: 'Nenhum asset com versão censurada. No Asset Manager, escolha “Versão censurada” em uma imagem, sprite ou som.' },
  { key: 'texts', title: 'Falas, perguntas e opções', empty: 'Nenhum texto com versão censurada. No editor de cenas, use “Adicionar versão censurada” numa fala, pergunta ou opção.' },
  { key: 'steps', title: 'Passos', empty: 'Nenhum passo marcado como “Só sem censura” ou “Só com censura”.' },
] as const;

export interface StreamModePanelProps {
  store?: DocumentStore;
}

/** Painel "Modo stream" (Req §11.2): tudo que está marcado, com atalho para cada item, e o interruptor "Ver como modo stream". */
export function StreamModePanel({ store: given }: StreamModePanelProps) {
  const sessionStore = useDocumentSession((s) => s.store);
  const store = given ?? sessionStore;
  const doc = useDoc(store);
  const on = useStreamView((s) => s.on);
  const setOn = useStreamView((s) => s.setOn);
  const reveal = useReveal((s) => s.reveal);
  const switchId = useId();
  const [error, setError] = useState<string | null>(null);
  if (!store || !doc) return null;

  const marks = collectMarks(doc);
  const clear = (m: StreamMark): void => {
    if (!m.ignored) return;
    setError(null);
    try {
      store.run(clearStepMark, m.ignored);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="stream-panel" aria-labelledby="sm-title">
      <h2 id="sm-title">Modo stream</h2>
      <p className="ps-desc">
        O modo stream mostra a mesma cena com outra apresentação: a história, as escolhas e os efeitos não mudam. Aqui está tudo o que você marcou como versão censurada.
      </p>
      <label className="sm-switch" htmlFor={switchId}>
        <input id={switchId} type="checkbox" role="switch" checked={on} onChange={(e) => setOn(e.target.checked)} />
        Ver como modo stream
      </label>
      <p role="status" className="ps-desc">
        {on ? 'O roteiro, as miniaturas e o Menu Editor mostram a versão censurada. Nada do projeto é alterado por isso.' : 'Ligue para conferir como o jogo fica com o modo stream ligado.'}
      </p>
      {error && <p role="alert">{error}</p>}
      <p>{marks.total === 0 ? 'Nada está marcado ainda.' : `${marks.total} ${marks.total === 1 ? 'item marcado' : 'itens marcados'}.`}</p>
      {SECTIONS.map((s) => {
        const items = marks[s.key];
        return (
          <section key={s.key} aria-label={s.title} className="sm-section">
            <h3>
              {s.title} <span className="sm-count">{items.length}</span>
            </h3>
            {items.length === 0 ? (
              <p className="ps-desc">{s.empty}</p>
            ) : (
              <ul>
                {items.map((m) => (
                  <li key={m.key} data-kind={m.kind}>
                    <span className="sm-where">{m.where}</span>
                    <span className="sm-what">{m.what}</span>
                    <span className={`sm-effect${m.ignored ? ' sm-warn' : ''}`}>{m.effect}</span>
                    <button type="button" aria-label={`Ir até ${m.where}: ${m.what}`} onClick={() => reveal(m.target)}>
                      Ir até lá
                    </button>
                    {m.ignored && (
                      <button type="button" aria-label={`Tirar a marca de ${m.what}`} onClick={() => clear(m)}>
                        Tirar a marca
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </section>
  );
}
