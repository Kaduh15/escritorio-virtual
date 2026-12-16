import { describe, expect, it } from 'vitest';
import type { AgentSnapshot, OfficeEvent } from '../src/shared/types';
import {
  STALE_THRESHOLD_MS,
  agentActivities,
  agentLastActivity,
  buildAttentionQueue,
  buildSummaryText,
  countPendingAgents,
  detectAgentNotifications,
  filterAgents,
  filterTimelineEvents,
  formatDateTime,
  formatDocumentTitle,
  formatSessionState,
  formatThreadTitle,
  formatUnreadCount,
  formatUnreadHint,
  formatWorkspace,
  matchesAgentQuery,
  notificationSnapshot,
  sanitizeWorkspaceName,
} from '../src/client/components/hudLogic';

const NOW = Date.parse('2026-12-15T15:00:00.000Z');

function agent(overrides: Partial<AgentSnapshot> = {}): AgentSnapshot {
  return {
    id: 'agent-1',
    name: 'Ana',
    role: 'Pesquisa',
    avatarSeed: 'seed',
    hue: 210,
    phase: 'working',
    activity: { kind: 'working', label: 'Trabalhando', detail: 'Mapear concorrentes' },
    unreadCount: 0,
    workspaceBytes: null,
    currentTask: 'Mapear concorrentes',
    provider: 'openbot',
    model: 'gpt',
    updatedAt: '2026-12-15T14:55:00.000Z',
    ...overrides,
  };
}

function event(overrides: Partial<OfficeEvent> = {}): OfficeEvent {
  return {
    id: 'evt-1',
    at: '2026-12-15T14:50:00.000Z',
    type: 'activity',
    agentId: 'agent-1',
    agentName: 'Ana',
    text: 'Atualizou a tarefa',
    tone: 'info',
    ...overrides,
  };
}

describe('formatação de dados ausentes e opcionais', () => {
  it('mostra não lidas com número explícito, inclusive zero', () => {
    expect(formatUnreadCount(0)).toBe('0 (nenhuma)');
    expect(formatUnreadCount(-3)).toBe('0 (nenhuma)');
    expect(formatUnreadCount(Number.NaN)).toBe('0 (nenhuma)');
    expect(formatUnreadCount(2)).toBe('2');
    expect(formatUnreadHint(0)).toBe('Nenhuma mensagem não lida');
    expect(formatUnreadHint(1)).toBe('1 não lida');
    expect(formatUnreadHint(4)).toBe('4 não lidas');
  });

  it('formata workspace com nome + tamanho, sem caminho absoluto', () => {
    expect(formatWorkspace('projeto-aurora', 2048)).toBe('projeto-aurora · 2.0 KB');
    expect(formatWorkspace('/home/carlos/Projetos/segredo', 1024)).toBe('segredo · 1.0 KB');
    expect(formatWorkspace('C:\\Users\\x\\obra', 0)).toBe('obra · 0 B');
    expect(formatWorkspace('projeto-aurora', null)).toBe('projeto-aurora · Não informado');
    expect(formatWorkspace(null, null)).toBe('Não informado');
    expect(formatWorkspace(undefined, undefined)).toBe('Não informado');
    expect(formatWorkspace(null, 1536)).toBe('1.5 KB');
    expect(sanitizeWorkspaceName('  /a/b/c/  ')).toBe('c');
    expect(sanitizeWorkspaceName('   ')).toBeNull();
  });

  it('usa fallback — para campos opcionais ausentes ou inválidos', () => {
    const semOpcionais = agent();
    expect(formatThreadTitle(semOpcionais.threadTitle)).toBe('—');
    expect(formatSessionState(semOpcionais.sessionState)).toBe('—');
    expect(formatDateTime(semOpcionais.lastActivityAt)).toBe('—');
    expect(formatDateTime('não-é-data')).toBe('—');
    expect(agentLastActivity(semOpcionais)).toBe('2026-12-15T14:55:00.000Z');
    expect(formatThreadTitle('  Thread principal  ')).toBe('Thread principal');
    expect(formatSessionState('active')).toBe('active');
    expect(formatDateTime('2026-12-15T14:50:00.000Z')).toMatch(/\d{2}\/\d{2}\/2026/);
  });

  it('lista últimas atividades do agente, mais recentes primeiro e com limite', () => {
    const events = [
      event({ id: 'e1', agentId: 'a', at: '2026-12-15T14:00:00.000Z' }),
      event({ id: 'e2', agentId: 'a', at: '2026-12-15T14:04:00.000Z' }),
      event({ id: 'e3', agentId: 'b', at: '2026-12-15T14:05:00.000Z' }),
      event({ id: 'e4', agentId: 'a', at: '2026-12-15T14:01:00.000Z' }),
      event({ id: 'e5', agentId: 'a', at: '2026-12-15T14:03:00.000Z' }),
      event({ id: 'e6', agentId: 'a', at: '2026-12-15T14:02:00.000Z' }),
    ];
    const result = agentActivities(events, 'a', 5);
    expect(result.map((item) => item.id)).toEqual(['e2', 'e5', 'e6', 'e4', 'e1']);
    expect(agentActivities(events, 'a', 2).map((item) => item.id)).toEqual(['e2', 'e5']);
    expect(agentActivities(events, 'inexistente')).toEqual([]);
  });
});

describe('central de atenção', () => {
  it('prioriza bloqueados, depois não lidas, depois parados há muito tempo', () => {
    const agents = [
      agent({
        id: 'fresh-idle',
        name: 'Fresco',
        phase: 'idle',
        updatedAt: '2026-12-15T14:59:00.000Z',
      }),
      agent({
        id: 'stale',
        name: 'Zeca',
        phase: 'idle',
        lastActivityAt: new Date(NOW - STALE_THRESHOLD_MS - 60_000).toISOString(),
        updatedAt: '2026-12-15T10:00:00.000Z',
      }),
      agent({
        id: 'unread-low',
        name: 'Bia',
        phase: 'ready',
        unreadCount: 1,
      }),
      agent({
        id: 'blocked-new',
        name: 'Caio',
        phase: 'blocked',
        updatedAt: '2026-12-15T14:50:00.000Z',
      }),
      agent({
        id: 'unread-high',
        name: 'Duda',
        phase: 'working',
        unreadCount: 4,
      }),
      agent({
        id: 'blocked-old',
        name: 'Eva',
        phase: 'blocked',
        updatedAt: '2026-12-15T14:10:00.000Z',
      }),
      agent({
        id: 'working-old',
        name: 'Fabio',
        phase: 'working',
        updatedAt: '2026-12-15T08:00:00.000Z',
        lastActivityAt: '2026-12-15T08:00:00.000Z',
      }),
    ];

    const queue = buildAttentionQueue(agents, NOW);
    expect(queue.map((item) => item.agent.id)).toEqual([
      'blocked-old',
      'blocked-new',
      'unread-high',
      'unread-low',
      'stale',
    ]);
    expect(queue.map((item) => item.reason)).toEqual([
      'blocked',
      'blocked',
      'unread',
      'unread',
      'stale',
    ]);
    expect(queue[0].reasonLabel).toBe('Aguardando resposta');
    expect(queue[2].reasonLabel).toBe('4 mensagens não lidas');
    expect(queue[4].reasonLabel).toBe('Parado há muito tempo');
  });

  it('não considera fresco, trabalhando ou em reunião como parados', () => {
    const queue = buildAttentionQueue(
      [
        agent({ id: 'a', name: 'A', phase: 'ready', lastActivityAt: '2026-12-15T14:59:00.000Z' }),
        agent({ id: 'b', name: 'B', phase: 'working', lastActivityAt: '2026-12-15T09:00:00.000Z' }),
        agent({ id: 'c', name: 'C', phase: 'meeting', lastActivityAt: '2026-12-15T09:00:00.000Z' }),
        agent({ id: 'd', name: 'D', phase: 'stopped', updatedAt: '2026-12-15T09:00:00.000Z' }),
      ],
      NOW,
    );
    expect(queue.map((item) => item.agent.id)).toEqual(['d']);
  });

  it('aplica alias via resolveName e ignora datas inválidas', () => {
    const queue = buildAttentionQueue(
      [agent({ id: 'a', phase: 'blocked', name: 'Ana' })],
      NOW,
      { resolveName: () => 'Aninha' },
    );
    expect(queue[0].name).toBe('Aninha');
    const invalid = buildAttentionQueue(
      [agent({ id: 'b', phase: 'idle', updatedAt: '???', lastActivityAt: '???' })],
      NOW,
    );
    expect(invalid).toEqual([]);
  });

  it('conta pendentes (bloqueados ou não lidas) para o título da aba', () => {
    const agents = [
      agent({ id: 'a', phase: 'blocked' }),
      agent({ id: 'b', phase: 'working', unreadCount: 2 }),
      agent({ id: 'c', phase: 'idle' }),
    ];
    expect(countPendingAgents(agents)).toBe(2);
    expect(formatDocumentTitle('Estúdio', 2)).toBe('(2) Estúdio — escritório virtual');
    expect(formatDocumentTitle('Estúdio', 0)).toBe('Estúdio — escritório virtual');
    expect(formatDocumentTitle('  ', 1)).toBe('(1) Escritório Virtual — escritório virtual');
  });
});

describe('busca e filtros da lista de agentes', () => {
  const agents = [
    agent({ id: 'ana', name: 'Ana', role: 'Pesquisa', currentTask: 'Mapear concorrentes' }),
    agent({
      id: 'bruno',
      name: 'Bruno',
      role: 'Frontend',
      phase: 'blocked',
      currentTask: 'Aprovar deploy',
      unreadCount: 0,
    }),
    agent({
      id: 'carla',
      name: 'Carla',
      role: 'Backend',
      phase: 'idle',
      currentTask: null,
      unreadCount: 3,
    }),
    agent({
      id: 'diego',
      name: 'Diego',
      role: 'Design',
      phase: 'ready',
      currentTask: 'Protótipo',
      threadTitle: 'Onboarding mobile',
      unreadCount: 0,
    }),
  ];
  const aliases: Record<string, string> = { bruno: 'Bru' };

  it('busca por nome, alias, papel, tarefa, status e thread sem acento', () => {
    expect(matchesAgentQuery(agents[0], 'ana')).toBe(true);
    expect(matchesAgentQuery(agents[0], 'pesquisa')).toBe(true);
    expect(matchesAgentQuery(agents[0], 'MAPEAR')).toBe(true);
    expect(matchesAgentQuery(agents[1], 'bru', aliases.bruno)).toBe(true);
    expect(matchesAgentQuery(agents[1], 'bloqueado')).toBe(true);
    expect(matchesAgentQuery(agents[1], 'aguardando')).toBe(true);
    expect(matchesAgentQuery(agents[3], 'prototipo')).toBe(true);
    expect(matchesAgentQuery(agents[3], 'onboarding')).toBe(true);
    expect(matchesAgentQuery(agents[0], 'backend')).toBe(false);
    expect(matchesAgentQuery(agents[0], '   ')).toBe(true);
  });

  it('filtra por chips Todos/Trabalhando/Bloqueados/Não lidas/Ociosos', () => {
    const ids = (chip: Parameters<typeof filterAgents>[1]) =>
      filterAgents(agents, chip).map((a) => a.id);
    expect(ids({ chip: 'all' })).toEqual(['ana', 'bruno', 'carla', 'diego']);
    expect(ids({ chip: 'working' })).toEqual(['ana']);
    expect(ids({ chip: 'blocked' })).toEqual(['bruno']);
    expect(ids({ chip: 'unread' })).toEqual(['carla']);
    expect(ids({ chip: 'idle' })).toEqual(['carla']);
  });

  it('combina busca com chip e alias', () => {
    expect(
      filterAgents(agents, {
        query: 'bru',
        chip: 'blocked',
        aliasFor: (id) => aliases[id],
      }).map((a) => a.id),
    ).toEqual(['bruno']);
    expect(filterAgents(agents, { query: 'ana', chip: 'idle' })).toEqual([]);
  });

  it('filtra timeline por escopo, tipo e tom', () => {
    const events = [
      event({ id: '1', agentId: 'ana', type: 'activity', tone: 'info' }),
      event({ id: '2', agentId: 'ana', type: 'approval', tone: 'warn' }),
      event({ id: '3', agentId: 'bruno', type: 'phase', tone: 'warn' }),
      event({ id: '4', agentId: 'bruno', type: 'error', tone: 'bad' }),
    ];
    expect(filterTimelineEvents(events).map((e) => e.id)).toEqual(['1', '2', '3', '4']);
    expect(
      filterTimelineEvents(events, { scope: 'selected', selectedAgentId: 'ana' }).map((e) => e.id),
    ).toEqual(['1', '2']);
    expect(filterTimelineEvents(events, { type: 'phase' }).map((e) => e.id)).toEqual(['3']);
    expect(filterTimelineEvents(events, { tone: 'warn' }).map((e) => e.id)).toEqual(['2', '3']);
    expect(
      filterTimelineEvents(events, { scope: 'selected', selectedAgentId: null }).map((e) => e.id),
    ).toEqual([]);
    expect(
      filterTimelineEvents(events, {
        scope: 'selected',
        selectedAgentId: 'bruno',
        type: 'error',
        tone: 'bad',
      }).map((e) => e.id),
    ).toEqual(['4']);
  });
});

describe('resumo copiável', () => {
  it('inclui identidade, contagem por status, bloqueados e não lidas', () => {
    const agents = [
      agent({ id: 'ana', name: 'Ana', phase: 'working' }),
      agent({ id: 'bruno', name: 'Bruno', phase: 'blocked' }),
      agent({ id: 'carla', name: 'Carla', phase: 'idle', unreadCount: 3 }),
      agent({ id: 'diego', name: 'Diego', phase: 'ready', unreadCount: 1 }),
      agent({ id: 'eva', name: 'Eva', phase: 'blocked' }),
    ];
    const text = buildSummaryText({
      identity: { name: 'Estúdio Aurora', subtitle: 'time de produto' },
      agents,
      names: { eva: 'Evinha' },
      now: new Date('2026-12-15T15:00:00.000Z'),
    });
    expect(text).toContain('Estúdio Aurora — resumo');
    expect(text).toContain('time de produto');
    expect(text).toContain('Agentes: 5');
    expect(text).toContain(
      'Por status: Trabalhando: 1 · Aguardando você: 2 · Disponível: 1 · Ocioso: 1',
    );
    expect(text).toContain('Bloqueados (2): Bruno, Evinha');
    expect(text).toContain('Mensagens não lidas: 4 (em 2 agentes)');
    expect(text.endsWith('\n')).toBe(true);
  });

  it('lida com escritório vazio e identidade ausente', () => {
    const text = buildSummaryText({
      identity: { name: '   ', subtitle: '' },
      agents: [],
      now: new Date('2026-12-15T15:00:00.000Z'),
    });
    expect(text).toContain('Escritório Virtual — resumo');
    expect(text).toContain('Agentes: 0');
    expect(text).toContain('Por status: nenhum agente');
    expect(text).toContain('Bloqueados (0): nenhum');
    expect(text).toContain('Mensagens não lidas: 0 (em 0 agentes)');
  });
});

describe('notificações e transições', () => {
  it('não notifica na carga inicial (snapshot anterior nulo)', () => {
    const next = [
      agent({ id: 'a', phase: 'blocked' }),
      agent({ id: 'b', phase: 'working', unreadCount: 5 }),
    ];
    expect(detectAgentNotifications(null, next)).toEqual([]);
    expect(detectAgentNotifications(undefined, next)).toEqual([]);
  });

  it('notifica bloqueio e aumento de não lidas, sem conteúdo sensível', () => {
    const before = notificationSnapshot([
      agent({ id: 'a', phase: 'working', unreadCount: 0 }),
      agent({ id: 'b', phase: 'ready', unreadCount: 1 }),
    ]);
    const after = [
      agent({
        id: 'a',
        name: 'Ana',
        phase: 'blocked',
        unreadCount: 0,
        currentTask: 'SEGREDO CONFIDENCIAL',
        threadTitle: 'Thread privada',
      }),
      agent({
        id: 'b',
        name: 'Bruno',
        phase: 'ready',
        unreadCount: 3,
        currentTask: 'Outro segredo',
      }),
    ];
    const notifications = detectAgentNotifications(before, after, (item) =>
      item.id === 'a' ? 'Aninha' : item.name,
    );
    expect(notifications.map((n) => n.kind)).toEqual(['blocked', 'unread']);
    const blocked = notifications[0];
    expect(blocked.title).toBe('Aguardando sua resposta');
    expect(blocked.body).toContain('Aninha');
    expect(blocked.body).not.toContain('SEGREDO');
    expect(blocked.body).not.toContain('Thread privada');
    const unread = notifications[1];
    expect(unread.title).toBe('Novas mensagens não lidas');
    expect(unread.body).toBe('Bruno: 3 mensagens não lidas.');
    expect(unread.body).not.toContain('segredo');
  });

  it('ignora estados estáveis, redução, novos agentes e já bloqueados', () => {
    const before = notificationSnapshot([
      agent({ id: 'a', phase: 'blocked', unreadCount: 2 }),
      agent({ id: 'b', phase: 'working', unreadCount: 4 }),
    ]);
    const after = [
      agent({ id: 'a', phase: 'blocked', unreadCount: 1 }),
      agent({ id: 'b', phase: 'working', unreadCount: 4 }),
      agent({ id: 'novo', phase: 'blocked', unreadCount: 9 }),
    ];
    expect(detectAgentNotifications(before, after)).toEqual([]);
  });

  it('notifica uma vez por transição com corpo singular/plural correto', () => {
    const before = notificationSnapshot([agent({ id: 'a', unreadCount: 0 })]);
    const one = detectAgentNotifications(before, [
      agent({ id: 'a', name: 'Ana', unreadCount: 1 }),
    ]);
    expect(one).toHaveLength(1);
    expect(one[0].body).toBe('Ana: 1 mensagem não lida.');
    const unchanged = detectAgentNotifications(notificationSnapshot([agent({ id: 'a', unreadCount: 1 })]), [
      agent({ id: 'a', unreadCount: 1 }),
    ]);
    expect(unchanged).toEqual([]);
  });
});
