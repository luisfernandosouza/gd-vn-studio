import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useReveal } from '../navigation/reveal';
import type { ValidationController } from './controller';
import { createStore } from 'zustand/vanilla';
import type { Problem } from './engine';
import { ProblemsPanel } from './ProblemsPanel';
import { useValidationSession } from './session';

const problem = (over: Partial<Problem>): Problem => ({
  key: 'k',
  severity: 'error',
  code: 'R006',
  message: 'O passo 2 da cena “Praia” aponta para uma cena que foi apagada.',
  place: 'o passo 2 da cena “Praia”',
  detail: 'cena X não existe',
  target: { kind: 'scene', sceneId: 's1', nodeId: 'b' },
  ...over,
});

function fakeController(problems: Problem[]): ValidationController {
  return { store: createStore(() => ({ status: 'ready' as const, problems, revision: 1, failure: null })) } as unknown as ValidationController;
}

afterEach(() => {
  cleanup();
  useValidationSession.setState({ controller: null });
  useReveal.setState({ target: null, seq: 0 });
});

describe('ProblemsPanel', () => {
  it('sem projeto aberto não mostra nada', () => {
    const { container } = render(<ProblemsPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lista erros antes dos avisos e "Ir até lá" pede o ponto exato', () => {
    const warning = problem({ key: 'w', severity: 'warning', code: 'W001', message: 'Este passo nunca é alcançado.', target: { kind: 'scene', sceneId: 's1', nodeId: 'c' } });
    act(() => useValidationSession.setState({ controller: fakeController([warning, problem({})]) }));
    render(<ProblemsPanel />);
    expect(screen.getByText(/1 error\(s\), 1 warning\(s\)/)).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveAttribute('data-code', 'R006');
    expect(items[1]).toHaveAttribute('data-code', 'W001');
    fireEvent.click(screen.getAllByRole('button')[0]!);
    expect(useReveal.getState().target).toEqual({ kind: 'scene', sceneId: 's1', nodeId: 'b' });
    expect(useReveal.getState().seq).toBe(1);
  });
});
