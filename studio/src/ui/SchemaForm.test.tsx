import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SchemaForm } from './SchemaForm';

afterEach(cleanup);

describe('SchemaForm', () => {
  it('enum numérico grava número, não texto', () => {
    let out: unknown;
    render(<SchemaForm schema={{ type: 'object', properties: { level: { enum: [1, 2, 3], title: 'Level' } } }} value={undefined} onChange={(v) => (out = v)} />);
    fireEvent.change(screen.getByLabelText('Level'), { target: { value: '2' } });
    expect(out).toEqual({ level: 2 });
  });

  it('formatos vn-* vão para o chamador e vazio tira a chave', () => {
    let out: unknown;
    render(
      <SchemaForm
        schema={{ type: 'object', properties: { who: { type: 'string', format: 'vn-character', title: 'Who' } } }}
        value={{ who: 'alice' }}
        onChange={(v) => (out = v)}
        renderFormat={(f, slot) => (f === 'vn-character' ? <button type="button" onClick={() => slot.onChange('')}>{`pick:${slot.value}`}</button> : null)}
      />,
    );
    fireEvent.click(screen.getByText('pick:alice'));
    expect(out).toBeUndefined();
  });
});
