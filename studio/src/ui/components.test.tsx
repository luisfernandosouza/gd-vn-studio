import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu, EntityPicker, IconButton, Menu, Notice, Panel, SplitPane, type EntityOption } from '.';

afterEach(cleanup);

describe('IconButton', () => {
  it('tem nome acessível e dica, e alterna com aria-pressed', () => {
    const onClick = vi.fn();
    render(<IconButton label="Mostrar" icon="👁" pressed onClick={onClick} />);
    const b = screen.getByRole('button', { name: 'Mostrar' });
    expect(b).toHaveAttribute('title', 'Mostrar');
    expect(b).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('Notice', () => {
  it('erro e alerta são role=alert; informação é status; fechar chama onClose', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Notice tone="error" closeLabel="Fechar" onClose={onClose}>
        Não gravou
      </Notice>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Não gravou');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(onClose).toHaveBeenCalledOnce();
    rerender(<Notice>Tudo salvo</Notice>);
    expect(screen.getByRole('status')).toHaveTextContent('Tudo salvo');
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Panel', () => {
  it('é uma região nomeada pelo título, com ações no cabeçalho', () => {
    render(
      <Panel title="Problemas" actions={<IconButton label="Fechar" icon="✕" />}>
        corpo
      </Panel>,
    );
    const region = screen.getByRole('region', { name: 'Problemas' });
    expect(within(region).getByText('corpo')).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: 'Fechar' })).toBeInTheDocument();
  });
});

describe('SplitPane', () => {
  it('o divisor é focável, move por setas, Shift, Home e End e respeita os limites', () => {
    const onChange = vi.fn();
    render(<SplitPane label="Divisor" first="A" second="B" initial={0.5} min={0.2} max={0.8} onChange={onChange} />);
    const sep = screen.getByRole('separator', { name: 'Divisor' });
    expect(sep).toHaveAttribute('tabindex', '0');
    expect(sep).toHaveAttribute('aria-valuenow', '50');
    fireEvent.keyDown(sep, { key: 'ArrowRight' });
    expect(sep).toHaveAttribute('aria-valuenow', '52');
    fireEvent.keyDown(sep, { key: 'ArrowLeft', shiftKey: true });
    expect(sep).toHaveAttribute('aria-valuenow', '42');
    fireEvent.keyDown(sep, { key: 'End' });
    expect(sep).toHaveAttribute('aria-valuenow', '80');
    fireEvent.keyDown(sep, { key: 'ArrowRight' });
    expect(sep).toHaveAttribute('aria-valuenow', '80');
    fireEvent.keyDown(sep, { key: 'Home' });
    expect(sep).toHaveAttribute('aria-valuenow', '20');
    expect(onChange).toHaveBeenLastCalledWith(0.2);
  });

  it('no modo vertical as setas válidas são cima e baixo', () => {
    render(<SplitPane direction="vertical" label="Divisor" first="A" second="B" />);
    const sep = screen.getByRole('separator');
    expect(sep).toHaveAttribute('aria-orientation', 'horizontal');
    fireEvent.keyDown(sep, { key: 'ArrowDown' });
    expect(sep).toHaveAttribute('aria-valuenow', '52');
    fireEvent.keyDown(sep, { key: 'ArrowRight' });
    expect(sep).toHaveAttribute('aria-valuenow', '52');
  });
});

describe('Menu alinhado à direita (F6.5)', () => {
  it('align="end" ancora o menu na borda direita do botão, para não passar da janela', () => {
    const { container } = render(<Menu label="Menu" align="end" items={[{ id: 'a', label: 'Preferências', onSelect: () => {} }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(container.querySelector('.ui-menu-popup')).toHaveClass('ui-menu-popup-end');
  });

  it('sem align, o menu abre alinhado à esquerda do botão (como antes)', () => {
    const { container } = render(<Menu label="Menu" items={[{ id: 'a', label: 'Preferências', onSelect: () => {} }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(container.querySelector('.ui-menu-popup')).not.toHaveClass('ui-menu-popup-end');
  });
});

describe('Menu', () => {
  const setup = () => {
    const calls: string[] = [];
    render(
      <Menu
        label="Arquivo"
        items={[
          { id: 'a', label: 'Novo', onSelect: () => calls.push('novo') },
          { id: 'b', label: 'Abrir', disabled: true, onSelect: () => calls.push('abrir') },
          { id: 'c', label: 'Apagar', danger: true, separatorBefore: true, onSelect: () => calls.push('apagar') },
        ]}
      />,
    );
    return calls;
  };

  it('abre pelo botão, o foco vai ao primeiro item e as setas pulam o desabilitado', () => {
    setup();
    const button = screen.getByRole('button', { name: 'Arquivo' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0]!, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: 'Apagar' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Apagar' }), { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: 'Novo' })).toHaveFocus();
  });

  it('Enter escolhe, fecha e devolve o foco ao botão; Esc fecha sem escolher', () => {
    const calls = setup();
    const button = screen.getByRole('button', { name: 'Arquivo' });
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();
    expect(calls).toEqual([]);
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Novo' }));
    expect(calls).toEqual(['novo']);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();
  });

  it('item desabilitado não executa e clicar fora fecha', () => {
    const calls = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Arquivo' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Abrir' }));
    expect(calls).toEqual([]);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('ContextMenu', () => {
  it('abre com o botão direito e com Shift+F10, escolhe por teclado e Esc devolve o foco à área', () => {
    const calls: string[] = [];
    render(
      <ContextMenu label="Passo" items={[{ id: 'd', label: 'Duplicar', onSelect: () => calls.push('dup') }]}>
        <span>área</span>
      </ContextMenu>,
    );
    const area = screen.getByText('área').parentElement!;
    fireEvent.contextMenu(area, { clientX: 10, clientY: 20 });
    expect(screen.getByRole('menu', { name: 'Passo' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Duplicar' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(area).toHaveFocus();
    fireEvent.keyDown(area, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicar' }));
    expect(calls).toEqual(['dup']);
  });
});

describe('EntityPicker', () => {
  const options: EntityOption[] = [
    { id: 'u1', label: 'Alice', hint: 'Capítulo 1' },
    { id: 'u2', label: 'Álvaro' },
    { id: 'u3', label: 'Beatriz' },
  ];
  function Harness({ onPick }: { onPick?: (v: string | null) => void }) {
    const [value, setValue] = useState<string | null>('u3');
    return (
      <EntityPicker
        label="Personagem"
        options={options}
        value={value}
        emptyText="Nada encontrado"
        clearLabel="Limpar"
        onChange={(v) => {
          setValue(v);
          onPick?.(v);
        }}
      />
    );
  }

  it('mostra o nome (não o id) e filtra sem acento nem maiúsculas', () => {
    render(<Harness />);
    const box = screen.getByRole('combobox', { name: 'Personagem' });
    expect(box).toHaveValue('Beatriz');
    fireEvent.change(box, { target: { value: 'ALV' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Álvaro']);
    fireEvent.change(box, { target: { value: 'capitulo' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['AliceCapítulo 1']);
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('Nada encontrado')).toBeInTheDocument();
  });

  it('setas movem, Enter escolhe, Esc fecha sem mudar e o botão limpa', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const box = screen.getByRole('combobox', { name: 'Personagem' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box.getAttribute('aria-activedescendant')).toMatch(/u2$/);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onPick).toHaveBeenLastCalledWith('u2');
    expect(box).toHaveValue('Álvaro');
    expect(box).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(box).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }));
    expect(onPick).toHaveBeenLastCalledWith(null);
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
  });

  it('escolher com o mouse funciona', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const box = screen.getByRole('combobox', { name: 'Personagem' });
    act(() => box.focus());
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: /Alice/ }));
    expect(onPick).toHaveBeenCalledWith('u1');
  });
});
