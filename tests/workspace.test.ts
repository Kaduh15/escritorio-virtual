import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readOpenBotAgents } from '../src/server/openbotReader';
import {
  clearWorkspaceCache,
  defaultAgentsRoot,
  measureWorkspaceFootprint,
  sanitizeWorkspaceName,
} from '../src/server/workspace';

let temp: string;
let root: string;

beforeEach(() => {
  clearWorkspaceCache();
  temp = mkdtempSync(join(tmpdir(), 'escritorio-workspace-'));
  root = join(temp, 'Agents');
  mkdirSync(root, { recursive: true });
});

afterEach(() => {
  clearWorkspaceCache();
  delete process.env.OPENBOT_AGENTS_DIR;
  rmSync(temp, { recursive: true, force: true });
});

describe('defaultAgentsRoot', () => {
  it('usa ~/OpenBot/Agents por padrão e respeita OPENBOT_AGENTS_DIR absoluto', () => {
    expect(defaultAgentsRoot({}, '/home/x')).toBe('/home/x/OpenBot/Agents');
    expect(defaultAgentsRoot({ OPENBOT_AGENTS_DIR: '/openbot/Agents' }, '/home/x')).toBe('/openbot/Agents');
    expect(defaultAgentsRoot({ OPENBOT_AGENTS_DIR: 'relativo/Agents' }, '/home/x')).toBe('/home/x/OpenBot/Agents');
  });
});

describe('measureWorkspaceFootprint', () => {
  it('mede pasta dentro de uma raiz customizada (agent-* e openbot-workflow-builder)', () => {
    const agentDir = join(root, 'agent-a2670000');
    mkdirSync(agentDir);
    writeFileSync(join(agentDir, 'a.txt'), Buffer.alloc(100));
    writeFileSync(join(agentDir, 'b.txt'), Buffer.alloc(23));

    const workflowDir = join(root, 'openbot-workflow-builder');
    mkdirSync(workflowDir);
    writeFileSync(join(workflowDir, 'c.txt'), Buffer.alloc(7));

    expect(measureWorkspaceFootprint(agentDir, { agentsRoot: root, now: 1 })).toBe(123);
    expect(measureWorkspaceFootprint(workflowDir, { agentsRoot: root, now: 1 })).toBe(7);
  });

  it('usa OPENBOT_AGENTS_DIR quando a raiz não é passada explicitamente', () => {
    const workspace = join(root, 'agent-env');
    mkdirSync(workspace);
    writeFileSync(join(workspace, 'f.bin'), Buffer.alloc(42));
    process.env.OPENBOT_AGENTS_DIR = root;
    expect(measureWorkspaceFootprint(workspace, { now: 1 })).toBe(42);
  });

  it('recusa caminho relativo, fora da raiz, com traversal ou basename inválido', () => {
    const outside = join(temp, 'fora');
    mkdirSync(outside);
    writeFileSync(join(outside, 'f.txt'), 'abc');

    const invalid = join(root, 'nome inválido!');
    mkdirSync(invalid);

    expect(measureWorkspaceFootprint('Agents/agent-a', { agentsRoot: root })).toBeNull();
    expect(measureWorkspaceFootprint(outside, { agentsRoot: root })).toBeNull();
    expect(measureWorkspaceFootprint(join(root, '..', 'fora'), { agentsRoot: root })).toBeNull();
    expect(measureWorkspaceFootprint(invalid, { agentsRoot: root })).toBeNull();
    expect(measureWorkspaceFootprint(root, { agentsRoot: root })).toBeNull();
    expect(measureWorkspaceFootprint(null, { agentsRoot: root })).toBeNull();
  });

  it('recusa workspace que é symlink ou que contém symlink para fora', () => {
    const outside = join(temp, 'fora');
    mkdirSync(outside);
    writeFileSync(join(outside, 'f.txt'), Buffer.alloc(50));

    const linked = join(root, 'agent-link');
    symlinkSync(outside, linked);

    const inside = join(root, 'agent-inside');
    mkdirSync(inside);
    writeFileSync(join(inside, 'ok.txt'), Buffer.alloc(5));
    symlinkSync(join(outside, 'f.txt'), join(inside, 'escape.txt'));

    expect(measureWorkspaceFootprint(linked, { agentsRoot: root, now: 1 })).toBeNull();
    // Conteúdo apontado por symlink dentro do workspace não é seguido.
    expect(measureWorkspaceFootprint(inside, { agentsRoot: root, now: 1 })).toBe(5);
  });
});

describe('sanitizeWorkspaceName', () => {
  it('devolve apenas o basename sanitizado, sem caminho absoluto', () => {
    expect(sanitizeWorkspaceName('/var/lib/openbot/OpenBot/Agents/agent-a267abc')).toBe('agent-a267abc');
    expect(sanitizeWorkspaceName('/var/lib/openbot/OpenBot/Agents/openbot-workflow-builder')).toBe(
      'openbot-workflow-builder',
    );
    expect(sanitizeWorkspaceName('relativo/agent-x')).toBeNull();
    expect(sanitizeWorkspaceName('/tmp/..')).toBeNull();
  });
});

describe('openbotReader com OPENBOT_AGENTS_DIR', () => {
  it('mede o workspace real via env e expõe workspaceName sem caminho absoluto', () => {
    clearWorkspaceCache();
    const workspace = join(root, 'agent-a267abc');
    mkdirSync(workspace);
    writeFileSync(join(workspace, 'dados.bin'), Buffer.alloc(77));
    process.env.OPENBOT_AGENTS_DIR = root;

    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE projection_agents (
        agent_id TEXT PRIMARY KEY,
        thread_id TEXT,
        agent_json TEXT NOT NULL,
        sort_order INTEGER NOT NULL
      );
    `);
    db.prepare(`INSERT INTO projection_agents (agent_id, thread_id, agent_json, sort_order) VALUES (?, ?, ?, 0)`).run(
      'a1',
      't1',
      JSON.stringify({ name: 'Ana', workspacePath: workspace }),
    );

    const [agent] = readOpenBotAgents(db, { now: Date.parse('2026-12-15T12:00:00.000Z') });
    expect(agent.workspaceBytes).toBe(77);
    expect(agent.workspaceName).toBe('agent-a267abc');
    expect(JSON.stringify(agent)).not.toContain(root);
  });
});

describe('docker-compose e .env.example', () => {
  const compose = readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8');
  const envExample = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');

  it('monta o diretório de agentes somente leitura e define OPENBOT_AGENTS_DIR no serviço', () => {
    expect(compose).toContain(
      '${OPENBOT_AGENTS_HOST_DIR:-/var/lib/openbot/OpenBot/Agents}:/openbot/Agents:ro',
    );
    expect(compose).toContain('OPENBOT_AGENTS_DIR: /openbot/Agents');
    // Preserva configurações existentes.
    expect(compose).toContain('read_only: true');
    expect(compose).toContain('${OPENBOT_DATA_DIR:-/var/lib/openbot/.config/OpenBot}:/openbot');
    expect(compose).toContain('escritorio-config:/config');
    expect(compose).toContain('no-new-privileges:true');
  });

  it('documenta OPENBOT_AGENTS_HOST_DIR e OPENBOT_AGENTS_DIR no .env.example', () => {
    expect(envExample).toContain('OPENBOT_AGENTS_HOST_DIR=/var/lib/openbot/OpenBot/Agents');
    expect(envExample).toContain('OPENBOT_AGENTS_DIR');
  });
});
