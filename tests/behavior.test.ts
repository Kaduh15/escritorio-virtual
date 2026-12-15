import { describe, expect, it } from 'vitest';
import {
  cleanText,
  formatBytes,
  formatDuration,
  groupLabel,
  plural,
  resolveBehavior,
} from '../src/domain/behavior';
import type { AgentSnapshot } from '../src/shared/types';

function agent(overrides: Partial<AgentSnapshot> = {}): AgentSnapshot {
  return {
    id: 'agent-1',
    name: 'Ana',
    role: 'Pesquisa',
    avatarSeed: 'agent-1:seed',
    hue: 200,
    phase: 'working',
    activity: { kind: 'working', label: 'Trabalhando', detail: 'Mapear concorrentes' },
    unreadCount: 0,
    workspaceBytes: null,
    currentTask: 'Mapear concorrentes',
    provider: 'openbot',
    model: 'gpt',
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('resolveBehavior', () => {
  it('trabalhando: fica na mesa, digitando, com balão de digitação', () => {
    const behavior = resolveBehavior(agent());
    expect(behavior).toMatchObject({
      place: 'desk',
      action: 'typing',
      bubble: 'typing',
      label: 'Trabalhando',
      tone: 'green',
    });
    expect(behavior.note).toContain('Mapear concorrentes');
  });

  it('bloqueado: fica na mesa aguardando, com balão de pergunta', () => {
    const behavior = resolveBehavior(
      agent({
        phase: 'blocked',
        activity: { kind: 'waiting', label: 'Aguardando sua resposta' },
        currentTask: 'Publicar versão',
      }),
    );
    expect(behavior).toMatchObject({
      place: 'desk',
      action: 'waiting',
      bubble: 'question',
      label: 'Aguardando você',
      tone: 'amber',
    });
    expect(behavior.note).toContain('Publicar versão');
  });

  it('disponível: senta na mesa, sem balão chamativo', () => {
    const behavior = resolveBehavior(agent({ phase: 'ready', activity: null, currentTask: null }));
    expect(behavior).toMatchObject({ place: 'desk', action: 'reading', bubble: null, label: 'Disponível', tone: 'blue' });
  });

  it('disponível com mensagens novas: revisa na mesa e mostra "..."', () => {
    const behavior = resolveBehavior(agent({ phase: 'ready', activity: null, unreadCount: 3 }));
    expect(behavior.place).toBe('desk');
    expect(behavior.action).toBe('reading');
    expect(behavior.bubble).toBe('dots');
    expect(behavior.note).toBe('Revisando 3 mensagens novas');
  });

  it('ocioso: vai para o lounge e mostra "zzz"', () => {
    const behavior = resolveBehavior(agent({ phase: 'idle', activity: null, currentTask: null }));
    expect(behavior).toMatchObject({ place: 'lounge', action: 'lounging', bubble: 'zzz', label: 'Ocioso', tone: 'slate' });
  });

  it('ocioso com mensagens novas: volta para a mesa para ler', () => {
    const behavior = resolveBehavior(agent({ phase: 'idle', activity: null, currentTask: null, unreadCount: 1 }));
    expect(behavior).toMatchObject({ place: 'desk', action: 'reading', bubble: 'dots' });
    expect(behavior.note).toBe('Revisando 1 mensagem nova');
  });

  it('reiniciando: fica no lounge com aviso', () => {
    const behavior = resolveBehavior(agent({ phase: 'restarting', activity: null }));
    expect(behavior).toMatchObject({ place: 'lounge', bubble: 'warning', label: 'Reiniciando', tone: 'amber' });
  });

  it('em reunião: vai para a sala de reunião', () => {
    const behavior = resolveBehavior(
      agent({
        phase: 'meeting',
        activity: { kind: 'meeting', label: 'Em reunião', detail: 'Reunião de planejamento' },
        currentTask: 'Reunião de planejamento',
      }),
    );
    expect(behavior).toMatchObject({ place: 'meeting', action: 'meeting', label: 'Em reunião', tone: 'violet' });
    expect(behavior.note).toBe('Reunião de planejamento');
  });

  it('ausente: não aparece no escritório', () => {
    const behavior = resolveBehavior(agent({ phase: 'stopped', activity: null }));
    expect(behavior).toMatchObject({ place: 'away', action: 'away', bubble: null, label: 'Ausente', tone: 'slate' });
  });

  it('é determinística', () => {
    const input = agent({ unreadCount: 2, phase: 'ready', activity: null });
    expect(resolveBehavior(input)).toEqual(resolveBehavior(input));
  });
});

describe('helpers de texto e formatação', () => {
  it('cleanText normaliza quebras de linha e limita o tamanho', () => {
    expect(cleanText('  olá\n\tmundo  ')).toBe('olá mundo');
    expect(cleanText('')).toBeNull();
    expect(cleanText(undefined)).toBeNull();
    expect(cleanText('a'.repeat(200), 20)).toHaveLength(20);
  });

  it('cleanText remove controles bidirecionais e caracteres de largura zero', () => {
    expect(cleanText('Ag\u202eente \u202eMal\u200b')).toBe('Agente Mal');
    expect(cleanText('ok\u2066\u2069\ufeff')).toBe('ok');
  });

  it('formatBytes', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(136_593_408)).toBe('130 MB');
  });

  it('formatDuration', () => {
    expect(formatDuration(45_000)).toBe('45s');
    expect(formatDuration(5 * 60_000)).toBe('5min');
    expect(formatDuration(3 * 3_600_000 + 20 * 60_000)).toBe('3h 20min');
    expect(formatDuration(26 * 3_600_000)).toBe('1d 2h');
  });

  it('plural', () => {
    expect(plural(1, 'mensagem nova', 'mensagens novas')).toBe('1 mensagem nova');
    expect(plural(2, 'mensagem nova', 'mensagens novas')).toBe('2 mensagens novas');
  });

  it('groupLabel', () => {
    expect(groupLabel(resolveBehavior(agent({ phase: 'stopped' })), agent({ phase: 'stopped' }))).toBe('Ausentes');
    expect(groupLabel(resolveBehavior(agent()), agent())).toBe('Trabalhando');
  });
});
