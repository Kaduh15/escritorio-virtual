import { describe, expect, it } from 'vitest';
import {
  createAmbientEngine,
  type AmbientAgentInput,
  type AmbientPlace,
  type AmbientState,
} from '../src/client/office/ambient';
import type { OfficePhase } from '../src/shared/types';

const ALLOWED_ACTIVITIES = ['typing', 'thinking', 'stretch', 'coffee', 'chat', 'lookaround'] as const;
const TRIP_TARGETS = ['coffee', 'lounge', 'reception'] as const;
const REDUCED_SAFE = new Set(['typing', 'thinking', 'lookaround']);

function makeAgents(): AmbientAgentInput[] {
  return [
    { id: 'a', phase: 'working', place: 'desk' },
    { id: 'b', phase: 'ready', place: 'desk' },
    { id: 'c', phase: 'blocked', place: 'overflow' },
    { id: 'd', phase: 'restarting', place: 'desk' },
    { id: 'e', phase: 'meeting', place: 'meeting' },
    { id: 'f', phase: 'idle', place: 'desk' },
    { id: 'g', phase: 'idle', place: 'cafe' },
    { id: 'h', phase: 'stopped', place: 'lounge' },
    { id: 'i', phase: 'idle', place: 'reception' },
  ];
}

function runTimeline(
  seed: number,
  phases: readonly OfficePhase[],
  placeOf: (phase: OfficePhase, index: number) => AmbientPlace,
  steps: number,
): Map<string, AmbientState[]> {
  const engine = createAmbientEngine({ seed });
  const agents: AmbientAgentInput[] = phases.map((phase, index) => ({
    id: `${phase}-${index}`,
    phase,
    place: placeOf(phase, index),
  }));
  const history = new Map<string, AmbientState[]>();
  for (const agent of agents) history.set(agent.id, []);
  let now = 1_000;
  let states = engine.update(now, agents);
  for (const agent of agents) history.get(agent.id)!.push(states.get(agent.id)!);

  let guard = 0;
  while (guard < steps) {
    guard += 1;
    let next = Infinity;
    for (const agent of agents) {
      const state = states.get(agent.id)!;
      expect(state.until).toBeGreaterThan(now);
      next = Math.min(next, state.until);
    }
    now = next;
    states = engine.update(now, agents);
    for (const agent of agents) history.get(agent.id)!.push(states.get(agent.id)!);
  }
  return history;
}

describe('ambient engine', () => {
  it('produces deterministic results for the same seed and call sequence', () => {
    const engineA = createAmbientEngine({ seed: 1234 });
    const engineB = createAmbientEngine({ seed: 1234 });
    const agents = makeAgents();
    let now = 500;

    for (let step = 0; step < 60; step += 1) {
      const statesA = engineA.update(now, agents);
      const statesB = engineB.update(now, agents);
      expect(Array.from(statesA.entries())).toEqual(Array.from(statesB.entries()));
      expect(Array.from(engineA.update(now, agents).entries())).toEqual(
        Array.from(engineB.update(now, agents).entries()),
      );
      const minUntil = Math.min(...Array.from(statesA.values(), (state) => state.until));
      now = minUntil;
    }
  });

  it('changes behavior across seeds', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed += 1) {
      const history = runTimeline(seed, ['working', 'idle'], () => 'desk', 15);
      seen.add(
        JSON.stringify(
          Array.from(history.get('idle-1')!, (state) => [state.activity, state.trip]),
        ),
      );
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('sanitizes empty and duplicate ids', () => {
    const engine = createAmbientEngine({ seed: 7 });
    const agents: AmbientAgentInput[] = [
      { id: '', phase: 'working', place: 'desk' },
      { id: '   ', phase: 'idle', place: 'cafe' },
      { id: 'x', phase: 'working', place: 'desk' },
      { id: 'x', phase: 'idle', place: 'cafe' },
    ];
    const states = engine.update(1000, agents);
    expect(Array.from(states.keys())).toEqual(['x']);
    expect(states.get('x')!.activity).toMatch(/typing|thinking|lookaround|stretch/);
    expect(states.get('x')!.activity).not.toBe('coffee');
  });

  it('never schedules typing for idle/stopped/meeting or invalid activities for each phase', () => {
    const phases: OfficePhase[] = [
      'working',
      'ready',
      'blocked',
      'restarting',
      'meeting',
      'idle',
      'stopped',
    ];
    const history = runTimeline(42, phases, (phase) => (phase === 'meeting' ? 'meeting' : 'desk'), 80);

    for (const [id, states] of history) {
      const phase = id.split('-')[0] as OfficePhase;
      for (const state of states) {
        expect(ALLOWED_ACTIVITIES).toContain(state.activity);
        if (state.trip !== null) {
          expect(TRIP_TARGETS).toContain(state.trip);
          expect(phase).toBe('idle');
        }
        if (phase === 'working' || phase === 'ready') {
          expect(['typing', 'thinking', 'stretch', 'lookaround']).toContain(state.activity);
          expect(state.trip).toBeNull();
        } else if (phase === 'blocked' || phase === 'restarting' || phase === 'meeting') {
          expect(['thinking', 'lookaround']).toContain(state.activity);
          expect(state.trip).toBeNull();
        } else {
          expect(state.activity).not.toBe('typing');
        }
      }
    }
  });

  it('keeps working/ready typing predominant with short pauses and no trips', () => {
    const history = runTimeline(
      9,
      ['working', 'ready', 'blocked', 'restarting'],
      () => 'desk',
      120,
    );
    for (const [id, states] of history) {
      const phase = id.split('-')[0];
      if (phase === 'working' || phase === 'ready') {
        const typing = states.filter((state) => state.activity === 'typing').length;
        expect(typing / states.length).toBeGreaterThan(0.45);
        expect(states.every((state) => state.trip === null)).toBe(true);
        expect(states.some((state) => state.activity !== 'typing')).toBe(true);
        for (const state of states) {
          expect(state.until).toBeGreaterThan(0);
          expect(Number.isFinite(state.until)).toBe(true);
        }
      }
      if (phase === 'blocked' || phase === 'restarting') {
        expect(states.every((state) => state.trip === null)).toBe(true);
        const kinds = new Set(states.map((state) => state.activity));
        expect(Array.from(kinds).every((k) => k === 'thinking' || k === 'lookaround')).toBe(true);
        expect(kinds.size).toBe(2);
      }
    }
  });

  it('respects duration ranges: micro 1-5s, trips 6-14s', () => {
    const engine = createAmbientEngine({ seed: 314 });
    const agents: AmbientAgentInput[] = [
      { id: 'work', phase: 'working', place: 'desk' },
      { id: 'idle', phase: 'idle', place: 'desk' },
      { id: 'cafe', phase: 'idle', place: 'cafe' },
      { id: 'stop', phase: 'stopped', place: 'lounge' },
    ];
    let now = 10_000;
    let states = engine.update(now, agents);
    let sawTrip = false;
    const check = (state: AmbientState, scheduledAt: number) => {
      const dur = state.until - scheduledAt;
      if (state.trip) {
        sawTrip = true;
        expect(dur).toBeGreaterThanOrEqual(6000);
        expect(dur).toBeLessThanOrEqual(14000);
        expect(state.activity).toBe(state.trip === 'coffee' ? 'coffee' : 'lookaround');
      } else {
        expect(dur).toBeGreaterThanOrEqual(1000);
        expect(dur).toBeLessThanOrEqual(5000);
      }
    };
    for (const agent of agents) check(states.get(agent.id)!, now);
    for (let i = 0; i < 150; i += 1) {
      const prev = states;
      now = Math.min(...Array.from(states.values(), (state) => state.until));
      states = engine.update(now, agents);
      for (const agent of agents) {
        const state = states.get(agent.id)!;
        if (state !== prev.get(agent.id)) check(state, now);
      }
    }
    expect(sawTrip).toBe(true);
  });

  it('idle agents go on trips and return home (trip null)', () => {
    const engine = createAmbientEngine({ seed: 5 });
    const agents: AmbientAgentInput[] = [{ id: 'idle', phase: 'idle', place: 'desk' }];
    let now = 0;
    let state = engine.update(now, agents).get('idle')!;
    let tripStart: { target: string; until: number } | null = null;
    const targets = new Set<string>();

    for (let i = 0; i < 200; i += 1) {
      if (state.trip) {
        targets.add(state.trip);
        expect(['coffee', 'lounge', 'reception']).toContain(state.trip);
        tripStart = { target: state.trip, until: state.until };
      } else if (tripStart) {
        // returned: next activity is at home and not immediately another trip
        expect(state.activity).not.toBe('typing');
        expect(state.until).toBeGreaterThan(now);
        tripStart = null;
      }
      now = state.until;
      const prev = state;
      state = engine.update(now, agents).get('idle')!;
      if (prev.trip) {
        expect(state.trip).toBeNull();
      }
    }
    expect(targets.size).toBeGreaterThan(0);
    expect(tripStart).toBeNull();
  });

  it('idle at cafe drinks coffee and never trips', () => {
    const history = runTimeline(21, ['idle'], () => 'cafe', 60);
    const states = history.get('idle-0')!;
    expect(states.some((state) => state.activity === 'coffee')).toBe(true);
    expect(states.every((state) => state.trip === null)).toBe(true);
    expect(states.every((state) => state.activity !== 'typing')).toBe(true);
  });

  it('pairs idle agents in the same place into short chat windows (max 2)', () => {
    let found = false;
    for (let seed = 1; seed <= 40 && !found; seed += 1) {
      const engine = createAmbientEngine({ seed });
      const agents: AmbientAgentInput[] = [
        { id: 'a', phase: 'idle', place: 'lounge' },
        { id: 'b', phase: 'idle', place: 'lounge' },
        { id: 'c', phase: 'idle', place: 'desk' },
      ];
      let now = 0;
      let states = engine.update(now, agents);
      for (let i = 0; i < 120; i += 1) {
        const a = states.get('a')!;
        const b = states.get('b')!;
        const c = states.get('c')!;
        if (a.activity === 'chat' || b.activity === 'chat') {
          // chat is always paired, same until, no trip, at the same place
          expect(a.activity).toBe('chat');
          expect(b.activity).toBe('chat');
          expect(a.until).toBe(b.until);
          expect(a.trip).toBeNull();
          expect(b.trip).toBeNull();
          expect(a.until - now).toBeGreaterThanOrEqual(3000);
          expect(a.until - now).toBeLessThanOrEqual(5000);
          found = true;
        }
        // lone agent in another place never chats
        expect(c.activity).not.toBe('chat');
        const next = Math.min(a.until, b.until, c.until);
        now = next;
        states = engine.update(now, agents);
      }
    }
    expect(found).toBe(true);
  });

  it('agents in different places do not chat', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const engine = createAmbientEngine({ seed });
      const agents: AmbientAgentInput[] = [
        { id: 'a', phase: 'idle', place: 'lounge' },
        { id: 'b', phase: 'idle', place: 'reception' },
        { id: 'c', phase: 'idle', place: 'desk' },
      ];
      let now = 0;
      let states = engine.update(now, agents);
      for (let i = 0; i < 50; i += 1) {
        for (const state of states.values()) {
          expect(state.activity).not.toBe('chat');
        }
        now = Math.min(...Array.from(states.values(), (state) => state.until));
        states = engine.update(now, agents);
      }
    }
  });

  it('supports reduced motion via setEnabled(false) and resumes when re-enabled', () => {
    const engine = createAmbientEngine({ seed: 11 });
    const agents: AmbientAgentInput[] = [
      { id: 'work', phase: 'working', place: 'desk' },
      { id: 'idle', phase: 'idle', place: 'desk' },
      { id: 'cafe', phase: 'idle', place: 'cafe' },
      { id: 'stop', phase: 'stopped', place: 'lounge' },
      { id: 'meet', phase: 'meeting', place: 'meeting' },
    ];
    let now = 0;
    let states = engine.update(now, agents);

    // advance until at least one trip/coffee exists, then disable
    for (let i = 0; i < 20; i += 1) {
      if (Array.from(states.values()).some((s) => s.trip !== null || s.activity === 'coffee')) {
        break;
      }
      now = Math.min(...Array.from(states.values(), (state) => state.until));
      states = engine.update(now, agents);
    }

    engine.setEnabled(false);
    states = engine.update(now, agents);
    let workTyping = 0;
    for (let i = 0; i < 100; i += 1) {
      for (const [id, state] of states) {
        expect(state.trip).toBeNull();
        expect(REDUCED_SAFE.has(state.activity)).toBe(true);
        expect(state.activity).not.toBe('coffee');
        expect(state.activity).not.toBe('chat');
        expect(state.activity).not.toBe('stretch');
        expect(state.until).toBeGreaterThan(now);
        if (id === 'work') {
          expect(['typing', 'thinking', 'lookaround']).toContain(state.activity);
          if (state.activity === 'typing') workTyping += 1;
        }
      }
      now = Math.min(...Array.from(states.values(), (state) => state.until));
      states = engine.update(now, agents);
    }
    expect(workTyping).toBeGreaterThan(40);

    // re-enable: normal behavior (coffee/trips/stretch) comes back
    engine.setEnabled(true);
    let sawVariety = false;
    for (let i = 0; i < 160; i += 1) {
      now = Math.min(...Array.from(states.values(), (state) => state.until));
      states = engine.update(now, agents);
      const activities = Array.from(states.values(), (s) => s.activity);
      if (
        activities.includes('coffee') ||
        activities.includes('stretch') ||
        Array.from(states.values()).some((s) => s.trip !== null)
      ) {
        sawVariety = true;
        break;
      }
    }
    expect(sawVariety).toBe(true);
  });

  it('starts disabled when enabled:false and stays reduced until re-enabled', () => {
    const engine = createAmbientEngine({ seed: 3, enabled: false });
    const agents: AmbientAgentInput[] = [
      { id: 'a', phase: 'working', place: 'desk' },
      { id: 'b', phase: 'idle', place: 'cafe' },
    ];
    let now = 0;
    let states = engine.update(now, agents);
    for (let i = 0; i < 40; i += 1) {
      for (const state of states.values()) {
        expect(state.trip).toBeNull();
        expect(REDUCED_SAFE.has(state.activity)).toBe(true);
      }
      now = Math.min(...Array.from(states.values(), (state) => state.until));
      states = engine.update(now, agents);
    }
  });

  it('discards removed agents and does not disturb existing ones when new agents enter', () => {
    const engine = createAmbientEngine({ seed: 77 });
    const first: AmbientAgentInput[] = [
      { id: 'a', phase: 'working', place: 'desk' },
      { id: 'b', phase: 'idle', place: 'lounge' },
      { id: 'c', phase: 'blocked', place: 'desk' },
    ];
    const s1 = engine.update(1000, first);
    expect(s1.size).toBe(3);

    // New agent entering mid-cycle does not change existing states.
    const withNew = [...first, { id: 'd', phase: 'meeting', place: 'meeting' } as AmbientAgentInput];
    const s2 = engine.update(1100, withNew);
    for (const existing of first) {
      expect(s2.get(existing.id)).toEqual(s1.get(existing.id));
    }
    expect(s2.has('d')).toBe(true);

    // Remove agents: states are dropped and never returned again.
    const s3 = engine.update(1200, [first[0]]);
    expect(Array.from(s3.keys())).toEqual(['a']);
    expect(engine.get('b')).toBeUndefined();
    expect(engine.get('c')).toBeUndefined();
    expect(engine.get('d')).toBeUndefined();

    // Repeated churn does not retain removed ids.
    for (let i = 0; i < 50; i += 1) {
      engine.update(2000 + i, [{ id: `temp-${i}`, phase: 'idle', place: 'cafe' }]);
      expect(engine.get(`temp-${i - 1}`)).toBeUndefined();
    }
    expect(engine.get('a')).toBeUndefined();
  });

  it('keeps state stable between updates and returns immutable snapshots', () => {
    const engine = createAmbientEngine({ seed: 8 });
    const agents: AmbientAgentInput[] = [
      { id: 'a', phase: 'working', place: 'desk' },
      { id: 'b', phase: 'idle', place: 'desk' },
    ];
    const snapshotInput = JSON.stringify(agents);
    const first = engine.update(5000, agents);
    const second = engine.update(5016, agents);
    const third = engine.update(5032, agents);

    for (const agent of agents) {
      expect(second.get(agent.id)).toEqual(first.get(agent.id));
      expect(third.get(agent.id)).toEqual(first.get(agent.id));
      expect(Object.isFrozen(first.get(agent.id))).toBe(true);
    }
    expect(second).not.toBe(first);
    expect(JSON.stringify(agents)).toBe(snapshotInput);

    // Advancing to until produces a new state with until > now, without mutating old map.
    const oldState = first.get('a')!;
    const oldCopy = { ...oldState };
    const later = engine.update(oldState.until, agents);
    expect(later.get('a')!.until).toBeGreaterThan(oldState.until);
    expect(oldState).toEqual(oldCopy);
    expect(first.get('a')).toBe(oldState);
  });

  it('reset clears all agents and makes the seed reproducible again', () => {
    const engine = createAmbientEngine({ seed: 55 });
    const agents: AmbientAgentInput[] = [
      { id: 'a', phase: 'idle', place: 'desk' },
      { id: 'b', phase: 'working', place: 'desk' },
    ];
    const timeline1: AmbientState[][] = [];
    let now = 0;
    let states = engine.update(now, agents);
    timeline1.push([states.get('a')!, states.get('b')!]);
    for (let i = 0; i < 20; i += 1) {
      now = Math.min(states.get('a')!.until, states.get('b')!.until);
      states = engine.update(now, agents);
      timeline1.push([states.get('a')!, states.get('b')!]);
    }
    engine.reset();
    expect(engine.get('a')).toBeUndefined();
    const states2 = engine.update(0, agents);
    expect([states2.get('a')!, states2.get('b')!]).toEqual(timeline1[0]);
  });
});
