/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePreviewProject, openPreviewProject } from '../../preview/native';
import { AssetThumb, MediaCache, MediaProvider, assetUrl, mediaCache, safeAssetSegments } from '.';

afterEach(cleanup);
beforeEach(() => mediaCache.clear());

const demo = JSON.parse(readFileSync(resolve(__dirname, '../../../docs/specs/examples/demo-project/assets.json'), 'utf8')) as { assets?: Record<string, { path: string; type: string }> } & Record<string, { path: string; type: string }>;
const assets = Object.entries(demo.assets ?? demo);

describe('URL de mídia: só a pasta do projeto', () => {
  it('monta a URL pelo protocolo do sistema e codifica cada segmento', () => {
    expect(assetUrl('backgrounds/noraneko/Train_beach.png', 'linux')).toBe('vnpreview://localhost/project/assets/backgrounds/noraneko/Train_beach.png');
    expect(assetUrl('fotos/praia e mar.png', 'windows')).toBe('http://vnpreview.localhost/project/assets/fotos/praia%20e%20mar.png');
    expect(assetUrl('a.png', 'macos', 2)).toBe('vnpreview://localhost/project/assets/a.png?v=2');
  });

  it('recusa caminhos que saem da pasta de assets', () => {
    for (const bad of ['', '/etc/passwd', '../project.json', 'a/../../project.json', 'a/./b.png', 'a//b.png', 'C:/Windows/x.png', 'C:\\x.png', 'a\\b.png', 'file:///x.png', 'a\0b.png', '.vnstudio/../x']) {
      expect(safeAssetSegments(bad), JSON.stringify(bad)).toBeNull();
      expect(assetUrl(bad, 'linux'), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('MediaCache', () => {
  it('descarta o mais antigo ao passar do limite e lembra do que foi usado há pouco', () => {
    const c = new MediaCache(2);
    c.set('a', 'ok');
    c.set('b', 'error');
    c.get('a');
    c.set('c', 'ok');
    expect(c.get('b')).toBeUndefined();
    expect(c.get('a')).toBe('ok');
    expect(c.size).toBe(2);
  });

  it('bump muda a versão do asset e avisa quem escuta', () => {
    const c = new MediaCache();
    const seen = vi.fn();
    c.subscribe(seen);
    expect(c.version('a.png')).toBe(0);
    c.bump('a.png');
    expect(c.version('a.png')).toBe(1);
    expect(seen).toHaveBeenCalledOnce();
  });
});

describe('AssetThumb', () => {
  async function renderThumb(path: string, type: string, alt: string) {
    render(
      <MediaProvider root="/p" platform="linux">
        <AssetThumb path={path} type={type} alt={alt} />
      </MediaProvider>,
    );
    await act(async () => {});
  }

  it('toda imagem da demo aparece em miniatura pela URL do protocolo do projeto', async () => {
    const images = assets.filter(([, a]) => ['image', 'background', 'sprite'].includes(a.type));
    expect(images.length).toBeGreaterThanOrEqual(20);
    for (const [id, a] of images) {
      await renderThumb(a.path, a.type, id);
      const img = screen.getByAltText(id) as HTMLImageElement;
      expect(img.src).toBe(assetUrl(a.path, 'linux'));
      cleanup();
    }
  });

  it('arquivo que não abre vira um aviso, e o resultado fica no cache', async () => {
    await renderThumb('backgrounds/x.png', 'background', 'bg/x');
    fireEvent.error(screen.getByAltText('bg/x'));
    expect(screen.getByRole('img', { name: /bg\/x/ })).toHaveClass('asset-thumb-missing');
    expect(mediaCache.get('vnpreview://localhost/project/assets/backgrounds/x.png')).toBe('error');
    cleanup();
    await renderThumb('backgrounds/x.png', 'background', 'bg/x');
    expect(screen.queryByAltText('bg/x')).toBeNull();
    expect(screen.getByRole('img', { name: /bg\/x/ })).toHaveClass('asset-thumb-missing');
  });

  it('caminho recusado não gera URL: mostra o aviso', async () => {
    await renderThumb('../project.json', 'image', 'fora');
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByRole('img', { name: /fora/ })).toHaveClass('asset-thumb-missing');
  });

  it('fonte e som mostram o ícone do tipo; som com ouvir tem botão', async () => {
    await renderThumb('fonts/a.ttf', 'font', 'font/a');
    expect(screen.getByRole('img', { name: 'font/a' })).toHaveTextContent('Aa');
    cleanup();
    render(
      <MediaProvider root="/p" platform="linux">
        <AssetThumb path="audio/a.ogg" type="audio_music" alt="mus/a" playable />
      </MediaProvider>,
    );
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Play mus/a' })).toBeInTheDocument();
  });

  it('fora do provedor, mostra o aviso em vez de quebrar', () => {
    render(<AssetThumb path="a.png" type="image" alt="a" />);
    expect(screen.getByRole('img', { name: /a/ })).toHaveClass('asset-thumb-missing');
  });
});

describe('mapa do vnpreview compartilhado', () => {
  it('só fecha quando o último usuário sai', async () => {
    const calls: string[] = [];
    vi.resetModules();
    vi.doMock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: async (cmd: string) => void calls.push(cmd) }));
    const native = await import('../../preview/native');
    await native.openPreviewProject('/p');
    await native.openPreviewProject('/p');
    await native.closePreviewProject();
    expect(calls).toEqual(['preview_open_project', 'preview_open_project']);
    await native.closePreviewProject();
    expect(calls.at(-1)).toBe('preview_close_project');
    vi.doUnmock('@tauri-apps/api/core');
    expect(typeof openPreviewProject).toBe('function');
    expect(typeof closePreviewProject).toBe('function');
  });
});
