// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { listPoints } from '../history/points';
import { commitInstall, planInstall } from './install';
import { createEmbeddedMinigame } from './embedded';
import { PluginInstallError } from './errors';
import { readLock } from './lock';
import { listInstalled, loadInstalledManifest, pluginUsages, removePlugin, storeInProject, trustPlugin } from './manage';
import { accessOperations, approveAll, buildPermissionRequest } from './permissions';
import { sriSha256 } from './package';
import { CATALOG_URL, FISHING_URL, fishingManifest, makeIo, makePackage, makeStore, MemoryIo, netWithFishing, ROOT } from './test-support';
import { isTrusted, machineIdFile } from './trust';
import { restoreMissing } from './restore';
import { usePluginRevision } from './revision';
import { useI18n } from '../i18n';

// Esta tela é testada em português (o texto que o autor lê).
useI18n.setState({ locale: 'pt-BR' });

const lockOf = (io: ReturnType<typeof makeIo>) => readLock(io.fs, ROOT);
const failure = async (p: Promise<unknown>): Promise<PluginInstallError> => {
  try {
    await p;
  } catch (e) {
    return e as PluginInstallError;
  }
  throw new Error('devia falhar');
};

describe('instalar do catálogo (Release)', () => {
  it('instala o fishing: concessões, lock com hash, cache e um passo de undo', async () => {
    const { net, fishing } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    const plan = await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT);
    expect(plan.items).toHaveLength(1);
    expect(plan.warnings).toEqual([]);
    expect(plan.items[0]!.request.capabilities.map((c) => c.phrase)).toContain('Tocar efeitos sonoros e sons de ambiente');
    await commitInstall(store, io, ROOT, plan, { 'vnstudio.fishing': approveAll(plan.items[0]!.request) });

    const entry = store.getState().doc.plugins['vnstudio.fishing'] as { version: string; source: string; grants: { capabilities: string[] } };
    expect(entry.version).toBe('^1.0.0');
    expect(entry.source).toBe('catalog:official');
    expect(entry.grants.capabilities).toEqual(['runtime:events.emit', 'runtime:audio.play', 'runtime:ui.overlay', 'editor:preview']);
    const lock = await lockOf(io);
    expect(lock.plugins['vnstudio.fishing']).toMatchObject({ version: '1.0.0', namespace: 'fishing', resolved: FISHING_URL, trust: 'official', integrity: await sriSha256(fishing), requested_by: ['project'] });
    // plugins.json foi gravado no disco pelo próprio store
    expect(JSON.parse(await io.fs.readText(`${ROOT}/plugins.json`)).plugins['vnstudio.fishing'].source).toBe('catalog:official');
    // antes de instalar, um ponto no histórico (#395)
    expect((await listPoints(io.fs, ROOT)).map((p) => p.reason)).toContain('plugin-install');
    expect(store.getState().undoStack).toHaveLength(1);
    store.undo();
    expect(store.getState().doc.plugins['vnstudio.fishing']).toBeUndefined();
  });

  it('segunda instalação usa o cache (sem baixar o pacote de novo) e o hash é conferido', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    const plan1 = await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT);
    await commitInstall(store, io, ROOT, plan1, {});
    net.requests.length = 0;
    await planInstall(io, makeStore(io).getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT);
    expect(net.requests).toEqual([CATALOG_URL]);
  });

  it('pacote diferente do catálogo é recusado e nada é gravado (B002)', async () => {
    const { net } = await netWithFishing();
    net.files.set(FISHING_URL, makePackage({ ...fishingManifest, description: 'adulterado' }));
    const io = makeIo(net);
    const store = makeStore(io);
    const err = await failure(planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT));
    expect(err.kind).toBe('integrity');
    expect(await io.fs.exists('/cache/plugins/vnstudio.fishing/1.0.0/vnstudio.fishing-1.0.0.vnplugin')).toBe(false);
    expect(store.getState().doc.plugins).toEqual({});
  });

  it('sem internet a mensagem explica; plugin fora do catálogo não existe', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    expect((await failure(planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'acme.nada' }, ROOT))).kind).toBe('not-found');
    net.online = false;
    expect((await failure(planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT))).kind).toBe('network');
  });

  it('versão revogada não é instalada e o motivo aparece', async () => {
    const { net } = await netWithFishing();
    const idx = JSON.parse(new TextDecoder().decode(net.files.get(CATALOG_URL)!));
    idx.plugins[0].versions[0].revoked = { reason: 'falha de segurança' };
    net.json(CATALOG_URL, idx);
    const io = makeIo(net);
    const err = await failure(planInstall(io, makeStore(io).getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT));
    expect(err.message).toContain('falha de segurança');
  });
});

describe('GitHub e arquivo (trust: local)', () => {
  const acme = { manifest_version: 1, id: 'acme.cards', namespace: 'cards', name: 'Cards', version: '1.2.0', capabilities: { runtime: ['ui.overlay'] } };

  it('github: instala com trust local e só executa depois da confirmação por máquina', async () => {
    const { net } = await netWithFishing();
    const bytes = makePackage(acme);
    const asset = 'https://github.com/acme/cards/releases/download/v1.2.0/acme.cards-1.2.0.vnplugin';
    net.files.set(asset, bytes);
    net.json('https://api.github.com/repos/acme/cards/releases?per_page=100&page=1', [
      { tag_name: 'v1.2.0', draft: false, assets: [{ name: 'acme.cards-1.2.0.vnplugin', url: 'https://api.github.com/a/1', browser_download_url: asset }] },
    ]);
    const io = makeIo(net);
    const store = makeStore(io);
    const plan = await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'github', owner: 'acme', repo: 'cards' }, ROOT);
    expect(plan.warnings).toEqual(['Este plugin não foi revisado pela equipe. Ele pode fazer qualquer coisa no jogo.']);
    await commitInstall(store, io, ROOT, plan, {});
    const entry = (await lockOf(io)).plugins['acme.cards']!;
    expect(entry).toMatchObject({ trust: 'local', resolved: asset, integrity: await sriSha256(bytes) });
    expect(store.getState().doc.plugins['acme.cards']).toMatchObject({ source: 'github:acme/cards' });

    expect((await listInstalled(io, ROOT, store.getState().doc))[0]).toMatchObject({ id: 'acme.cards', trust: 'local', trusted: false });
    await trustPlugin(io, ROOT, 'acme.cards');
    expect(await isTrusted(io, ROOT, 'acme.cards', entry)).toBe(true);
    // outra versão do pacote (outro hash) precisa de nova confirmação
    expect(await isTrusted(io, ROOT, 'acme.cards', { ...entry, integrity: 'sha256-outro' })).toBe(false);
    // a confirmação fica em .vnstudio/, fora do Git
    expect(await io.fs.exists(`${ROOT}/.vnstudio/plugin-trust.json`)).toBe(true);
    // o mesmo arquivo noutra máquina (projeto copiado) não vale
    await io.fs.writeText(machineIdFile(io), 'outra-maquina');
    expect(await isTrusted(io, ROOT, 'acme.cards', entry)).toBe(false);
    // nem um lock que se diz oficial e o catálogo não confirma
    expect(await isTrusted(io, ROOT, 'acme.cards', { ...entry, trust: 'official' })).toBe(false);
  });

  it('repositório privado sem token explica como criar o token', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const err = await failure(planInstall(io, makeStore(io).getState().doc, await lockOf(io), { kind: 'github', owner: 'estudio', repo: 'privado' }, ROOT));
    expect(err.kind).toBe('token-required');
    expect(err.message).toContain('token');
  });

  it('arquivo .vnplugin vira pacote guardado em vendor/plugins/', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const bytes = makePackage(acme);
    await io.bytes.writeBytes('/downloads/cards.vnplugin', bytes);
    const store = makeStore(io);
    const plan = await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'file', path: '/downloads/cards.vnplugin' }, ROOT);
    await commitInstall(store, io, ROOT, plan, {});
    expect((io.fs as MemoryIo).blobs.get(`${ROOT}/vendor/plugins/acme.cards-1.2.0.vnplugin`)).toEqual(bytes);
    expect(store.getState().doc.plugins['acme.cards']).toMatchObject({ source: 'path:vendor/plugins/acme.cards-1.2.0.vnplugin' });
    expect((await lockOf(io)).plugins['acme.cards']).toMatchObject({ resolved: 'path:vendor/plugins/acme.cards-1.2.0.vnplugin', trust: 'local', integrity: await sriSha256(bytes) });
    const row = (await listInstalled(io, ROOT, store.getState().doc))[0]!;
    expect(row).toMatchObject({ name: 'Cards', vendored: true });
    expect((await failure(planInstall(io, store.getState().doc, await lockOf(io), { kind: 'file', path: '/nao/existe.vnplugin' }, ROOT))).kind).toBe('not-found');
    expect((await failure(planInstall(io, store.getState().doc, await lockOf(io), { kind: 'file', path: ROOT + '/plugins.json' }, ROOT))).kind).toBe('not-found');
  });
});

describe('aceite: instalar o fishing por Release e por pacote guardado', () => {
  it('Release → "Guardar no projeto" → máquina nova instala só do pacote guardado, sem rede', async () => {
    const { net, fishing } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    const plan = await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT);
    await commitInstall(store, io, ROOT, plan, {});

    const r = await storeInProject(store, io, ROOT, 'vnstudio.fishing');
    expect(r).toEqual({ path: 'vendor/plugins/vnstudio.fishing-1.0.0.vnplugin', bytes: fishing.length, suggestLfs: false });
    expect((io.fs as MemoryIo).blobs.get(`${ROOT}/vendor/plugins/vnstudio.fishing-1.0.0.vnplugin`)).toEqual(fishing);
    expect((await lockOf(io)).plugins['vnstudio.fishing']).toMatchObject({ resolved: 'path:vendor/plugins/vnstudio.fishing-1.0.0.vnplugin', trust: 'local', integrity: await sriSha256(fishing) });
    expect((await failure(storeInProject(store, io, ROOT, 'vnstudio.fishing'))).kind).toBe('invalid');

    // projeto novo (clone): sem cache e sem rede, o plugin sai do pacote do repositório
    const fresh = new MemoryIo();
    fresh.blobs.set(`${ROOT}/vendor/plugins/vnstudio.fishing-1.0.0.vnplugin`, fishing);
    const offline = makeIo(Object.assign(net, { online: false }), fresh, '/outro/cache');
    const bytes = fresh.blobs.get(`${ROOT}/vendor/plugins/vnstudio.fishing-1.0.0.vnplugin`)!;
    await offline.bytes.writeBytes('/p.vnplugin', bytes);
    const store2 = makeStore(offline);
    const plan2 = await planInstall(offline, store2.getState().doc, await lockOf(offline), { kind: 'file', path: '/p.vnplugin' }, ROOT);
    await commitInstall(store2, offline, ROOT, plan2, {});
    expect(store2.getState().doc.plugins['vnstudio.fishing']).toMatchObject({ source: 'path:vendor/plugins/vnstudio.fishing-1.0.0.vnplugin' });
    expect(await loadInstalledManifest(offline, ROOT, 'vnstudio.fishing', (await lockOf(offline)).plugins['vnstudio.fishing']!)).toMatchObject({ name: 'Fishing Minigame' });
  });

  it('sem o pacote no cache, guardar baixa o do lock; sem internet, explica', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    await commitInstall(store, io, ROOT, await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT), {});
    await io.fs.removeFile('/cache/plugins/vnstudio.fishing/1.0.0/vnstudio.fishing-1.0.0.vnplugin');
    net.online = false;
    expect((await failure(storeInProject(store, io, ROOT, 'vnstudio.fishing'))).kind).toBe('network');
    net.online = true;
    expect((await storeInProject(store, io, ROOT, 'vnstudio.fishing')).path).toBe('vendor/plugins/vnstudio.fishing-1.0.0.vnplugin');
  });
});

describe('máquina nova: baixar os pacotes do lock (#388)', () => {
  const CACHED = '/cache/plugins/vnstudio.fishing/1.0.0/vnstudio.fishing-1.0.0.vnplugin';

  /** Projeto com o fishing configurado, numa máquina sem o pacote no cache. */
  async function cloned() {
    const { net, fishing } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    await commitInstall(store, io, ROOT, await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT), {});
    store.applyEdit([{ op: 'add', path: '/plugins/vnstudio.fishing/config', value: { show_tutorial: false } }], { label: 'x' });
    await store.flush();
    await io.fs.removeFile(CACHED);
    const lockText = await io.fs.readText(`${ROOT}/plugin-lock.json`);
    const pluginsText = await io.fs.readText(`${ROOT}/plugins.json`);
    const untouched = async () => (await io.fs.readText(`${ROOT}/plugin-lock.json`)) === lockText && (await io.fs.readText(`${ROOT}/plugins.json`)) === pluginsText;
    const setLock = async (change: Record<string, unknown>) => {
      const l = JSON.parse(lockText);
      Object.assign(l.plugins['vnstudio.fishing'], change);
      await io.fs.writeText(`${ROOT}/plugin-lock.json`, JSON.stringify(l));
    };
    return { net, io, store, fishing, untouched, setLock };
  }

  it('baixa o pacote exato, sem mexer em plugins.json nem no lock, e avisa quem lê os manifestos', async () => {
    const { io, store, untouched } = await cloned();
    expect((await listInstalled(io, ROOT, store.getState().doc))[0]).toMatchObject({ missingPackage: true });
    const before = usePluginRevision.getState().revision;
    expect(await restoreMissing(io, ROOT, store.getState().doc)).toEqual({ restored: ['vnstudio.fishing'], failed: [] });
    expect(usePluginRevision.getState().revision).toBe(before + 1);
    expect((await listInstalled(io, ROOT, store.getState().doc))[0]).toMatchObject({ missingPackage: false, name: 'Fishing Minigame' });
    expect(store.getState().doc.plugins['vnstudio.fishing']).toMatchObject({ config: { show_tutorial: false } });
    expect(await untouched()).toBe(true);
    // com tudo no cache, nada é pedido à rede
    expect(await restoreMissing(io, ROOT, store.getState().doc)).toEqual({ restored: [], failed: [] });
  });

  it('arquivo diferente do lock é recusado, e sem internet nada muda', async () => {
    const { net, io, store } = await cloned();
    net.files.set(FISHING_URL, makePackage({ ...fishingManifest, name: 'Outro' }));
    const bad = await restoreMissing(io, ROOT, store.getState().doc);
    expect((bad.failed[0]!.error as PluginInstallError).kind).toBe('integrity');
    expect(await io.fs.exists(CACHED)).toBe(false);
    net.online = false;
    const off = await restoreMissing(io, ROOT, store.getState().doc);
    expect((off.failed[0]!.error as PluginInstallError).kind).toBe('network');
  });

  it('um lock que se diz oficial sem o catálogo confirmar não baixa nada', async () => {
    const { net, io, store, setLock } = await cloned();
    const evil = makePackage({ ...fishingManifest, name: 'Falso' });
    const url = 'https://github.com/alguem/repo/releases/download/v1/x.vnplugin';
    net.files.set(url, evil);
    await setLock({ resolved: url, integrity: await sriSha256(evil) });
    net.requests.length = 0;
    const r = await restoreMissing(io, ROOT, store.getState().doc);
    expect((r.failed[0]!.error as PluginInstallError).kind).toBe('integrity');
    expect(net.requests).toEqual([CATALOG_URL]);
    // o mesmo pacote como `local` baixa, mas só executa depois da confirmação
    await setLock({ resolved: url, integrity: await sriSha256(evil), trust: 'local' });
    expect((await restoreMissing(io, ROOT, store.getState().doc)).restored).toEqual(['vnstudio.fishing']);
    expect((await listInstalled(io, ROOT, store.getState().doc))[0]).toMatchObject({ trusted: false });
  });

  it('versão do lock com caminho dentro não escreve fora do cache', async () => {
    const { io, store, setLock } = await cloned();
    await setLock({ version: '../../../x', trust: 'local' });
    const r = await restoreMissing(io, ROOT, store.getState().doc);
    expect((r.failed[0]!.error as PluginInstallError).kind).toBe('invalid');
  });
});

describe('diálogo único de permissões', () => {
  const shop = {
    manifest_version: 1,
    id: 'vnstudio.shop',
    namespace: 'shop',
    name: 'Loja',
    version: '1.0.0',
    capabilities: { runtime: ['variables.write', 'variables.read'] },
    variable_permissions: { write: ['global.player_money'], read: ['global.mood', 'global.sumiu', '$config.alvo'] },
  };

  it('pede em frases e ajusta o access das variáveis no mesmo passo', async () => {
    const { net } = await netWithFishing([shop]);
    const io = makeIo(net);
    const store = makeStore(io);
    const plan = await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.shop' }, ROOT);
    const req = plan.items[0]!.request;
    expect(req.variables.map((v) => [v.variable, v.mode, v.found, v.accessChange])).toEqual([
      ['global.mood', 'read', true, 'mood passará a ser legível por plugins'],
      ['global.sumiu', 'read', false, undefined],
      ['global.player_money', 'write', true, 'Dinheiro passará a aceitar alterações de plugins'],
    ]);
    expect(req.deferred).toEqual(['$config.alvo']);
    // o usuário desmarca a leitura de mood
    const decision = { ...plan.items[0]!.initial, variables: ['write:global.player_money'] };
    await commitInstall(store, io, ROOT, plan, { 'vnstudio.shop': decision });
    const doc = store.getState().doc;
    expect(doc.plugins['vnstudio.shop']).toMatchObject({ grants: { variables: { read: [], write: ['global.player_money'] } } });
    expect((doc.variables.global as { key: string; access?: unknown }[])[0]!.access).toEqual({ plugins_read: 'none', plugins_write: 'granted' });
    expect((doc.variables.global as { key: string; access?: unknown }[])[1]!.access).toBeUndefined();
    expect(store.getState().undoStack).toHaveLength(1);
    store.undo();
    expect((store.getState().doc.variables.global as { access?: unknown }[])[0]!.access).toEqual({ plugins_read: 'none', plugins_write: 'none' });
  });

  it('accessOperations só sobe o acesso e acumula dois pedidos na mesma variável', () => {
    const io = makeIo({} as never);
    const doc = makeStore(io).getState().doc;
    const m = (extra: object) => ({ ...shop, ...extra }) as never;
    const req = buildPermissionRequest(m({ variable_permissions: { read: ['global.player_money'] } }), doc);
    const ops = accessOperations(doc, req, approveAll(req));
    expect(ops).toEqual([{ op: 'replace', path: '/variables/global/0/access', value: { plugins_read: 'granted', plugins_write: 'none' } }]);
  });

  it('atualização que pede permissão nova: o que já valia fica marcado e o novo vem desmarcado', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    await commitInstall(store, io, ROOT, await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT), {});
    const v2 = { ...fishingManifest, version: '1.1.0', capabilities: { runtime: [...fishingManifest.capabilities.runtime, 'input.capture'], editor: ['preview'] } };
    const { net: net2 } = await netWithFishing();
    const bytes = makePackage(v2);
    const url = 'https://example.test/fishing-1.1.0.vnplugin';
    net2.files.set(url, bytes);
    net2.json(CATALOG_URL, { catalog_version: 1, plugins: [{ id: 'vnstudio.fishing', namespace: 'fishing', versions: [{ version: '1.1.0', url, integrity: await sriSha256(bytes), state: 'published', trust: 'official' }] }] });
    const io2 = makeIo(net2, io.fs as MemoryIo);
    const plan = await planInstall(io2, store.getState().doc, await lockOf(io2), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT);
    const item = plan.items[0]!;
    expect(item.update).toBe(true);
    expect(item.newlyAsked).toEqual(['runtime:input.capture']);
    expect(item.initial.capabilities).not.toContain('runtime:input.capture');
    await commitInstall(store, io2, ROOT, plan, {});
    expect(store.getState().doc.plugins['vnstudio.fishing']).toMatchObject({ version: '^1.1.0' });
    expect((store.getState().doc.plugins['vnstudio.fishing'] as { grants: { capabilities: string[] } }).grants.capabilities).not.toContain('runtime:input.capture');
  });
});

describe('dependências', () => {
  it('instala a dependência do catálogo no mesmo diálogo, e recusa quando não há versão que sirva', async () => {
    const cards = { manifest_version: 1, id: 'vnstudio.cards', namespace: 'cards', name: 'Cartas', version: '1.0.0', dependencies: { 'vnstudio.fishing': '^1.0.0' } };
    const { net } = await netWithFishing([cards]);
    const io = makeIo(net);
    const store = makeStore(io);
    const plan = await planInstall(io, store.getState().doc, await lockOf(io), { kind: 'catalog', id: 'vnstudio.cards' }, ROOT);
    expect(plan.items.map((i) => [i.prepared.id, i.requiredBy])).toEqual([['vnstudio.cards', undefined], ['vnstudio.fishing', 'vnstudio.cards']]);
    await commitInstall(store, io, ROOT, plan, {});
    const lock = await lockOf(io);
    expect(lock.plugins['vnstudio.cards']!.dependencies).toEqual({ 'vnstudio.fishing': '1.0.0' });
    expect(lock.plugins['vnstudio.fishing']!.requested_by).toEqual(['project', 'vnstudio.cards']);
    expect((await failure(removePlugin(store, io, ROOT, 'vnstudio.fishing'))).message).toContain('vnstudio.cards');
    await removePlugin(store, io, ROOT, 'vnstudio.cards');
    await removePlugin(store, io, ROOT, 'vnstudio.fishing');
    expect(store.getState().doc.plugins).toEqual({});
    expect((await lockOf(io)).plugins).toEqual({});

    const bad = { ...cards, id: 'vnstudio.bad', namespace: 'bad', dependencies: { 'vnstudio.fishing': '^9.0.0' } };
    const { net: net2 } = await netWithFishing([bad]);
    const io2 = makeIo(net2);
    expect((await failure(planInstall(io2, makeStore(io2).getState().doc, await lockOf(io2), { kind: 'catalog', id: 'vnstudio.bad' }, ROOT))).kind).toBe('conflict');
  });
});

describe('Novo minijogo deste projeto', () => {
  it('cria plugins/<nome>/ e registra o embutido (local, sem integrity, já confirmado nesta máquina)', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    const r = await createEmbeddedMinigame(store, io, ROOT, { name: 'quiz' });
    expect(r).toMatchObject({ id: 'seaside_story.quiz', namespace: 'quiz', folder: 'plugins/quiz' });
    expect(r.files).toContain('vn_plugins/quiz/plugin.json');
    const manifest = JSON.parse(await io.fs.readText(`${ROOT}/plugins/quiz/vn_plugins/quiz/plugin.json`));
    expect(manifest).toMatchObject({ id: 'seaside_story.quiz', namespace: 'quiz', version: '0.1.0' });
    expect(await io.fs.exists(`${ROOT}/plugins/quiz/project.godot`)).toBe(true);
    expect(store.getState().doc.plugins['seaside_story.quiz']).toMatchObject({ source: 'path:plugins/quiz', grants: { capabilities: [] } });
    const lock = (await lockOf(io)).plugins['seaside_story.quiz']!;
    expect(lock).toMatchObject({ embedded: true, trust: 'local', resolved: 'path:plugins/quiz' });
    expect(lock.integrity).toBeUndefined();
    const row = (await listInstalled(io, ROOT, store.getState().doc))[0]!;
    expect(row).toMatchObject({ embedded: true, trusted: true, name: 'quiz' });
    // uma máquina nova (sem o arquivo de confiança) precisa confirmar
    await io.fs.removeFile(`${ROOT}/.vnstudio/plugin-trust.json`);
    expect((await listInstalled(io, ROOT, store.getState().doc))[0]).toMatchObject({ trusted: false });
    expect((await failure(createEmbeddedMinigame(store, io, ROOT, { name: 'quiz' }))).kind).toBe('invalid');
    expect((await failure(createEmbeddedMinigame(store, io, ROOT, { name: 'Quiz Bom' }))).kind).toBe('invalid');
    expect((await failure(createEmbeddedMinigame(store, io, ROOT, { name: 'outro', namespace: 'quiz' }))).message).toContain('já é usado');
    expect((await failure(createEmbeddedMinigame(store, io, ROOT, { name: 'x2', namespace: 'sys' }))).kind).toBe('invalid');
  });
});

describe('remover plugin', () => {
  it('lista onde as variáveis do plugin são usadas antes de remover', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io, {
      scenes: { s1: { id: 's1', title: 'Pescaria', nodes: [{ id: 'n', type: 'line', text: 'Peixes: {plugin.fishing.total_caught}' }] } } as never,
    });
    expect(pluginUsages(store.getState().doc, 'fishing')).toEqual([{ where: 'Pescaria', variable: 'plugin.fishing.total_caught' }]);
    expect(pluginUsages(store.getState().doc, 'quiz')).toEqual([]);
  });
});
