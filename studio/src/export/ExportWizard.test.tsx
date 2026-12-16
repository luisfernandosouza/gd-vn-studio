/// <reference types="node" />
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { listPoints } from '../history';
import { openProject } from '../project-manager/open';
import { useProjectSession } from '../project-manager/session';
import { ExportWizard } from './ExportWizard';
import type { BuildOutcome, ExportIo } from './io';
import { useI18n } from '../i18n';

useI18n.setState({ locale: 'pt-BR' });

const manifest = (over: Record<string, unknown> = {}): NonNullable<BuildOutcome['manifest']> =>
  ({
    manifest_version: 1,
    build_id: '20261129-100000-9f2c1a7b',
    project: { id: 'seaside_story', version: '0.1.0', content_hash: 'sha256-x' },
    created_at: '2026-11-29T10:00:00Z',
    type: 'release',
    edition: 'standard',
    tools: { studio: '1.0.0', runtime: '1.0.0', runtime_sdk: '1.0.0', godot: '4.7.2', godot_label: '4.7.2-stable' },
    plugins: [{ id: 'vnstudio.fishing', version: '1.0.0', integrity: 'sha256-x' }],
    locales: ['en'],
    protection: { encrypt_pck: false, save_tamper: 'flag', save_key_id: '5f1c0a93' },
    outputs: [],
    warnings: ['B010 O jogo para windows não foi assinado. Os jogadores verão um alerta de segurança ao abrir.'],
    ...over,
  }) as never;

const okPlatform = (platform: 'windows' | 'linux' | 'web') => ({
  platform,
  ok: true,
  file: `/saida/Seaside Story-0.1.0-${platform}.zip`,
  bytes: 5 * 1048576,
  signed: false,
  durationMs: 65_000,
  warnings: [],
  log: '',
});

function fakeIo(over: Partial<ExportIo> = {}): ExportIo & { builds: Parameters<ExportIo['runBuild']>[0][]; revealed: string[] } {
  const builds: Parameters<ExportIo['runBuild']>[0][] = [];
  const revealed: string[] = [];
  const io: ExportIo = {
    defaultOutDir: async (id, v) => `/docs/VN Studio Builds/${id}/${v}`,
    pickOutDir: async () => null,
    outputExists: async () => false,
    iconSize: async () => ({ width: 1024, height: 1024 }),
    saveKeyAvailable: async () => true,
    importSaveKey: async () => true,
    templates: async () => 'ready',
    runBuild: async (req, onLog) => {
      builds.push(req);
      onLog('compilando o bundle e montando o staging');
      return { exitCode: 0, manifest: manifest(), platforms: req.platforms.map((p) => okPlatform(p as 'windows')), durationMs: 190_000 };
    },
    reveal: async (p) => void revealed.push(p),
    ...over,
  };
  return Object.assign(io, { builds, revealed });
}

async function setup(io: ExportIo, tweak?: (project: Record<string, unknown>) => void) {
  const fs = demoMemoryFs();
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('demo não abriu');
  useProjectSession.setState({ current: opened.project });
  const store = await openDocumentSession(fs, opened.project);
  if (tweak) {
    const project = structuredClone(store.getState().doc.project);
    tweak(project);
    store.applyEdit([{ op: 'replace', path: '/project', value: project }], { label: 'teste', autoTest: true });
  }
  render(<ExportWizard fs={fs} store={store} io={io} />);
  return { fs, store };
}

const HEADINGS = ['Validação', 'Informações do jogo', 'Plataformas', 'Proteção', 'Arquivos de exportação do Godot', 'Gerar o jogo'];
/** Espera o botão ligar, clica e espera a etapa seguinte aparecer (a gravação do project.json é assíncrona). */
async function advance(to: number) {
  const button = screen.getByRole('button', { name: 'Continuar' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await screen.findByRole('heading', { name: HEADINGS[to]! });
}
const advanceTo = async (to: number, from = 0) => {
  for (let i = from + 1; i <= to; i++) await advance(i);
};

afterEach(async () => {
  cleanup();
  await closeDocumentSession();
});

describe('ExportWizard (M7-06)', () => {
  it('exporta a demo para Windows, Linux e Web e mostra o relatório por plataforma', async () => {
    const io = fakeIo();
    const { store, fs } = await setup(io);
    await screen.findByText(/O projeto está pronto para exportar/);
    await advance(1);
    // informações: versão e ícone já estão na demo
    expect((screen.getByLabelText('Versão do jogo') as HTMLInputElement).value).toBe('0.1.0');
    await advance(2);
    // plataformas: a demo tem Windows e Linux; liga Web
    fireEvent.click(screen.getByLabelText('Web'));
    expect((screen.getByLabelText('Windows') as HTMLInputElement).checked).toBe(true);
    await advanceTo(5, 2);
    expect((screen.getByLabelText('Pasta das entregas') as HTMLInputElement).value).toBe('/docs/VN Studio Builds/seaside_story/0.1.0');
    fireEvent.click(screen.getByRole('button', { name: 'Gerar o jogo' }));

    await screen.findByRole('table');
    expect(io.builds).toHaveLength(1);
    expect(io.builds[0]!.platforms).toEqual(['windows', 'linux', 'web']);
    expect(io.builds[0]!.edition).toBe('standard');
    for (const name of ['Windows', 'Linux', 'Web']) {
      const row = screen.getByRole('row', { name: new RegExp(`^${name}`) });
      expect(within(row).getByText('Gerado')).toBeTruthy();
      expect(within(row).getByText('5,0 MB')).toBeTruthy();
      expect(within(row).getByText('1 min 05 s')).toBeTruthy();
    }
    // BS §9.3: um ponto automático antes do build guarda o build_id
    const points = (await listPoints(fs, PROJECT_ROOT)).filter((p) => p.kind === 'build');
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({ reason: 'before-build', buildIds: ['20261129-100000-9f2c1a7b'] });
    expect(screen.getByText(/Studio 1\.0\.0, runtime 1\.0\.0, Godot 4\.7\.2-stable/)).toBeTruthy();
    expect(screen.getByText('vnstudio.fishing 1.0.0')).toBeTruthy();
    expect(screen.getByText(/não foi assinado/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar Linux na pasta' }));
    expect(io.revealed).toEqual(['/saida/Seaside Story-0.1.0-linux.zip']);

    // o primeiro build de release grava a impressão digital da chave no project.json (BS §8.1)
    await waitFor(() => expect(((store.getState().doc.project.build as Record<string, unknown>).protection as Record<string, unknown>).save_key_id).toBe('5f1c0a93'));
    expect((store.getState().doc.project.build as Record<string, unknown>).platforms).toEqual(['windows', 'linux', 'web']);
  });

  it('se o ponto do histórico não puder ser criado, o build segue e o log diz o motivo (BS §9.3)', async () => {
    const io = fakeIo();
    const { fs } = await setup(io);
    const write = fs.writeText.bind(fs);
    fs.writeText = async (path: string, text: string) => {
      if (path.includes('/history/')) throw new Error('disco protegido');
      return write(path, text);
    };
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(5);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar o jogo' }));
    await screen.findByRole('table');
    expect(io.builds).toHaveLength(1);
    expect(screen.getByText(/Não foi possível criar o ponto no histórico antes do build \(.*disco protegido.*\)/)).toBeTruthy();
    expect((await listPoints(fs, PROJECT_ROOT)).filter((p) => p.kind === 'build')).toHaveLength(0);
  });

  it('se anotar o build_id no ponto falhar, o log diz qual build ficou sem anotação', async () => {
    const io = fakeIo();
    const { fs } = await setup(io);
    const write = fs.writeText.bind(fs);
    let pointWrites = 0;
    fs.writeText = async (path: string, text: string) => {
      if (path.includes('/history/points/') && ++pointWrites > 1) throw new Error('arquivo em uso');
      return write(path, text);
    };
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(5);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar o jogo' }));
    await screen.findByRole('table');
    expect(screen.getByText(/Não foi possível anotar o build 20261129-100000-9f2c1a7b no ponto do histórico \(arquivo em uso\)/)).toBeTruthy();
  });

  it('pede a versão que falta (R021) em vez de bloquear na validação', async () => {
    await setup(fakeIo(), (p) => void delete p.version);
    await screen.findByText(/O projeto está pronto para exportar/);
    await advance(1);
    const field = screen.getByLabelText('Versão do jogo');
    expect(screen.getByRole('alert').textContent).toMatch(/Informe a versão/);
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
    fireEvent.change(field, { target: { value: '1.0' } });
    expect(screen.getByRole('alert').textContent).toMatch(/1\.2\.3/);
    fireEvent.change(field, { target: { value: '1.0.0' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continuar' })).toBeEnabled());
  });

  it('recusa ícone menor que 512×512', async () => {
    await setup(fakeIo({ iconSize: async () => ({ width: 256, height: 256 }) }));
    await screen.findByText(/O projeto está pronto para exportar/);
    await advance(1);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/256×256/));
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  });

  it('erro de validação bloqueia e "Ir até lá" aponta o problema', async () => {
    const io = fakeIo();
    const fs = demoMemoryFs();
    const opened = await openProject(fs, PROJECT_ROOT);
    if (opened.status !== 'opened') throw new Error('demo não abriu');
    useProjectSession.setState({ current: opened.project });
    const store = await openDocumentSession(fs, opened.project);
    const problem = { key: 'k', severity: 'error' as const, code: 'R006', message: 'O passo 2 da cena “Praia” aponta para uma cena apagada.', place: 'o passo 2 da cena “Praia”', detail: 'x', target: { kind: 'scene' as const, sceneId: 's1' } };
    render(<ExportWizard fs={fs} store={store} io={io} validate={async () => [problem]} />);
    await screen.findByText(/Corrija 1 erro/);
    expect(screen.getByText(/aponta para uma cena apagada/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  });

  it('para e pede a chave de saves quando falta, sem gerar outra (aceite do M7-06)', async () => {
    let available = false;
    const importSaveKey = vi.fn(async () => ((available = true), true));
    const io = fakeIo({ saveKeyAvailable: async () => available, importSaveKey });
    await setup(io, (p) => {
      const build = p.build as Record<string, unknown>;
      build.protection = { save_key_id: 'a1b2c3d4' };
    });
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(3);
    const stop = await screen.findByText(/A chave de saves deste projeto não está neste computador/);
    expect(stop.closest('[data-code="B017"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Importar chave de saves' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continuar' })).toBeEnabled());
    expect(importSaveKey).toHaveBeenCalledWith('seaside_story', expect.any(String));
    expect(io.builds).toHaveLength(0);
  });

  it('gerar chave nova exige marcar a confirmação e vai para o build', async () => {
    const io = fakeIo({ saveKeyAvailable: async () => false });
    await setup(io, (p) => void ((p.build as Record<string, unknown>).protection = { save_key_id: 'a1b2c3d4' }));
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(3);
    await screen.findByText(/não está neste computador/);
    fireEvent.click(screen.getByLabelText('Gerar uma chave nova mesmo assim'));
    expect(screen.getByText(/Uma chave nova será gerada/)).toBeTruthy();
    await advanceTo(5, 3);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar o jogo' }));
    await screen.findByRole('table');
    expect(io.builds[0]!.newSaveKey).toBe(true);
  });

  it('o build para com B017 quando só ele sabe da falta: mostra a frase simples e o botão de importar', async () => {
    const io = fakeIo({
      saveKeyAvailable: async () => null,
      runBuild: async () => ({ exitCode: 2, error: 'B017: a chave de saves a1b2c3d4 não está neste computador.', platforms: [], durationMs: 800 }),
    });
    await setup(io);
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(5);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar o jogo' }));
    await screen.findByText(/O build parou/);
    expect(screen.getByText(/A chave de saves deste projeto não está neste computador/)).toBeTruthy();
    expect(screen.getByText('a1b2c3d4', { exact: false, selector: 'pre' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Importar chave de saves' }).length).toBeGreaterThan(0);
  });

  it('B017 por falta do cofre do sistema (Linux sem secret-tool): explica o que instalar e não oferece importar chave (#393)', async () => {
    const io = fakeIo({
      saveKeyAvailable: async () => null,
      runBuild: async () => ({
        exitCode: 2,
        error: 'B017: cofre do sistema indisponível: o programa secret-tool não está instalado, então não dá para guardar a chave de saves.',
        platforms: [],
        durationMs: 800,
      }),
    });
    await setup(io);
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(5);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar o jogo' }));
    await screen.findByText(/O build parou/);
    expect(screen.getByText(/libsecret-tools/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Importar chave de saves' })).toBeNull();
  });

  it('falha de uma plataforma não esconde as outras e traduz o código', async () => {
    const io = fakeIo({
      runBuild: async () => ({
        exitCode: 3,
        manifest: manifest({ warnings: ['B007 A geração do jogo para web falhou. Veja os detalhes.'] }),
        platforms: [okPlatform('linux'), { platform: 'web', ok: false, code: 'B007', message: 'A geração do jogo para web falhou. Veja os detalhes.', warnings: [], log: 'ERROR: boom', durationMs: 4000 }],
        durationMs: 70_000,
      }),
    });
    await setup(io);
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(5);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar o jogo' }));
    const web = await screen.findByRole('row', { name: /^Web/ });
    expect(within(web).getByText(/Falhou: A geração do jogo para Web falhou/)).toBeTruthy();
    expect(within(web).getByText('ERROR: boom')).toBeTruthy();
    expect(within(screen.getByRole('row', { name: /^Linux/ })).getByText('Gerado')).toBeTruthy();
  });

  it('pede confirmação para substituir uma entrega da mesma versão', async () => {
    const io = fakeIo({ outputExists: async () => true });
    await setup(io);
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(5);
    const button = await screen.findByRole('button', { name: 'Gerar o jogo' });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Substituir/));
    expect(button).toBeEnabled();
  });

  it('templates ausentes: bloqueia e baixa pelo assistente', async () => {
    let status: 'missing' | 'ready' = 'missing';
    const io = fakeIo({
      templates: async () => status,
      installTemplates: async (progress) => {
        progress('baixando 4.7.2-stable');
        status = 'ready';
      },
    });
    await setup(io);
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(4);
    await screen.findByText(/Faltam os arquivos de exportação/);
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Baixar arquivos de exportação' }));
    await screen.findByText('Os arquivos de exportação estão instalados.');
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeEnabled();
  });

  it('com conteúdo censurado, pergunta a edição e gera as duas em pastas separadas', async () => {
    const io = fakeIo();
    await setup(io);
    await screen.findByText(/O projeto está pronto para exportar/);
    await advanceTo(2);
    fireEvent.change(screen.getByLabelText('Edição'), { target: { value: 'both' } });
    await advanceTo(5, 2);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar o jogo' }));
    await screen.findByRole('region', { name: 'Relatório: Edição censurada' });
    expect(io.builds.map((b) => [b.edition, b.outDir.split('/').pop()])).toEqual([
      ['standard', 'completa'],
      ['censored', 'censurada'],
    ]);
  });
});
