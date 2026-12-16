import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configFilename,
  extractConfigFromResponse,
  parseConfigFileText,
  resolveAgentDisplay,
  serializeConfig,
  useOfficeStore,
  withAgentOverride,
  withoutAgentOverride,
} from '../src/client/store';
import {
  createDefaultOfficeConfig,
  validateOfficeConfig,
  type OfficeConfig,
} from '../src/shared/officeConfig';

function sampleConfig(): OfficeConfig {
  const base = createDefaultOfficeConfig();
  return {
    ...base,
    identity: { name: 'Estúdio Aurora', subtitle: 'time de produto' },
    appearance: { theme: 'dusk' },
    decor: { ...base.decor, plants: 'simple', sofaColor: 'navy', fridge: false },
    rooms: { ...base.rooms, work: 'MESAS 2' },
    agents: { 'agent-1': { alias: 'Ana', hue: 200 } },
  };
}

function resetStore() {
  useOfficeStore.setState({
    config: createDefaultOfficeConfig(),
    configLoaded: false,
    configDirty: false,
    saveStatus: 'idle',
    configError: null,
  });
}

function mockFetchResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

beforeEach(() => {
  resetStore();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('respostas e arquivos de configuração', () => {
  it('extrai config de resposta embrulhada ({config}) ou direta', () => {
    const config = sampleConfig();
    expect(extractConfigFromResponse({ config })).toEqual(config);
    expect(extractConfigFromResponse(config)).toEqual(config);
  });

  it('retorna null para respostas inválidas', () => {
    expect(extractConfigFromResponse(null)).toBeNull();
    expect(extractConfigFromResponse({ config: { identity: { name: '' } } })).toBeNull();
    expect(extractConfigFromResponse({ config: { appearance: { theme: 'neon' } } })).toBeNull();
  });

  it('serializa em JSON legível que valida ao ser relido', () => {
    const config = sampleConfig();
    const text = serializeConfig(config);
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('\n  "identity"');
    const result = validateOfficeConfig(JSON.parse(text));
    expect(result).toEqual({ ok: true, config });
  });

  it('gera nome de arquivo seguro a partir da identidade', () => {
    const config = sampleConfig();
    expect(configFilename(config)).toBe('estudio-aurora-config.json');
    expect(configFilename(createDefaultOfficeConfig())).toBe('escritorio-virtual-config.json');
    expect(
      configFilename({ ...config, identity: { name: '!!!', subtitle: '' } }),
    ).toBe('escritorio-virtual-config.json');
  });

  it('importa JSON válido normalizando textos', () => {
    const text = JSON.stringify({
      identity: { name: '  Meu   Escritório  ', subtitle: '  ao vivo ' },
      appearance: { theme: 'pastel' },
      agents: { 'agent-1': { alias: '  Ana  ', hue: 359 } },
    });
    const result = parseConfigFileText(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.identity).toEqual({ name: 'Meu Escritório', subtitle: 'ao vivo' });
    expect(result.config.appearance.theme).toBe('pastel');
    expect(result.config.decor).toEqual(createDefaultOfficeConfig().decor);
    expect(result.config.agents).toEqual({ 'agent-1': { alias: 'Ana', hue: 359 } });
  });

  it('rejeita JSON inválido com mensagem clara', () => {
    const result = parseConfigFileText('{oops');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('não contém um JSON válido');
    expect(result.issues.length).toBeGreaterThan(0);
  });

  it('rejeita configuração inválida acumulando issues do contrato', () => {
    const result = parseConfigFileText(
      JSON.stringify({
        identity: { name: '' },
        appearance: { theme: 'neon' },
        agents: { a: { hue: 400 } },
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('não contém uma configuração válida');
    expect(result.issues.some((issue) => issue.startsWith('identity.name'))).toBe(true);
    expect(result.issues.some((issue) => issue.startsWith('appearance.theme'))).toBe(true);
    expect(result.issues.some((issue) => issue.includes('hue'))).toBe(true);
  });
});

describe('helpers de override de agentes', () => {
  const agent = { id: 'agent-1', name: 'Ana', hue: 120 };

  it('aplica alias e hue e calcula exibição via getAgentOverride', () => {
    let config = createDefaultOfficeConfig();
    config = withAgentOverride(config, 'agent-1', { alias: 'Aninha', hue: 210.4 });
    expect(config.agents['agent-1']).toEqual({ alias: 'Aninha', hue: 210 });
    expect(resolveAgentDisplay(config, agent)).toEqual({
      name: 'Aninha',
      hue: 210,
      customized: true,
    });
  });

  it('limita hue a 0..359 e remove entrada quando alias fica vazio', () => {
    let config = withAgentOverride(createDefaultOfficeConfig(), 'agent-1', { hue: -20 });
    expect(config.agents['agent-1']).toEqual({ hue: 0 });
    config = withAgentOverride(config, 'agent-1', { hue: 999 });
    expect(config.agents['agent-1']).toEqual({ hue: 359 });
    config = withAgentOverride(config, 'agent-1', { alias: '   ' });
    expect(config.agents['agent-1']).toEqual({ hue: 359 });
    config = withAgentOverride(config, 'agent-1', { hue: null });
    expect(config.agents).toEqual({});
    expect(resolveAgentDisplay(config, agent)).toEqual({
      name: 'Ana',
      hue: 120,
      customized: false,
    });
  });

  it('sem override retorna os dados originais e clear remove a chave', () => {
    const config = withAgentOverride(createDefaultOfficeConfig(), 'agent-1', { alias: 'X' });
    expect(resolveAgentDisplay(createDefaultOfficeConfig(), agent).name).toBe('Ana');
    const cleared = withoutAgentOverride(config, ' agent-1 ');
    expect(cleared.agents).toEqual({});
    expect(withoutAgentOverride(config, 'inexistente')).toBe(config);
  });
});

describe('ações de configuração no store', () => {
  it('loadConfig carrega do GET /api/config e aplica no estado', async () => {
    const config = sampleConfig();
    const fetchMock = vi.fn().mockResolvedValue(mockFetchResponse(200, { config }));
    vi.stubGlobal('fetch', fetchMock);

    await useOfficeStore.getState().loadConfig();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/config',
      expect.objectContaining({ headers: { Accept: 'application/json' }, cache: 'no-store' }),
    );
    expect(useOfficeStore.getState().config).toEqual(config);
    expect(useOfficeStore.getState().configLoaded).toBe(true);
    expect(useOfficeStore.getState().configDirty).toBe(false);
  });

  it('loadConfig usa os padrões quando o GET falha', async () => {
    useOfficeStore.setState({ config: sampleConfig(), configDirty: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    await useOfficeStore.getState().loadConfig();

    expect(useOfficeStore.getState().config).toEqual(createDefaultOfficeConfig());
    expect(useOfficeStore.getState().configLoaded).toBe(true);
  });

  it('loadConfig não sobrescreve edições locais feitas antes da resposta', async () => {
    let resolveFetch: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(pending));

    const loading = useOfficeStore.getState().loadConfig();
    useOfficeStore.getState().updateIdentity({ name: 'Rascunho local' });
    resolveFetch(mockFetchResponse(200, { config: sampleConfig() }));
    await loading;

    expect(useOfficeStore.getState().config.identity.name).toBe('Rascunho local');
    expect(useOfficeStore.getState().configDirty).toBe(true);
  });

  it('saveConfig envia PUT com JSON e aplica a config normalizada', async () => {
    const config = sampleConfig();
    useOfficeStore.setState({ config, configDirty: true });
    const normalized = { ...config, identity: { ...config.identity, name: 'Estúdio Aurora 2' } };
    const fetchMock = vi.fn().mockResolvedValue(mockFetchResponse(200, { config: normalized }));
    vi.stubGlobal('fetch', fetchMock);

    await useOfficeStore.getState().saveConfig();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/config');
    expect(init.method).toBe('PUT');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual(config);
    expect(useOfficeStore.getState().config).toEqual(normalized);
    expect(useOfficeStore.getState().saveStatus).toBe('saved');
    expect(useOfficeStore.getState().configDirty).toBe(false);
    expect(useOfficeStore.getState().configError).toBeNull();
  });

  it('saveConfig mostra issues em erro 400 e mantém o rascunho', async () => {
    const config = sampleConfig();
    useOfficeStore.setState({ config, configDirty: true });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        mockFetchResponse(400, {
          error: 'Configuração inválida.',
          issues: ['identity.name: máximo de 40 caracteres.'],
        }),
      ),
    );

    await useOfficeStore.getState().saveConfig();

    const state = useOfficeStore.getState();
    expect(state.saveStatus).toBe('error');
    expect(state.configError).toContain('Configuração inválida.');
    expect(state.configError).toContain('identity.name');
    expect(state.config).toEqual(config);
    expect(state.configDirty).toBe(true);
  });

  it('saveConfig trata falha de rede e valida localmente antes do PUT', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('rede fora'));
    vi.stubGlobal('fetch', fetchMock);

    useOfficeStore.setState({
      config: { ...sampleConfig(), identity: { name: '', subtitle: '' } },
      configDirty: true,
    });
    await useOfficeStore.getState().saveConfig();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(useOfficeStore.getState().saveStatus).toBe('error');
    expect(useOfficeStore.getState().configError).toContain('identity.name');

    resetStore();
    const config = sampleConfig();
    useOfficeStore.setState({ config, configDirty: true });
    await useOfficeStore.getState().saveConfig();
    expect(useOfficeStore.getState().saveStatus).toBe('error');
    expect(useOfficeStore.getState().configError).toBe('rede fora');
    expect(useOfficeStore.getState().configDirty).toBe(true);
  });

  it('restoreDefaultConfig aplica os padrões e salva via PUT', async () => {
    const defaults = createDefaultOfficeConfig();
    useOfficeStore.setState({ config: sampleConfig(), configDirty: false });
    const fetchMock = vi.fn().mockResolvedValue(mockFetchResponse(200, { config: defaults }));
    vi.stubGlobal('fetch', fetchMock);

    await useOfficeStore.getState().restoreDefaultConfig();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(defaults);
    expect(useOfficeStore.getState().config).toEqual(defaults);
    expect(useOfficeStore.getState().saveStatus).toBe('saved');
    expect(useOfficeStore.getState().configDirty).toBe(false);
  });

  it('importConfigText aplica rascunho válido e ignora inválido', () => {
    const store = useOfficeStore.getState();
    const bad = store.importConfigText(JSON.stringify({ appearance: { theme: 'neon' } }));
    expect(bad.ok).toBe(false);
    expect(useOfficeStore.getState().config).toEqual(createDefaultOfficeConfig());
    expect(useOfficeStore.getState().configDirty).toBe(false);

    const good = store.importConfigText(serializeConfig(sampleConfig()));
    expect(good.ok).toBe(true);
    expect(useOfficeStore.getState().config).toEqual(sampleConfig());
    expect(useOfficeStore.getState().configDirty).toBe(true);
    expect(useOfficeStore.getState().saveStatus).toBe('idle');
  });

  it('ações de edição marcam rascunho e limpam status salvo', () => {
    useOfficeStore.setState({ saveStatus: 'saved', configDirty: false });
    const store = useOfficeStore.getState();

    store.updateIdentity({ name: 'Novo nome' });
    expect(useOfficeStore.getState().config.identity.name).toBe('Novo nome');
    expect(useOfficeStore.getState().configDirty).toBe(true);
    expect(useOfficeStore.getState().saveStatus).toBe('idle');

    store.updateTheme('night');
    store.updateDecor({ plants: 'none', clock: false });
    store.updateRoom('cafe', 'CAFÉ');
    store.setAgentOverride('agent-1', { alias: 'Bia', hue: 42 });
    store.setAgentOverride('agent-1', { alias: 'Bia 2' });
    let config = useOfficeStore.getState().config;
    expect(config.appearance.theme).toBe('night');
    expect(config.decor).toMatchObject({ plants: 'none', clock: false });
    expect(config.rooms.cafe).toBe('CAFÉ');
    expect(config.agents['agent-1']).toEqual({ alias: 'Bia 2', hue: 42 });

    store.clearAgentOverride('agent-1');
    config = useOfficeStore.getState().config;
    expect(config.agents).toEqual({});
  });
});
