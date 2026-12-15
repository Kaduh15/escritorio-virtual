import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenBotSource } from '../src/server/openbotSource';
import type { SourceListener } from '../src/server/source';
import type { AgentSnapshot, OfficeEvent } from '../src/shared/types';

const SCHEMA = `
CREATE TABLE projection_agents (
  agent_id TEXT PRIMARY KEY,
  thread_id TEXT,
  model TEXT NOT NULL,
  updated_at TEXT,
  sort_order INTEGER NOT NULL,
  agent_json TEXT NOT NULL
);
CREATE TABLE projection_threads (
  thread_id TEXT PRIMARY KEY,
  agent_id TEXT,
  active_turn_id TEXT
);
CREATE TABLE projection_provider_sessions (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  state TEXT,
  updated_at TEXT,
  last_event_sequence INTEGER NOT NULL
);
CREATE TABLE agent_waits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT,
  woken_at TEXT
);
CREATE TABLE projection_thread_reads (
  thread_id TEXT,
  member_id TEXT,
  through_message_id TEXT
);
CREATE TABLE projection_thread_messages (
  thread_id TEXT,
  message_id TEXT,
  ordinal INTEGER
);
CREATE TABLE projection_agent_threads (
  thread_id TEXT PRIMARY KEY,
  agent_id TEXT,
  title TEXT,
  updated_at TEXT,
  archived_at TEXT
);
`;

let dir: string;
let dbPath: string;
let db: DatabaseSync;
let source: OpenBotSource;
let events: OfficeEvent[];
let updates: AgentSnapshot[];
let removed: string[];
let errors: string[];

const listener: SourceListener = {
  onAgent: (agent) => updates.push(agent),
  onRemove: (id) => removed.push(id),
  onEvent: (event) => events.push(event),
  onError: (message) => errors.push(message),
};

function addAgent(id = 'a1', name = 'Ana'): void {
  db.prepare(
    `INSERT INTO projection_agents (agent_id, thread_id, model, updated_at, sort_order, agent_json)
     VALUES (?, ?, 'gpt-6', ?, 0, ?)`,
  ).run(id, `t-${id}`, new Date().toISOString(), JSON.stringify({ name, title: 'Pesquisa', avatarHue: 10 }));
  db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES (?, ?, NULL)`).run(`t-${id}`, id);
  db.prepare(
    `INSERT INTO projection_agent_threads (thread_id, agent_id, title, updated_at, archived_at) VALUES (?, ?, ?, ?, NULL)`,
  ).run(`at-${id}`, id, 'Tarefa inicial', new Date().toISOString());
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'escritorio-virtual-'));
  dbPath = join(dir, 'openbot.db');
  db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  events = [];
  updates = [];
  removed = [];
  errors = [];
  source = new OpenBotSource({ dbPath, pollMs: 0, measureWorkspace: () => null });
});

afterEach(() => {
  source.stop();
  try {
    db.close();
  } catch {
    // já fechado
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('OpenBotSource', () => {
  it('faz a leitura inicial sem disparar eventos e informa disponibilidade', () => {
    addAgent();
    expect(source.probeInfo()).toMatchObject({ available: true });
    expect(source.probeInfo().detail).toContain('1 agente encontrado');

    source.subscribe(listener);
    source.start();

    expect(source.info().available).toBe(true);
    expect(source.info().detail).toContain('1 agente');
    expect(source.snapshot().agents).toMatchObject([{ name: 'Ana', phase: 'stopped', currentTask: 'Tarefa inicial' }]);
    expect(updates).toHaveLength(0);
    expect(events).toHaveLength(0);
    expect(errors).toHaveLength(0);
  });

  it('transforma mudanças de estado em atualizações e eventos, sem duplicar leituras iguais', () => {
    addAgent();
    source.subscribe(listener);
    source.start();

    // Agente começa a trabalhar.
    db.prepare(`UPDATE projection_threads SET active_turn_id = 'turn-1' WHERE thread_id = 't-a1'`).run();
    db.prepare(`UPDATE projection_agent_threads SET title = 'Relatório semanal' WHERE thread_id = 'at-a1'`).run();
    source.refresh();

    expect(updates.at(-1)).toMatchObject({ phase: 'working', currentTask: 'Relatório semanal' });
    expect(updates.at(-1)?.activity?.kind).toBe('working');
    expect(events.at(-1)).toMatchObject({ type: 'phase', tone: 'info' });
    expect(events.at(-1)?.text).toContain('Relatório semanal');
    const updatedAt = updates.at(-1)!.updatedAt;

    // Nada mudou: não deve emitir nada nem reiniciar o início do estado.
    const updatesBefore = updates.length;
    source.refresh();
    expect(updates).toHaveLength(updatesBefore);
    expect(source.snapshot().agents[0].updatedAt).toBe(updatedAt);

    // Conclui o turno e mantém a sessão ativa e fresca → ready.
    db.prepare(`UPDATE projection_threads SET active_turn_id = NULL WHERE thread_id = 't-a1'`).run();
    db.prepare(
      `INSERT INTO projection_provider_sessions (id, thread_id, state, updated_at, last_event_sequence) VALUES ('s1', 't-a1', 'active', ?, 1)`,
    ).run(new Date().toISOString());
    source.refresh();

    expect(updates.at(-1)?.phase).toBe('ready');
    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(['completed', 'phase']));
    expect(events.some((event) => event.type === 'completed' && event.text.includes('Relatório semanal'))).toBe(true);
  });

  it('pedido de aprovação gera evento de aprovação e fase blocked', () => {
    addAgent();
    source.subscribe(listener);
    source.start();
    db.prepare(`INSERT INTO agent_waits (agent_id, woken_at) VALUES ('a1', NULL)`).run();
    source.refresh();

    expect(updates.at(-1)?.phase).toBe('blocked');
    expect(events.at(-1)).toMatchObject({ type: 'approval', tone: 'warn' });
    expect(events.at(-1)?.text).toContain('Tarefa inicial');
  });

  it('mensagens novas geram evento message quando o contador aumenta', () => {
    addAgent();
    db.prepare(`UPDATE projection_threads SET active_turn_id = 'turn-1' WHERE thread_id = 't-a1'`).run();
    source.subscribe(listener);
    source.start();
    source.refresh();
    events.length = 0;

    db.prepare(`INSERT INTO projection_thread_reads (thread_id, member_id, through_message_id) VALUES ('t-a1', 'a1', 'm1')`).run();
    for (const [id, ordinal] of [
      ['m1', 1],
      ['m2', 2],
      ['m3', 3],
    ] as const) {
      db.prepare(`INSERT INTO projection_thread_messages (thread_id, message_id, ordinal) VALUES ('t-a1', ?, ?)`).run(id, ordinal);
    }
    source.refresh();

    expect(updates.at(-1)?.unreadCount).toBe(2);
    expect(updates.at(-1)?.activity?.kind).toBe('unread');
    expect(events.some((event) => event.type === 'message' && event.text.includes('2 mensagens novas'))).toBe(true);
  });

  it('remove agentes apagados e adiciona novos com eventos joined/left', () => {
    addAgent();
    source.subscribe(listener);
    source.start();

    db.prepare(`DELETE FROM projection_agents WHERE agent_id = 'a1'`).run();
    source.refresh();
    expect(removed).toEqual(['agent-a1']);
    expect(events.at(-1)).toMatchObject({ type: 'left', agentName: 'Ana' });
    expect(source.snapshot().agents).toHaveLength(0);

    addAgent('a2', 'Bruno');
    source.refresh();
    expect(updates.at(-1)).toMatchObject({ id: 'agent-a2', name: 'Bruno' });
    expect(events.at(-1)).toMatchObject({ type: 'joined', agentName: 'Bruno' });
  });

  it('informa erro amigável quando o banco não existe', () => {
    const missing = new OpenBotSource({ dbPath: join(dir, 'nao-existe.db'), pollMs: 0 });
    missing.subscribe(listener);
    missing.start();
    expect(missing.info().available).toBe(false);
    expect(missing.info().detail).toContain('não encontrado');
    expect(errors).toHaveLength(1);
    expect(missing.probeInfo().available).toBe(false);
    missing.stop();
  });

  it('não quebra quando o arquivo não é um banco SQLite válido', () => {
    source.stop();
    db.close();
    writeFileSync(dbPath, 'isto não é um banco sqlite');
    const bogus = new OpenBotSource({ dbPath, pollMs: 0 });
    bogus.subscribe(listener);
    bogus.start();
    expect(bogus.info().available).toBe(false);
    expect(bogus.info().detail).toContain('Não foi possível ler o banco local do OpenBot');
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(bogus.snapshot().agents).toEqual([]);
    bogus.stop();
  });

  it('esquece os agentes quando o banco some (sem deixar fantasmas) e não vaza o caminho do arquivo', () => {
    addAgent();
    source.subscribe(listener);
    source.start();
    source.refresh();
    expect(source.snapshot().agents).toHaveLength(1);

    renameSync(dbPath, `${dbPath}.moved`);
    source.refresh();

    expect(removed).toEqual(['agent-a1']);
    expect(source.snapshot().agents).toEqual([]);
    expect(source.info().available).toBe(false);
    expect(source.info().detail).toContain('não encontrado');
    expect(source.info().detail).not.toContain(dir);
  });

  it('detecta banco substituído por outro arquivo e relê o novo elenco', () => {
    addAgent('a1', 'Ana');
    source.subscribe(listener);
    source.start();
    source.refresh();
    expect(source.snapshot().agents.map((a) => a.name)).toEqual(['Ana']);

    // Substitui o arquivo por um banco novo (outro inode) com outro agente.
    renameSync(dbPath, `${dbPath}.old`);
    const replacement = new DatabaseSync(dbPath);
    replacement.exec(SCHEMA);
    replacement
      .prepare(
        `INSERT INTO projection_agents (agent_id, thread_id, model, updated_at, sort_order, agent_json)
         VALUES ('b2', 't-b2', 'gpt-6', ?, 0, ?)`,
      )
      .run(new Date().toISOString(), JSON.stringify({ name: 'Bruno', title: 'Frontend' }));
    replacement.close();

    source.refresh();

    expect(removed).toEqual(['agent-a1']);
    expect(source.snapshot().agents.map((a) => a.name)).toEqual(['Bruno']);
    expect(source.info().available).toBe(true);
    expect(updates.at(-1)).toMatchObject({ id: 'agent-b2', name: 'Bruno' });
    expect(events.some((event) => event.type === 'joined' && event.agentName === 'Bruno')).toBe(true);
    expect(events.some((event) => event.type === 'left' && event.agentName === 'Ana')).toBe(true);
  });
});
