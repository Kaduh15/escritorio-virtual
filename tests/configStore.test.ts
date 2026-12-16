import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfficeConfigStore, resolveConfigDir } from '../src/server/configStore';
import { createDefaultOfficeConfig, type OfficeConfig } from '../src/shared/officeConfig';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'office-config-test-'));
  tempDirs.push(dir);
  return dir;
}

function validConfig(overrides: Partial<OfficeConfig> = {}): OfficeConfig {
  const base = createDefaultOfficeConfig();
  return {
    ...base,
    identity: { name: 'Meu Escritório', subtitle: 'time ao vivo' },
    appearance: { theme: 'dusk' },
    decor: { ...base.decor, plants: 'simple', sofaColor: 'navy' },
    rooms: { ...base.rooms, work: 'MESAS 2' },
    agents: { 'agent-1': { alias: 'Ana', hue: 200 } },
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('resolveConfigDir', () => {
  it('usa OFFICE_CONFIG_DIR com trim quando definido', () => {
    expect(resolveConfigDir({ OFFICE_CONFIG_DIR: '  /tmp/escritorio-config  ' })).toBe(
      '/tmp/escritorio-config',
    );
  });

  it('volta para <cwd>/data quando ausente ou vazio', () => {
    const fallback = resolve(process.cwd(), 'data');
    expect(resolveConfigDir({})).toBe(fallback);
    expect(resolveConfigDir({ OFFICE_CONFIG_DIR: '' })).toBe(fallback);
    expect(resolveConfigDir({ OFFICE_CONFIG_DIR: '   ' })).toBe(fallback);
  });
});

describe('OfficeConfigStore', () => {
  it('expõe o caminho do arquivo dentro do diretório', () => {
    const dir = makeTempDir();
    const store = new OfficeConfigStore(dir);
    expect(store.filePath).toBe(join(dir, 'office-config.json'));
  });

  it('load sem arquivo devolve os padrões', () => {
    const dir = makeTempDir();
    const store = new OfficeConfigStore(dir);
    expect(store.load()).toEqual(createDefaultOfficeConfig());
  });

  it('save válido grava JSON indentado e load devolve igual', () => {
    const dir = makeTempDir();
    const store = new OfficeConfigStore(dir);
    const config = validConfig();

    const result = store.save(config);
    expect(result).toEqual({ ok: true, config });
    expect(existsSync(store.filePath)).toBe(true);
    expect(store.load()).toEqual(config);

    const raw = readFileSync(store.filePath, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    expect(raw).toContain('\n  "version": 1');
    expect(JSON.parse(raw)).toEqual(config);

    if (process.platform !== 'win32') {
      expect(statSync(store.filePath).mode & 0o777).toBe(0o600);
    }

    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('save cria diretórios intermediários recursivamente', () => {
    const base = makeTempDir();
    const dir = join(base, 'nested', 'config');
    const store = new OfficeConfigStore(dir);
    const result = store.save({ appearance: { theme: 'night' } });
    expect(result.ok).toBe(true);
    expect(store.load().appearance.theme).toBe('night');
  });

  it('save inválido retorna ok:false sem tocar no disco', () => {
    const dir = makeTempDir();
    const store = new OfficeConfigStore(dir);

    const invalid = store.save({ appearance: { theme: 'neon' } });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.issues.length).toBeGreaterThan(0);
    expect(existsSync(store.filePath)).toBe(false);

    const good = store.save(validConfig());
    expect(good.ok).toBe(true);
    const before = readFileSync(store.filePath, 'utf8');

    const invalidAgain = store.save({ rooms: { work: '' } });
    expect(invalidAgain.ok).toBe(false);
    expect(readFileSync(store.filePath, 'utf8')).toBe(before);
  });

  it('arquivo corrompido devolve padrões e avisa uma única vez', () => {
    const dir = makeTempDir();
    const store = new OfficeConfigStore(dir);
    writeFileSync(store.filePath, '{ isto não é json', 'utf8');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(store.load()).toEqual(createDefaultOfficeConfig());
    expect(store.load()).toEqual(createDefaultOfficeConfig());

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('arquivo com JSON válido mas configuração inválida devolve padrões', () => {
    const dir = makeTempDir();
    const store = new OfficeConfigStore(dir);
    writeFileSync(
      store.filePath,
      JSON.stringify({ version: 2, appearance: { theme: 'neon' } }),
      'utf8',
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(store.load()).toEqual(createDefaultOfficeConfig());
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('load normaliza configuração parcial válida', () => {
    const dir = makeTempDir();
    const store = new OfficeConfigStore(dir);
    writeFileSync(store.filePath, JSON.stringify({ appearance: { theme: 'night' } }), 'utf8');

    const loaded = store.load();
    expect(loaded.appearance.theme).toBe('night');
    expect(loaded.identity.name).toBe('Escritório Virtual');
    expect(loaded.decor.plants).toBe('lush');
  });

  it('propaga erro de I/O no save sem deixar .tmp', () => {
    const base = makeTempDir();
    const blocker = join(base, 'arquivo');
    writeFileSync(blocker, 'não é diretório', 'utf8');
    const store = new OfficeConfigStore(blocker);

    expect(() => store.save(validConfig())).toThrow();
    expect(readdirSync(base).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});
