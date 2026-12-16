import type { OfficePhase } from '../../shared/types';

export type AmbientActivity = 'typing' | 'thinking' | 'stretch' | 'coffee' | 'chat' | 'lookaround';
export type AmbientTripTarget = 'coffee' | 'lounge' | 'reception';
export type AmbientPlace = 'desk' | 'meeting' | 'lounge' | 'cafe' | 'reception' | 'overflow' | null;

export interface AmbientAgentInput {
  id: string;
  phase: OfficePhase;
  place: AmbientPlace;
}

export interface AmbientState {
  agentId: string;
  activity: AmbientActivity;
  /** timestamp (ms) em que a atividade atual termina */
  until: number;
  /** destino da breve saída, ou null se fica onde está */
  trip: AmbientTripTarget | null;
}

export interface AmbientEngine {
  /** Atualiza e devolve o mapa de estados atuais dos agentes informados. */
  update(nowMs: number, agents: readonly AmbientAgentInput[]): ReadonlyMap<string, AmbientState>;
  get(id: string): AmbientState | undefined;
  /** false = reduced motion: sem passeios/gestos aleatórios; só typing/thinking/lookaround discretos */
  setEnabled(enabled: boolean): void;
  reset(): void;
}

const TRIP_TARGETS: readonly AmbientTripTarget[] = ['coffee', 'lounge', 'reception'];

const TRIP_PLACES: ReadonlySet<AmbientPlace> = new Set<AmbientPlace>([
  'desk',
  'overflow',
  'lounge',
  'reception',
]);

const CHAT_PLACES: ReadonlySet<AmbientPlace> = new Set<AmbientPlace>([
  'desk',
  'overflow',
  'lounge',
  'reception',
]);

function isActive(bytes: AmbientActivity, enabled: boolean): boolean {
  if (bytes === 'typing') return true;
  if (bytes === 'thinking' || bytes === 'lookaround') return true;
  return enabled && bytes === 'stretch';
}

interface InternalAgent {
  state: AmbientState;
  cycle: number;
  /** true quando o último ciclo foi um trip e o próximo deve ficar no local */
  afterTrip: boolean;
}

/** Hash determinístico (FNV-1a de 32 bits) sobre uma chave textual. */
function hashKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Gerador determinístico mulberry32 a partir de uma semente numérica. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function duration(rng: () => number, minSec: number, maxSec: number): number {
  return Math.round((minSec + (maxSec - minSec) * rng()) * 1000);
}

function freezeState(state: AmbientState): AmbientState {
  return Object.freeze(state);
}

function isValidState(
  input: AmbientAgentInput,
  state: AmbientState,
  enabled: boolean,
): boolean {
  const { phase, place } = input;
  const activity = state.activity;

  if (state.trip !== null) {
    if (!enabled) return false;
    if (phase !== 'idle') return false;
    if (!TRIP_PLACES.has(place)) return false;
    if (activity === 'coffee') return state.trip === 'coffee';
    return activity === 'lookaround';
  }

  if (phase === 'working' || phase === 'ready') {
    return isActive(activity, enabled);
  }
  if (phase === 'blocked' || phase === 'restarting' || phase === 'meeting') {
    return activity === 'thinking' || activity === 'lookaround';
  }
  // idle / stopped
  if (activity === 'typing') return false;
  if (activity === 'chat') {
    return enabled && phase === 'idle' && CHAT_PLACES.has(place);
  }
  if (activity === 'coffee') {
    return enabled && phase === 'idle' && place === 'cafe';
  }
  if (activity === 'stretch') {
    return enabled && (phase === 'idle' || phase === 'stopped');
  }
  // thinking / lookaround
  if (phase === 'idle' && activity === 'thinking') return true;
  return phase === 'stopped' || activity === 'lookaround';
}

function pickTripTarget(place: AmbientPlace, rng: () => number): AmbientTripTarget {
  const candidates = TRIP_TARGETS.filter((target) => {
    if (place === 'lounge' && target === 'lounge') return false;
    if (place === 'reception' && target === 'reception') return false;
    return true;
  });
  const index = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
  return candidates[index];
}

interface Choice {
  activity: AmbientActivity;
  trip: AmbientTripTarget | null;
  durationMs: number;
}

function chooseNext(
  input: AmbientAgentInput,
  internal: InternalAgent,
  enabled: boolean,
  rng: () => number,
): Choice {
  const { phase, place } = input;
  const afterTrip = internal.afterTrip;

  if (phase === 'working' || phase === 'ready') {
    const roll = rng();
    if (roll < 0.68) return { activity: 'typing', trip: null, durationMs: duration(rng, 2.2, 4.8) };
    if (roll < 0.8) return { activity: 'thinking', trip: null, durationMs: duration(rng, 1.2, 3) };
    if (roll < 0.9 || !enabled) {
      return { activity: 'lookaround', trip: null, durationMs: duration(rng, 1.2, 3) };
    }
    return { activity: 'stretch', trip: null, durationMs: duration(rng, 1.4, 3) };
  }

  if (phase === 'blocked' || phase === 'restarting' || phase === 'meeting') {
    const activity: AmbientActivity = rng() < 0.55 ? 'thinking' : 'lookaround';
    return { activity, trip: null, durationMs: duration(rng, 1.5, 3.8) };
  }

  if (phase === 'stopped') {
    if (!enabled) {
      const activity: AmbientActivity = rng() < 0.5 ? 'thinking' : 'lookaround';
      return { activity, trip: null, durationMs: duration(rng, 1.8, 3.6) };
    }
    const roll = rng();
    const activity: AmbientActivity = roll < 0.6 ? 'lookaround' : 'stretch';
    return { activity, trip: null, durationMs: duration(rng, 1.8, 4) };
  }

  // idle
  if (!enabled) {
    const activity: AmbientActivity = rng() < 0.5 ? 'thinking' : 'lookaround';
    return { activity, trip: null, durationMs: duration(rng, 1.8, 3.6) };
  }

  if (place === 'cafe') {
    const roll = rng();
    if (roll < 0.65) return { activity: 'coffee', trip: null, durationMs: duration(rng, 2, 4.2) };
    if (roll < 0.85) return { activity: 'lookaround', trip: null, durationMs: duration(rng, 1.5, 3.2) };
    return { activity: 'stretch', trip: null, durationMs: duration(rng, 1.5, 3.2) };
  }

  if (TRIP_PLACES.has(place) && !afterTrip && rng() < 0.4) {
    const target = pickTripTarget(place, rng);
    return {
      activity: target === 'coffee' ? 'coffee' : 'lookaround',
      trip: target,
      durationMs: duration(rng, 6, 14),
    };
  }

  const roll = rng();
  if (roll < 0.45) return { activity: 'lookaround', trip: null, durationMs: duration(rng, 1.5, 3.8) };
  if (roll < 0.75) return { activity: 'stretch', trip: null, durationMs: duration(rng, 1.5, 3.4) };
  return { activity: 'thinking', trip: null, durationMs: duration(rng, 1.5, 3.2) };
}

export function createAmbientEngine(options?: { seed?: number; enabled?: boolean }): AmbientEngine {
  const seed = options?.seed ?? 1;
  let enabled = options?.enabled ?? true;
  let agents = new Map<string, InternalAgent>();

  function rngFor(id: string, cycle: number, salt: string): () => number {
    return makeRng(hashKey(`${seed}|${id}|${cycle}|${salt}`));
  }

  function schedule(
    input: AmbientAgentInput,
    internal: InternalAgent | undefined,
    nowMs: number,
  ): InternalAgent {
    const cycle = (internal?.cycle ?? -1) + 1;
    const rng = rngFor(input.id, cycle, 'activity');
    const base: InternalAgent =
      internal ?? { state: freezeState({ agentId: input.id, activity: 'lookaround', until: nowMs, trip: null }), cycle: -1, afterTrip: false };
    const choice = chooseNext(input, base, enabled, rng);
    const state = freezeState({
      agentId: input.id,
      activity: choice.activity,
      until: nowMs + choice.durationMs,
      trip: choice.trip,
    });
    return {
      state,
      cycle,
      afterTrip: choice.trip !== null,
    };
  }

  function update(
    nowMs: number,
    inputs: readonly AmbientAgentInput[],
  ): ReadonlyMap<string, AmbientState> {
    // Sanidade: ignora ids vazios e duplicados, sempre preservando a primeira entrada.
    const unique: AmbientAgentInput[] = [];
    const seen = new Set<string>();
    for (const raw of inputs) {
      if (!raw) continue;
      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      unique.push(raw.id === id ? raw : { ...raw, id });
    }

    // Descarta agentes removidos para a memória não crescer indefinidamente.
    for (const id of Array.from(agents.keys())) {
      if (!seen.has(id)) agents.delete(id);
    }

    const due: AmbientAgentInput[] = [];
    for (const input of unique) {
      const internal = agents.get(input.id);
      if (
        !internal ||
        nowMs >= internal.state.until ||
        !isValidState(input, internal.state, enabled)
      ) {
        due.push(input);
      }
    }

    const dueSet = new Set(due.map((agent) => agent.id));
    const consumed = new Set<string>();

    // Chat pareado: apenas agentes idle disponíveis no mesmo local, pares por ordem de id.
    if (enabled) {
      const byPlace = new Map<AmbientPlace, AmbientAgentInput[]>();
      for (const input of due) {
        if (input.phase !== 'idle') continue;
        if (!CHAT_PLACES.has(input.place)) continue;
        const list = byPlace.get(input.place) ?? [];
        list.push(input);
        byPlace.set(input.place, list);
      }
      const chatAssignments: Array<{ a: AmbientAgentInput; b: AmbientAgentInput }> = [];
      for (const [place, list] of byPlace) {
        const sorted = [...list].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
        for (let i = 0; i + 1 < sorted.length; i += 2) {
          const a = sorted[i];
          const b = sorted[i + 1];
          const cycleA = agents.get(a.id)?.cycle ?? -1;
          const cycleB = agents.get(b.id)?.cycle ?? -1;
          const rng = makeRng(
            hashKey(`${seed}|chat|${place}|${a.id}|${b.id}|${cycleA}|${cycleB}`),
          );
          if (rng() < 0.5) chatAssignments.push({ a, b });
        }
      }
      for (const { a, b } of chatAssignments) {
        const aCycle = (agents.get(a.id)?.cycle ?? -1) + 1;
        const bCycle = (agents.get(b.id)?.cycle ?? -1) + 1;
        const rng = makeRng(hashKey(`${seed}|chatdur|${a.id}|${b.id}|${aCycle}|${bCycle}`));
        const until = nowMs + duration(rng, 3, 5);
        const stateA = freezeState({ agentId: a.id, activity: 'chat', until, trip: null });
        const stateB = freezeState({ agentId: b.id, activity: 'chat', until, trip: null });
        agents.set(a.id, { state: stateA, cycle: aCycle, afterTrip: false });
        agents.set(b.id, { state: stateB, cycle: bCycle, afterTrip: false });
        consumed.add(a.id);
        consumed.add(b.id);
      }
    }

    for (const input of unique) {
      if (!dueSet.has(input.id) || consumed.has(input.id)) continue;
      agents.set(input.id, schedule(input, agents.get(input.id), nowMs));
    }

    const result = new Map<string, AmbientState>();
    for (const input of unique) {
      const internal = agents.get(input.id);
      if (internal) result.set(input.id, internal.state);
    }
    return result;
  }

  return {
    update,
    get(id: string): AmbientState | undefined {
      return agents.get(id)?.state;
    },
    setEnabled(next: boolean): void {
      enabled = next;
    },
    reset(): void {
      agents = new Map<string, InternalAgent>();
      enabled = options?.enabled ?? true;
    },
  };
}
