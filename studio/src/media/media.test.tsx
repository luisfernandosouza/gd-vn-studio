/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePreviewProject, openPreviewProject } from '../../preview/native';
import { AssetThumb, MediaCache, MediaProvider, assetUrl, mediaCache, safeAssetSegments } from '.';
import { MediaContext } from './media-context';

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

describe('ouvir um som no Studio', () => {
  /** Dublê do `<audio>`: quais URLs tocam é o teste que diz. */
  class FakeAudio {
    static made: FakeAudio[] = [];
    static plays: (src: string) => boolean = () => true;
    src = '';
    playing = false;
    onended: (() => void) | null = null;
    constructor() {
      FakeAudio.made.push(this);
    }
    async play() {
      if (!FakeAudio.plays(this.src)) throw new Error('NotSupportedError');
      this.playing = true;
    }
    pause() {
      this.playing = false;
    }
  }
  const sounding = () => FakeAudio.made.filter((a) => a.playing).map((a) => a.src);
  const url = (p: string) => (p.startsWith('x') ? null : `u:${p}`);
  const tree = (paths: string[], bytesFor?: (p: string) => Promise<Uint8Array | null>) => (
    <MediaContext.Provider value={{ urlFor: url, bytesFor }}>
      {paths.map((p, i) => (
        <AssetThumb key={i} path={p} type="audio_sfx" alt={p} playable />
      ))}
    </MediaContext.Provider>
  );
  const click = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name }));
    await act(async () => {});
  };

  beforeEach(() => {
    FakeAudio.made = [];
    FakeAudio.plays = () => true;
    vi.stubGlobal('Audio', FakeAudio);
    URL.createObjectURL = () => 'blob:1';
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('ouvir outro som para o que tocava', async () => {
    render(tree(['a.ogg', 'b.ogg']));
    await click('Play a.ogg');
    await click('Play b.ogg');
    expect(sounding()).toEqual(['u:b.ogg']);
    expect(screen.getByRole('button', { name: 'Play a.ogg' })).toBeInTheDocument();
    await click('Stop b.ogg');
    expect(sounding()).toEqual([]);
  });

  it('trocar o asset escolhido, ou sair da tela, para o som', async () => {
    const { rerender, unmount } = render(tree(['a.ogg']));
    await click('Play a.ogg');
    rerender(tree(['b.ogg']));
    expect(sounding()).toEqual([]);
    await click('Play b.ogg');
    expect(sounding()).toEqual(['u:b.ogg']);
    unmount();
    expect(sounding()).toEqual([]);
  });

  it('webview que não toca pelo protocolo: usa os bytes do arquivo', async () => {
    FakeAudio.plays = (src) => src.startsWith('blob:');
    render(tree(['a.ogg'], async () => new Uint8Array([1])));
    await click('Play a.ogg');
    expect(sounding()).toEqual(['blob:1']);
    await click('Stop a.ogg');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  });

  it('som que não toca avisa, e dá para tentar de novo', async () => {
    FakeAudio.plays = () => false;
    render(tree(['a.ogg'], async () => null));
    await click('Play a.ogg');
    FakeAudio.plays = () => true;
    await click('Could not play a.ogg. The file may be missing or in a format this computer cannot open.');
    expect(screen.getByRole('button', { name: 'Stop a.ogg' })).toBeInTheDocument();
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
