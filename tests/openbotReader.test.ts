import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  READY_WINDOW_MS,
  STATUS_WINDOW_MS,
  defaultOpenBotDbPath,
  derivePhase,
  openOpenBotDb,
  readOpenBotAgents,
} from '../src/server/openbotReader';

const NOW = Date.parse('2026-12-15T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const FULL_SCHEMA = `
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
  title TEXT,
  active_turn_id TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE TABLE projection_provider_sessions (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  state TEXT,
  updated_at TEXT,
  last_event_sequence INTEGER NOT NULL
);
CREATE TABLE agent_usage_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT,
  occurred_at TEXT
);
CREATE TABLE agent_waits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT,
  woken_at TEXT
);
CREATE TABLE projection_thread_activities (
  activity_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  activity_type TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE projection_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_agent_id TEXT,
  status TEXT,
  created_at TEXT
);
CREATE TABLE projection_thread_reads (
  thread_id TEXT,
  member_id TEXT,
  through_message_id TEXT,
  updated_at TEXT
);
CREATE TABLE projection_thread_messages (
  thread_id TEXT,
  message_id TEXT,
  ordinal INTEGER,
  author TEXT,
  status TEXT,
  item_type TEXT,
  created_at TEXT
);
CREATE TABLE projection_agent_threads (
  thread_id TEXT PRIMARY KEY,
  agent_id TEXT,
  title TEXT,
  updated_at TEXT,
  archived_at TEXT
);
`;

function makeDb(withSchema = true): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  if (withSchema) db.exec(FULL_SCHEMA);
  return db;
}

function addAgent(
  db: DatabaseSync,
  options: {
    id?: string;
    name?: string;
    sort?: number;
    threadId?: string | null;
    json?: Record<string, unknown>;
    rawJson?: string;
  } = {},
): string {
  const id = options.id ?? '10000000-0000-0000-0000-000000000001';
  const json = options.json ?? {
    name: options.name ?? 'Ana',
    title: 'Pesquisa',
    provider: 'codex',
    model: 'gpt-6',
    avatarHue: 210,
    avatarSeed: 'agent:face:41',
    workspacePath: '/tmp/fora-do-root',
  };
  db.prepare(
    `INSERT INTO projection_agents (agent_id, thread_id, model, updated_at, sort_order, agent_json)
     VALUES (?, ?, 'gpt-6', ?, ?, ?)`,
  ).run(id, options.threadId === undefined ? `thread-${id}` : options.threadId, ago(999999), options.sort ?? 0, options.rawJson ?? JSON.stringify(json));
  return id;
}

const read = (db: DatabaseSync, now = NOW) => readOpenBotAgents(db, { now, measureWorkspace: () => null });

describe('derivePhase', () => {
  const base = {
    wait: false,
    restart: false,
    activeTurn: false,
    recentlyActive: false,
    sessionActive: false,
    sessionFresh: false,
    warmActive: false,
    hasSession: false,
  };
  it('wait vence tudo', () => {
    expect(derivePhase({ ...base, wait: true, activeTurn: true, restart: true })).toBe('blocked');
  });
  it('restart vence trabalho', () => {
    expect(derivePhase({ ...base, restart: true, activeTurn: true })).toBe('restarting');
  });
  it('turno ativo ou atividade recente é working', () => {
    expect(derivePhase({ ...base, activeTurn: true })).toBe('working');
    expect(derivePhase({ ...base, recentlyActive: true })).toBe('working');
  });
  it('sessão ativa e fresca é ready; sessão fria é idle', () => {
    expect(derivePhase({ ...base, hasSession: true, sessionActive: true, sessionFresh: true })).toBe('ready');
    expect(derivePhase({ ...base, hasSession: true, sessionActive: true })).toBe('idle');
  });
  it('sem sessão é stopped', () => {
    expect(derivePhase(base)).toBe('stopped');
  });
});

describe('readOpenBotAgents', () => {
  it('banco vazio ou sem as tabelas do OpenBot devolve lista vazia sem lançar', () => {
    expect(read(makeDb(false))).toEqual([]);
    const db = makeDb();
    expect(read(db)).toEqual([]);
  });

  it('schema mínimo (só projection_agents) não quebra e deriva stopped', () => {
    const db = makeDb(false);
    db.exec(
      `CREATE TABLE projection_agents (agent_id TEXT PRIMARY KEY, agent_json TEXT NOT NULL, sort_order INTEGER NOT NULL)`,
    );
    db.prepare(`INSERT INTO projection_agents (agent_id, agent_json, sort_order) VALUES (?, ?, 0)`).run(
      'minimal-1',
      JSON.stringify({ name: 'Só JSON', title: 'Geral' }),
    );
    const agents = read(db);
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ phase: 'stopped', activity: null, name: 'Só JSON' });
  });

  it('turno ativo torna o agente working e traz a tarefa mais recente', () => {
    const db = makeDb();
    const id = addAgent(db, { name: 'Ana' });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES (?, ?, 'turn-1')`).run(
      `thread-${id}`,
      id,
    );
    db.prepare(
      `INSERT INTO projection_agent_threads (thread_id, agent_id, title, updated_at, archived_at) VALUES (?, ?, ?, ?, NULL)`,
    ).run('agent-thread-1', id, 'Relatório semanal', ago(5000));

    const [agent] = read(db);
    expect(agent.phase).toBe('working');
    expect(agent.activity).toMatchObject({ kind: 'working', detail: 'Relatório semanal' });
    expect(agent.currentTask).toBe('Relatório semanal');
    expect(agent.name).toBe('Ana');
    expect(agent.role).toBe('Pesquisa');
    expect(agent.hue).toBe(210);
    expect(agent.avatarSeed).toBe('agent:face:41');
    expect(agent.workspaceBytes).toBeNull();
    expect(agent.id).toBe(`agent-${id}`);
  });

  it('linha de espera não respondida vira blocked com atividade waiting', () => {
    const db = makeDb();
    const id = addAgent(db, { name: 'Bruno' });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES (?, ?, 'turn-1')`).run(
      `thread-${id}`,
      id,
    );
    db.prepare(`INSERT INTO agent_waits (agent_id, woken_at) VALUES (?, NULL)`).run(id);

    const [agent] = read(db);
    expect(agent.phase).toBe('blocked');
    expect(agent.activity?.kind).toBe('waiting');
  });

  it('espera já acordada não bloqueia', () => {
    const db = makeDb();
    const id = addAgent(db);
    db.prepare(`INSERT INTO agent_waits (agent_id, woken_at) VALUES (?, ?)`).run(id, ago(1000));
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES (?, ?, 'turn-1')`).run(
      `thread-${id}`,
      id,
    );
    expect(read(db)[0].phase).toBe('working');
  });

  it('sessão ativa e recente é ready; sessão antiga vira idle; sem sessão é stopped', () => {
    const db = makeDb();
    const readyId = addAgent(db, { id: 'ready', threadId: 't-ready', sort: 0 });
    const idleId = addAgent(db, { id: 'idle', threadId: 't-idle', sort: 1 });
    const stoppedId = addAgent(db, { id: 'stopped', threadId: 't-stopped', sort: 2 });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES (?, ?, NULL)`).run('t-ready', readyId);
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES (?, ?, NULL)`).run('t-idle', idleId);
    db.prepare(
      `INSERT INTO projection_provider_sessions (id, thread_id, state, updated_at, last_event_sequence) VALUES ('s1', 't-ready', 'active', ?, 1)`,
    ).run(ago(60_000));
    db.prepare(
      `INSERT INTO projection_provider_sessions (id, thread_id, state, updated_at, last_event_sequence) VALUES ('s2', 't-idle', 'active', ?, 1)`,
    ).run(ago(READY_WINDOW_MS + 60_000));

    const byId = new Map(read(db).map((a) => [a.id, a]));
    expect(byId.get(`agent-${readyId}`)?.phase).toBe('ready');
    expect(byId.get(`agent-${idleId}`)?.phase).toBe('idle');
    expect(byId.get(`agent-${stoppedId}`)?.phase).toBe('stopped');
  });

  it('uso recente torna working com atividade responded', () => {
    const db = makeDb();
    const id = addAgent(db);
    db.prepare(`INSERT INTO agent_usage_activity (agent_id, occurred_at) VALUES (?, ?)`).run(id, ago(STATUS_WINDOW_MS / 2));
    const [agent] = read(db);
    expect(agent.phase).toBe('working');
    expect(agent.activity?.kind).toBe('responded');
  });

  it('reinício recente vence trabalho e coloca em restarting', () => {
    const db = makeDb();
    const id = addAgent(db);
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES (?, ?, 'turn')`).run(
      `thread-${id}`,
      id,
    );
    db.prepare(
      `INSERT INTO projection_thread_activities (activity_id, thread_id, activity_type, created_at) VALUES ('a1', ?, 'session.restart', ?)`,
    ).run(`thread-${id}`, ago(10_000));
    expect(read(db)[0].phase).toBe('restarting');
  });

  it('conta mensagens não lidas comparando ordinais e prioriza unread na atividade', () => {
    const db = makeDb();
    const id = addAgent(db, { threadId: 't1' });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES ('t1', ?, 'turn')`).run(id);
    db.prepare(`INSERT INTO projection_thread_reads (thread_id, member_id, through_message_id) VALUES ('t1', ?, 'm2')`).run(id);
    for (const [messageId, ordinal] of [
      ['m1', 1],
      ['m2', 2],
      ['m3', 3],
      ['m4', 4],
    ] as const) {
      db.prepare(
        `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type) VALUES ('t1', ?, ?, 'assistant', 'final_answer')`,
      ).run(messageId, ordinal);
    }
    const [agent] = read(db);
    expect(agent.unreadCount).toBe(2);
    expect(agent.phase).toBe('working');
    expect(agent.activity?.kind).toBe('unread');
    expect(agent.activity?.label).toBe('2 mensagens não lidas');
  });

  it('resolve cursor com sufixo :user quando through_message_id aponta para o id base', () => {
    const db = makeDb();
    const id = addAgent(db, { threadId: 't1' });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES ('t1', ?, 'turn')`).run(id);
    db.prepare(
      `INSERT INTO projection_thread_reads (thread_id, member_id, through_message_id) VALUES ('t1', 'user-member', 'm2')`,
    ).run();
    for (const [messageId, ordinal] of [
      ['m1', 1],
      ['m2:user', 2],
      ['m3', 3],
      ['m4:assistant', 4],
    ] as const) {
      db.prepare(
        `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type) VALUES ('t1', ?, ?, 'assistant', 'final_answer')`,
      ).run(messageId, ordinal);
    }
    expect(read(db)[0].unreadCount).toBe(2);
  });

  it('usa o cursor do membro usuário quando member_id difere do agentId (ex.: uuid real)', () => {
    const db = makeDb();
    const id = addAgent(db, { threadId: 't1' });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES ('t1', ?, 'turn')`).run(id);
    const userMember = '968688c4-e5cb-40d4-bf6d-c887a5297db9';
    db.prepare(
      `INSERT INTO projection_thread_reads (thread_id, member_id, through_message_id, updated_at) VALUES ('t1', ?, 'm2:assistant', ?)`,
    ).run(userMember, ago(5000));
    db.prepare(
      `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type) VALUES ('t1', 'm1', 1, 'assistant', 'final_answer')`,
    ).run();
    db.prepare(
      `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type) VALUES ('t1', 'm2:assistant', 2, 'assistant', 'final_answer')`,
    ).run();
    db.prepare(
      `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type) VALUES ('t1', 'm3', 3, 'assistant', 'final_answer')`,
    ).run();
    db.prepare(
      `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type) VALUES ('t1', 'm4:assistant', 4, 'assistant', 'visible')`,
    ).run();
    const [agent] = read(db);
    expect(agent.unreadCount).toBe(2);
    expect(agent.activity?.kind).toBe('unread');
  });

  it('prioriza o cursor do membro usuário mesmo quando o agente tem cursor mais recente', () => {
    const db = makeDb();
    const id = addAgent(db, { threadId: 't1' });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES ('t1', ?, 'turn')`).run(id);
    db.prepare(
      `INSERT INTO projection_thread_reads (thread_id, member_id, through_message_id, updated_at) VALUES ('t1', ?, 'm1', ?)`,
    ).run('968688c4-e5cb-40d4-bf6d-c887a5297db9', ago(1000));
    db.prepare(
      `INSERT INTO projection_thread_reads (thread_id, member_id, through_message_id, updated_at) VALUES ('t1', ?, 'm3', ?)`,
    ).run(id, ago(2000));
    for (const [messageId, ordinal] of [
      ['m1', 1],
      ['m2', 2],
      ['m3', 3],
      ['m4', 4],
    ] as const) {
      db.prepare(
        `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type) VALUES ('t1', ?, ?, 'assistant', 'final_answer')`,
      ).run(messageId, ordinal);
    }
    // Cursor do usuário (m1) vence o do agente (m3): restam m2, m3 e m4.
    expect(read(db)[0].unreadCount).toBe(3);
  });

  it('ignora tipos internos e mensagens que não são do agente/assistant', () => {
    const db = makeDb();
    const id = addAgent(db, { threadId: 't1' });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES ('t1', ?, 'turn')`).run(id);
    db.prepare(
      `INSERT INTO projection_thread_reads (thread_id, member_id, through_message_id, updated_at) VALUES ('t1', 'user-member', 'm1', ?)`,
    ).run(ago(1000));
    const rows: Array<[string, number, string | null, string | null]> = [
      ['m1', 1, 'assistant', 'final_answer'],
      ['m2', 2, 'assistant', 'thought'],
      ['m3', 3, 'assistant', 'commentary'],
      ['m4', 4, 'assistant', 'plan'],
      ['m5', 5, 'system', 'final_answer'],
      ['m6', 6, 'user', 'visible'],
      ['m7', 7, 'assistant', 'tool'],
      ['m8', 8, 'assistant', 'tool_result'],
      ['m9', 9, 'assistant', 'routine_quiet_answer'],
      ['m10', 10, 'assistant', 'skill-event:foo'],
      ['m11', 11, 'assistant', null],
      ['m12', 12, 'assistant', 'final_answer'],
      ['m13', 13, 'assistant', 'visible'],
    ];
    for (const [messageId, ordinal, author, itemType] of rows) {
      db.prepare(
        `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type) VALUES ('t1', ?, ?, ?, ?)`,
      ).run(messageId, ordinal, author, itemType);
    }
    const [agent] = read(db);
    // Visíveis após o cursor: m11 (item_type nulo), m12 (final_answer), m13 (visible).
    expect(agent.unreadCount).toBe(3);
    expect(agent.activity?.label).toBe('3 mensagens não lidas');
  });

  it('sem linha de leitura para a thread conta 0 não lidas; linha com cursor nulo conta todas as visíveis', () => {
    const db = makeDb();
    const noCursorId = addAgent(db, { id: 'no-cursor', threadId: 't-nc', sort: 0 });
    const nullCursorId = addAgent(db, { id: 'null-cursor', threadId: 't-null', sort: 1 });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES ('t-nc', ?, NULL)`).run(noCursorId);
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES ('t-null', ?, NULL)`).run(nullCursorId);

    for (const threadId of ['t-nc', 't-null']) {
      for (const ordinal of [1, 2]) {
        db.prepare(
          `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type) VALUES (?, ?, ?, 'assistant', 'final_answer')`,
        ).run(threadId, `m${ordinal}`, ordinal);
      }
    }
    db.prepare(
      `INSERT INTO projection_thread_reads (thread_id, member_id, through_message_id, updated_at) VALUES ('t-null', 'user-member', NULL, ?)`,
    ).run(ago(1000));

    const byId = new Map(read(db).map((agent) => [agent.id, agent]));
    expect(byId.get(`agent-${noCursorId}`)?.unreadCount).toBe(0);
    expect(byId.get(`agent-${noCursorId}`)?.activity).toBeNull();
    expect(byId.get(`agent-${nullCursorId}`)?.unreadCount).toBe(2);
  });

  it('preenche threadTitle, lastActivityAt, sessionState e workspaceName sem expor caminho', () => {
    const db = makeDb();
    const id = addAgent(db, {
      threadId: 't1',
      json: {
        name: 'Ana',
        title: 'Pesquisa',
        provider: 'codex',
        model: 'gpt-6',
        workspacePath: '/tmp/agents/openbot-workflow-builder',
      },
    });
    db.prepare(
      `INSERT INTO projection_threads (thread_id, agent_id, title, active_turn_id) VALUES ('t1', ?, ?, NULL)`,
    ).run(id, '  Plano\tda thread\u0000  ');
    db.prepare(
      `INSERT INTO projection_provider_sessions (id, thread_id, state, updated_at, last_event_sequence) VALUES ('s1', 't1', 'active', ?, 1)`,
    ).run(ago(60_000));
    db.prepare(`INSERT INTO agent_usage_activity (agent_id, occurred_at) VALUES (?, ?)`).run(id, ago(30_000));
    db.prepare(`INSERT INTO projection_deliveries (recipient_agent_id, status, created_at) VALUES (?, 'completed', ?)`).run(
      id,
      ago(10_000),
    );
    db.prepare(
      `INSERT INTO projection_thread_messages (thread_id, message_id, ordinal, author, item_type, created_at) VALUES ('t1', 'm1', 1, 'assistant', 'final_answer', ?)`,
    ).run(ago(5_000));
    db.prepare(
      `INSERT INTO projection_agent_threads (thread_id, agent_id, title, updated_at, archived_at) VALUES ('at1', ?, 'Tarefa', ?, NULL)`,
    ).run(id, ago(20_000));

    const [agent] = read(db);
    expect(agent.threadTitle).toBe('Plano da thread');
    expect(agent.sessionState).toBe('active');
    expect(agent.lastActivityAt).toBe(ago(5_000));
    expect(agent.workspaceName).toBe('openbot-workflow-builder');
    expect(agent.workspaceName).not.toContain('/');
    expect(JSON.stringify(agent)).not.toContain('/tmp/agents');
  });

  it('threadTitle cai no currentTask quando a thread não tem título', () => {
    const db = makeDb();
    const id = addAgent(db, { threadId: 't1' });
    db.prepare(`INSERT INTO projection_threads (thread_id, agent_id, active_turn_id) VALUES ('t1', ?, NULL)`).run(id);
    db.prepare(
      `INSERT INTO projection_agent_threads (thread_id, agent_id, title, updated_at, archived_at) VALUES ('at1', ?, 'Tarefa fallback', ?, NULL)`,
    ).run(id, ago(10_000));
    const [agent] = read(db);
    expect(agent.threadTitle).toBe('Tarefa fallback');
  });

  it('ignora uma linha corrompida sem perder as demais', () => {
    const db = makeDb();
    addAgent(db, { id: 'ok', name: 'Válida', sort: 0 });
    addAgent(db, { id: 'broken', sort: 1, rawJson: '{isso não é json' });
    addAgent(db, { id: 'weird', sort: 2, rawJson: JSON.stringify({ title: 'sem nome' }) });
    const agents = read(db);
    expect(agents.map((a) => a.name)).toEqual(['Válida', 'Agente']);
  });

  it('devolve avatarSeed seguro e hue derivada quando ausentes', () => {
    const db = makeDb();
    addAgent(db, { json: { name: 'Sem meta', avatarSeed: 'inválido com espaços!', avatarHue: 'não é número' } });
    const [agent] = read(db);
    expect(agent.avatarSeed).toMatch(/^[a-z0-9:_-]+$/i);
    expect(agent.hue).toBeGreaterThanOrEqual(0);
    expect(agent.hue).toBeLessThan(360);
    expect(agent.role).toBe('');
  });

  it('sanitiza também a semente de fallback quando o agent_id tem caracteres estranhos', () => {
    const db = makeDb();
    addAgent(db, { id: 'id weird /space', json: { name: 'Estranho' } });
    const [agent] = read(db);
    expect(agent.avatarSeed).toMatch(/^[a-z0-9:_-]{1,128}$/i);
    expect(agent.avatarSeed).toBe('idweirdspace:seed');
  });

  it('respeita a ordem de sort_order', () => {
    const db = makeDb();
    addAgent(db, { id: 'b', name: 'Segunda', sort: 2 });
    addAgent(db, { id: 'a', name: 'Primeira', sort: 1 });
    expect(read(db).map((a) => a.name)).toEqual(['Primeira', 'Segunda']);
  });
});

describe('defaultOpenBotDbPath', () => {
  it('usa OPENBOT_DB_PATH quando definido', () => {
    expect(defaultOpenBotDbPath({ OPENBOT_DB_PATH: '/custom/openbot.db' } as NodeJS.ProcessEnv, 'linux', '/home/x')).toBe(
      '/custom/openbot.db',
    );
  });
  it('segue o padrão de cada sistema', () => {
    expect(defaultOpenBotDbPath({} as NodeJS.ProcessEnv, 'linux', '/home/x')).toBe('/home/x/.config/OpenBot/openbot.db');
    expect(defaultOpenBotDbPath({} as NodeJS.ProcessEnv, 'darwin', '/Users/x')).toBe(
      '/Users/x/Library/Application Support/OpenBot/openbot.db',
    );
  });
});

describe('openOpenBotDb', () => {
  it('recusa abrir um arquivo que não existe (nunca cria banco)', () => {
    expect(() => openOpenBotDb('/caminho/que/nao/existe/openbot.db')).toThrow();
  });
});
