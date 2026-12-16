import { describe, expect, it } from 'vitest';
import {
  DEMO_CYCLE_TICKS,
  DEMO_MEETING_START_TICK,
  DEMO_MEETING_TICKS,
  DEMO_START_TICK,
  DemoSource,
} from '../src/server/demoSource';
import type { AgentSnapshot, OfficeEvent } from '../src/shared/types';

function collect() {
  const source = new DemoSource({ tickMs: 0 });
  const events: OfficeEvent[] = [];
  const updates: AgentSnapshot[] = [];
  source.subscribe({
    onAgent: (agent) => updates.push(agent),
    onRemove: () => undefined,
    onEvent: (event) => events.push(event),
    onError: () => undefined,
  });
  source.start();
  return { source, events, updates };
}

describe('DemoSource', () => {
  it('inicia com 8 agentes e variedade de estados', () => {
    const { source } = collect();
    const snapshot = source.snapshot();
    expect(snapshot.source).toMatchObject({ id: 'demo', mode: 'demo', available: true });
    expect(snapshot.agents).toHaveLength(8);
    const phases = snapshot.agents.map((agent) => agent.phase);
    expect(new Set(phases)).toEqual(new Set(['working', 'blocked', 'idle']));
    expect(phases.filter((phase) => phase === 'working')).toHaveLength(4);
    expect(phases.filter((phase) => phase === 'blocked')).toHaveLength(2);
    expect(phases.filter((phase) => phase === 'idle')).toHaveLength(2);
    expect(snapshot.agents.map((agent) => agent.name)).toEqual([
      'Ana',
      'Bruno',
      'Carla',
      'Diego',
      'Elisa',
      'Fábio',
      'Gabi',
      'Hugo',
    ]);
    expect(snapshot.events.length).toBeGreaterThan(0);
    // Eventos do mais recente para o mais antigo.
    const times = snapshot.events.map((event) => Date.parse(event.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('cada agente tem um identificador, semente e matiz válidos', () => {
    const { source } = collect();
    for (const agent of source.snapshot().agents) {
      expect(agent.id).toMatch(/^demo-/);
      expect(agent.avatarSeed.length).toBeGreaterThan(0);
      expect(agent.hue).toBeGreaterThanOrEqual(0);
      expect(agent.hue).toBeLessThan(360);
      expect(agent.name.length).toBeGreaterThan(0);
    }
  });

  it('preenche os campos opcionais fictícios dos 8 agentes de forma coerente', () => {
    const { source } = collect();
    for (const agent of source.snapshot().agents) {
      expect(agent.workspaceName).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
      expect(agent.workspaceName).not.toContain('/');
      expect(agent.threadTitle && agent.threadTitle.length).toBeGreaterThan(0);
      expect(typeof agent.lastActivityAt).toBe('string');
      expect(Number.isFinite(Date.parse(agent.lastActivityAt!))).toBe(true);
      expect(agent.sessionState).toBe(agent.phase === 'idle' ? 'inactive' : 'active');
    }
    expect(new Set(source.snapshot().agents.map((agent) => agent.workspaceName)).size).toBe(8);
    expect(new Set(source.snapshot().agents.map((agent) => agent.threadTitle)).size).toBe(8);
  });

  it('avança até a reunião: sete agentes entram em reunião ao mesmo tempo e depois voltam', () => {
    const { source, events, updates } = collect();
    const ticksToMeeting = DEMO_MEETING_START_TICK - DEMO_START_TICK;
    for (let i = 0; i < ticksToMeeting - 1; i += 1) source.advance();
    expect(source.snapshot().agents.filter((agent) => agent.phase === 'meeting')).toHaveLength(0);

    source.advance();
    const meeting = source.snapshot().agents.filter((agent) => agent.phase === 'meeting');
    expect(meeting).toHaveLength(7);
    expect(meeting.every((agent) => agent.currentTask === 'Reunião de planejamento')).toBe(true);
    expect(meeting.some((agent) => agent.name === 'Hugo')).toBe(false);
    expect(events.filter((event) => event.type === 'meeting')).toHaveLength(7);
    expect(events.some((event) => event.text === 'entrou na reunião de planejamento')).toBe(true);

    // A reunião dura 14 ticks (~22 s), tempo de sobra para todos sentarem.
    expect(DEMO_MEETING_TICKS).toBe(14);
    for (let i = 0; i < DEMO_MEETING_TICKS - 1; i += 1) source.advance();
    expect(source.snapshot().agents.filter((agent) => agent.phase === 'meeting')).toHaveLength(7);

    source.advance();
    expect(source.snapshot().agents.filter((agent) => agent.phase === 'meeting')).toHaveLength(0);
    expect(events.some((event) => event.text.includes('voltou da reunião'))).toBe(true);
    expect(updates.length).toBeGreaterThan(0);
  });

  it('emite aprovações, conclusões e mensagens ao longo de um ciclo completo', () => {
    const { source, events } = collect();
    for (let i = 0; i < DEMO_CYCLE_TICKS; i += 1) source.advance();
    const types = new Set(events.map((event) => event.type));
    expect(types.has('approval')).toBe(true);
    expect(types.has('completed')).toBe(true);
    expect(types.has('meeting')).toBe(true);
    expect(types.has('message')).toBe(true);
    expect(events.every((event) => event.text.trim().length > 0)).toBe(true);
  });

  it('é um ciclo fechado: depois de um ciclo completo o estado volta ao início', () => {
    const { source } = collect();
    const initial = source.snapshot().agents.map(({ id, phase, currentTask, unreadCount }) => ({
      id,
      phase,
      currentTask,
      unreadCount,
    }));
    for (let i = 0; i < DEMO_CYCLE_TICKS; i += 1) source.advance();
    const after = source.snapshot().agents.map(({ id, phase, currentTask, unreadCount }) => ({
      id,
      phase,
      currentTask,
      unreadCount,
    }));
    expect(after).toEqual(initial);
  });

  it('stop() interrompe o timer e permite recomeçar', () => {
    const first = collect();
    first.source.stop();
    first.source.start();
    expect(first.source.snapshot().agents).toHaveLength(8);
    first.source.stop();
  });
});
