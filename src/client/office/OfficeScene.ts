/**
 * Cena PixiJS do escritório: backdrop, móveis, monitores dinâmicos, painéis de
 * vidro, agentes (com pathfinding, animação e balões), câmera (pan/zoom/fit),
 * seleção e follow. Toda a lógica de estado vive aqui; o React só monta e
 * repassa props.
 */
import { Application, Container, Sprite, Texture, type Ticker } from 'pixi.js';
import { resolveBehavior, type ActionKind, type Behavior, type BubbleKind } from '../../domain/behavior';
import type { AgentSnapshot, OfficePhase, SourceId } from '../../shared/types';
import {
  CAFE_SPOTS,
  DESK_OVERFLOW_SPOTS,
  DESKS,
  LOUNGE_POOL,
  LOUNGE_SPOTS,
  MEETING_SPOTS,
  WORLD_H,
  WORLD_W,
  allocateDesks,
  findPath,
  nearestWalkable,
  project,
  tileCenter,
  type Facing,
  type Point,
  type Spot,
} from './layout';
import {
  buildAvatarSheet,
  buildAvatarSpec,
  buildBubbleTextures,
  buildChatBubbleTextures,
  buildFurnitureSet,
  buildGlassPieces,
  buildMonitorTextures,
  buildNameTagTexture,
  buildShadowTexture,
  type AvatarSheet,
  type AvatarSpec,
  type BubbleTextures,
  type ChatBubbleTextures,
  type CharAnimKey,
  type CharView,
  type FurniturePiece,
  type GlassPiece,
  type MonitorState,
  type MonitorTextures,
  type NameTagTexture,
} from './sprites';
import { PixelPen, createCanvas, hashString, textureFromCanvas } from './pixel';
import { buildBackdrop, buildLabelLayer } from './backdrop';
import { createDefaultOfficeConfig, type OfficeConfig } from '../../shared/officeConfig';
import {
  createAmbientEngine,
  type AmbientActivity,
  type AmbientAgentInput,
  type AmbientPlace,
  type AmbientState,
  type AmbientTripTarget,
} from './ambient';
import {
  agentHueKey,
  backdropKey,
  furnitureKey,
  furnitureOptionsFromConfig,
  getThemePalette,
  labelKey,
  resolveAgentHue,
  resolveAgentName,
} from './visualConfig';

/* ------------------------------------------------------------------ */
/* Constantes                                                          */
/* ------------------------------------------------------------------ */

/** Permite o enquadramento completo em telas estreitas (ex.: celular ~390 px). */
const MIN_ZOOM = 0.42;
const MAX_ZOOM = 4.0;
/** Retângulo de conteúdo do diorama usado no enquadramento inicial. */
const FIT = { x: 38, y: 24, w: 788, h: 462 };
const ENTRY_TILE: [number, number] = [25, 19];
const DESK_STORAGE_KEY = 'escritorio-virtual:desks:v3';
/** ~3,9 tiles/s: entrada → mesa em 6–10 s e mesa → reunião em 5–9 s. */
const WALK_SPEED = 3.9;
const SETTLE_TIME = 0.24;
const DEPTH_SCALE = 1000;
/** Teto do delta por quadro: mantém a simulação em dia mesmo com FPS muito baixo. */
const MAX_FRAME_DT = 0.2;
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Ordem de preferência dos spots de lounge/copa (alterna sofá e café). */
const LOUNGE_ORDER = [0, 6, 1, 2, 7, 3, 4, 5];
const LOUNGE_OVERFLOW: Spot[] = [
  { id: 'lounge-extra-0', group: 'lounge', seat: { gx: 3.5, gy: 18.45 }, stand: [3, 18], facing: 'front', sit: false },
  { id: 'lounge-extra-1', group: 'lounge', seat: { gx: 6.5, gy: 16.5 }, stand: [6, 16], facing: 'left', sit: false },
  { id: 'lounge-extra-2', group: 'lounge', seat: { gx: 5.5, gy: 13.5 }, stand: [5, 13], facing: 'front', sit: false },
  { id: 'lounge-extra-3', group: 'lounge', seat: { gx: 11.5, gy: 16.5 }, stand: [11, 16], facing: 'left', sit: false },
];
const MEETING_OVERFLOW: Spot[] = [
  { id: 'meeting-extra-0', group: 'meeting', seat: { gx: 22.6, gy: 7.6 }, stand: [22, 7], facing: 'back', sit: false },
  { id: 'meeting-extra-1', group: 'meeting', seat: { gx: 24.4, gy: 7.6 }, stand: [24, 7], facing: 'back', sit: false },
];

/** Semente fixa do motor ambiente (camada visual determinística). */
const AMBIENT_SEED = 0x0a3b1e;

/** Spots de apoio da copa/recepção usados só em passeios ambientes. */
const CAFE_TRIP_SPOTS: Spot[] = [
  ...CAFE_SPOTS,
  { id: 'ambient-cafe-0', group: 'cafe', seat: { gx: 12.5, gy: 14.5 }, stand: [12, 14], facing: 'right', sit: false },
  { id: 'ambient-cafe-1', group: 'cafe', seat: { gx: 17.5, gy: 13.5 }, stand: [17, 13], facing: 'left', sit: false },
];
const LOUNGE_TRIP_SPOTS: Spot[] = [...LOUNGE_SPOTS, ...LOUNGE_OVERFLOW];
const RECEPTION_TRIP_SPOTS: Spot[] = [
  { id: 'ambient-reception-0', group: 'lounge', seat: { gx: 24.5, gy: 18.5 }, stand: [24, 18], facing: 'front', sit: false },
  { id: 'ambient-reception-1', group: 'lounge', seat: { gx: 24.5, gy: 16.5 }, stand: [24, 16], facing: 'front', sit: false },
];

interface AmbientTrip {
  target: AmbientTripTarget;
  destSpot: Spot;
  stage: 'outbound' | 'staying';
}

type EntityMode = 'hidden' | 'walking' | 'settling' | 'arrived' | 'fading';

interface RoomAssignment {
  place: 'meeting' | 'lounge';
  idx: number;
}

interface AgentEntity {
  id: string;
  data: AgentSnapshot;
  behavior: Behavior;
  appliedHue: number;
  spec: AvatarSpec;
  sheet: AvatarSheet;
  root: Container;
  ring: Sprite;
  shadow: Sprite;
  sprite: Sprite;
  bubble: Sprite;
  nameTag: Sprite;
  pos: Point;
  mode: EntityMode;
  path: Point[];
  pathIndex: number;
  spot: Spot | null;
  targetKey: string;
  action: ActionKind;
  bubbleKind: BubbleKind | null;
  sharedRank: number;
  facing: Facing;
  animKey: CharAnimKey;
  animFrame: number;
  flipX: boolean;
  speed: number;
  walkClock: number;
  settleT: number;
  settleFrom: Point;
  alpha: number;
  targetAlpha: number;
  phase: number;
  deskIndex: number | null;
  bubbleFrame: number;
  depth: number;
  /** Spot real da atribuição (mesa/overflow/reunião/lounge). */
  baseSpot: Spot | null;
  /** Último estado do motor ambiente (camada pura visual). */
  ambientState: AmbientState | null;
  /** Passeio ambiente em andamento (ida/estada); volta ao baseSpot ao cancelar. */
  ambientTrip: AmbientTrip | null;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function depthZ(depth: number): number {
  return depth * DEPTH_SCALE;
}

function easeOutCubic(t: number): number {
  const k = 1 - clamp(t, 0, 1);
  return 1 - k * k * k;
}

function phaseToMonitor(phase: OfficePhase): MonitorState {
  switch (phase) {
    case 'working':
      return 'working';
    case 'ready':
      return 'ready';
    case 'blocked':
      return 'blocked';
    default:
      return 'off';
  }
}

/** Ajuste de profundidade para agentes sentados em móveis largos. */
function sitDepthBias(spot: Spot): number {
  if (spot.group === 'desk') return 0.3;
  if (spot.group === 'cafe') return 0.45;
  if (spot.id === 'sofa-0') return 0.35;
  if (spot.id === 'meeting-6') return 3.0;
  return 0;
}

/**
 * Deslocamento lateral (em pixels lógicos) de quem divide um spot com outro
 * agente (ex.: transbordo de reunião/lounge). ±11 px mantém sprites e balões
 * separados sem parecer que estão no mesmo pixel. Mesas não compartilham PC.
 */
function sharedOffset(rank: number): { x: number; y: number } {
  if (rank <= 0) return { x: 0, y: 0 };
  const mag = 11 + 5 * Math.floor((rank - 1) / 2);
  return { x: rank % 2 === 1 ? mag : -mag, y: 1 };
}

function facingFromDelta(dx: number, dy: number): Facing {
  // Grade: +gx desce à direita (frente), -gx sobe à esquerda (costas),
  // +gy desce à esquerda, -gy sobe à direita.
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'front' : 'back';
  return dy >= 0 ? 'left' : 'right';
}

function viewForFacing(facing: Facing): { view: CharView; flip: boolean } {
  if (facing === 'front') return { view: 'front', flip: false };
  if (facing === 'back') return { view: 'back', flip: false };
  if (facing === 'left') return { view: 'left', flip: false };
  return { view: 'left', flip: true };
}

function buildRingTexture(): Texture {
  const { canvas, ctx } = createCanvas(36, 22);
  const pen = new PixelPen(ctx, 36, 22);
  pen.ellipse(18, 11, 17, 9, 'rgba(253,224,71,0.14)');
  pen.ellipse(18, 11, 14, 7.2, 'rgba(253,224,71,0.95)');
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  pen.ellipse(18, 11, 12.2, 5.8, '#000000');
  ctx.restore();
  pen.ellipse(18, 11, 12.2, 5.8, 'rgba(253,224,71,0.12)');
  return textureFromCanvas(canvas);
}

function loadDeskStore(): Map<string, number> {
  const map = new Map<string, number>();
  try {
    const raw = window.localStorage.getItem(DESK_STORAGE_KEY);
    if (!raw) return map;
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < DESKS.length) {
          map.set(id, value);
        }
      }
    }
  } catch {
    // localStorage indisponível ou corrompido: recomeça sem persistência.
  }
  return map;
}

function saveDeskStore(map: Map<string, number>): void {
  try {
    const obj: Record<string, number> = {};
    for (const [id, idx] of map) obj[id] = idx;
    window.localStorage.setItem(DESK_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignora falhas de quota / modo privado.
  }
}

export interface OfficeSceneOptions {
  onSelectAgent: (id: string | null) => void;
}

/* ------------------------------------------------------------------ */
/* Cena                                                                */
/* ------------------------------------------------------------------ */

export class OfficeScene {
  private readonly host: HTMLElement;
  private readonly onSelectAgent: (id: string | null) => void;

  private app: Application | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private view: Container | null = null;
  private world: Container | null = null;

  private ready = false;
  private destroyed = false;
  private vw = 1;
  private vh = 1;

  // Configuração visual atual e chaves para reconstrução seletiva.
  private config: OfficeConfig = createDefaultOfficeConfig();
  private appliedBackdropKey = '';
  private appliedLabelKey = '';
  private appliedFurnitureKey = '';
  private appliedHueKey = '';

  // Texturas compartilhadas.
  private backdropTexture: Texture | null = null;
  private labelTexture: Texture | null = null;
  private backdropSprite: Sprite | null = null;
  private labelSprite: Sprite | null = null;
  private furniture: FurniturePiece[] = [];
  private furnitureSprites: Sprite[] = [];
  private glass: GlassPiece[] = [];
  private monitors: Map<Facing, MonitorTextures> | null = null;
  private bubbles: BubbleTextures | null = null;
  private chatBubbles: ChatBubbleTextures | null = null;
  private shadowTex: Texture | null = null;
  private ringTex: Texture | null = null;
  private nameTags = new Map<string, NameTagTexture>();
  private monitorSprites: Array<{
    sprite: Sprite;
    deskIndex: number;
    facing: Facing;
    state: MonitorState;
    frame: number;
  }> = [];

  // Motor ambiente (atividade no posto + passeios de idle).
  private readonly ambientEngine = createAmbientEngine({ seed: AMBIENT_SEED, enabled: true });
  private ambientClockMs = 0;

  // Estado dos agentes.
  private entities = new Map<string, AgentEntity>();
  private latestAgents: AgentSnapshot[] = [];
  private knownIds = new Set<string>();
  private deskAssignments = new Map<string, number>();
  private roomAssignments = new Map<string, RoomAssignment>();
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private followSelected = false;
  private sourceId: SourceId | null = null;

  // Câmera.
  private cam = { cx: FIT.x + FIT.w / 2, cy: FIT.y + FIT.h / 2, zoom: 1 };
  private userAdjusted = false;

  // Ponteiros.
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: {
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null = null;
  private pinch: { dist: number; zoom: number; midX: number; midY: number } | null = null;
  private lastTap: { time: number; x: number; y: number } | null = null;

  private time = 0;
  private resizeObserver: ResizeObserver | null = null;
  private windowResizeHandler: (() => void) | null = null;
  /** Preferência do usuário por menos movimento (animações decorativas pausadas). */
  private reduceMotion = false;
  private motionQuery: MediaQueryList | null = null;
  private readonly onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reduceMotion = event.matches;
    this.ambientEngine.setEnabled(!this.reduceMotion);
    if (this.reduceMotion) this.cancelAllAmbientTrips();
  };

  constructor(host: HTMLElement, options: OfficeSceneOptions) {
    this.host = host;
    this.onSelectAgent = options.onSelectAgent;
    this.deskAssignments = loadDeskStore();
  }

  /* ----------------------------- Init ----------------------------- */

  async init(): Promise<void> {
    const rect = this.host.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || this.host.clientWidth || window.innerWidth || 1280));
    const height = Math.max(1, Math.round(rect.height || this.host.clientHeight || window.innerHeight || 720));
    this.vw = width;
    this.vh = height;

    // Garante que a fonte Silkscreen esteja disponível antes de rasterizar textos.
    try {
      if (document.fonts && typeof document.fonts.load === 'function') {
        await Promise.all([
          document.fonts.load('400 8px Silkscreen', 'RECEPÇÃO REUNIÃO COPA'),
          document.fonts.load('700 8px Silkscreen', 'RECEPÇÃO REUNIÃO COPA'),
        ]);
      }
    } catch {
      // Fallback para monospace.
    }
    if (this.destroyed) return;

    const app = new Application();
    this.app = app;
    await app.init({
      width,
      height,
      backgroundAlpha: 0,
      antialias: false,
      resolution: Math.min(3, window.devicePixelRatio || 1),
      autoDensity: true,
      roundPixels: true,
      preference: 'webgl',
      powerPreference: 'high-performance',
      hello: false,
    });
    if (this.destroyed) {
      try {
        app.destroy(true, { children: true });
      } catch {
        // ignora
      }
      this.app = null;
      return;
    }

    const canvas = app.canvas;
    this.canvas = canvas;
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';
    canvas.style.imageRendering = 'pixelated';
    canvas.style.filter = 'drop-shadow(0 18px 30px rgba(0,0,0,.45))';
    this.host.appendChild(canvas);

    this.buildStage(app);
    this.attachListeners(canvas);

    this.ready = true;
    this.fitView();
    this.reconcile();
    app.ticker.add(this.tick);
  }

  private buildStage(app: Application): void {
    const view = new Container();
    const world = new Container();
    world.sortableChildren = true;
    view.addChild(world);
    app.stage.addChild(view);
    this.view = view;
    this.world = world;

    // Backdrop.
    this.backdropTexture = textureFromCanvas(buildBackdrop(this.config));
    this.appliedBackdropKey = backdropKey(this.config);
    const backdrop = new Sprite(this.backdropTexture);
    backdrop.position.set(0, 0);
    backdrop.zIndex = -1_000_000;
    world.addChild(backdrop);
    this.backdropSprite = backdrop;

    // Letreiros das salas: camada estática sempre acima de móveis/vidro.
    this.labelTexture = textureFromCanvas(buildLabelLayer(this.config));
    this.appliedLabelKey = labelKey(this.config);
    const labels = new Sprite(this.labelTexture);
    labels.position.set(0, 0);
    labels.zIndex = depthZ(46);
    world.addChild(labels);
    this.labelSprite = labels;

    // Móveis (tinta e peças conforme tema/decoração).
    this.furniture = buildFurnitureSet(furnitureOptionsFromConfig(this.config));
    this.appliedFurnitureKey = furnitureKey(this.config);
    const tint = getThemePalette(this.config.appearance.theme).tint;
    for (const piece of this.furniture) {
      const sprite = new Sprite(piece.sprite.texture);
      sprite.anchor.set(piece.sprite.anchorX / piece.sprite.canvas.width, piece.sprite.anchorY / piece.sprite.canvas.height);
      sprite.position.set(piece.x, piece.y);
      sprite.zIndex = depthZ(piece.depth + (piece.bias ?? 0));
      sprite.tint = tint;
      world.addChild(sprite);
      this.furnitureSprites.push(sprite);
    }

    // Painéis de vidro.
    this.glass = buildGlassPieces();
    for (const piece of this.glass) {
      const sprite = new Sprite(piece.sprite.texture);
      sprite.anchor.set(
        piece.sprite.anchorX / piece.sprite.canvas.width,
        piece.sprite.anchorY / piece.sprite.canvas.height,
      );
      sprite.position.set(piece.x, piece.y);
      sprite.zIndex = depthZ(piece.depth);
      world.addChild(sprite);
    }

    // Monitores dinâmicos (uma variação de textura por orientação de mesa).
    this.monitors = new Map();
    for (const facing of ['back', 'front', 'left', 'right'] as Facing[]) {
      this.monitors.set(facing, buildMonitorTextures(facing));
    }
    DESKS.forEach((desk, i) => {
      const mon = this.monitors!.get(desk.facing) ?? this.monitors!.get('back')!;
      const sprite = new Sprite(mon.textures.off[0]);
      const p = project(desk.monitor.gx, desk.monitor.gy);
      sprite.anchor.set(mon.anchorX / mon.width, mon.anchorY / mon.height);
      sprite.position.set(p.x, p.y);
      sprite.zIndex = depthZ(desk.dx + desk.dy + 1.55);
      world.addChild(sprite);
      this.monitorSprites.push({ sprite, deskIndex: i, facing: desk.facing, state: 'off', frame: -1 });
    });

    // Texturas diversas.
    this.bubbles = buildBubbleTextures();
    this.chatBubbles = buildChatBubbleTextures();
    this.shadowTex = buildShadowTexture().texture;
    this.ringTex = buildRingTexture();
    this.appliedHueKey = agentHueKey(this.config);
  }

  /* ------------------ Reconstrução seletiva ---------------------- */

  private rebuildBackdrop(): void {
    if (!this.world || !this.backdropSprite) return;
    const nextTexture = textureFromCanvas(buildBackdrop(this.config));
    const oldTexture = this.backdropTexture;
    this.backdropSprite.texture = nextTexture;
    this.backdropTexture = nextTexture;
    this.appliedBackdropKey = backdropKey(this.config);
    if (oldTexture) {
      try {
        oldTexture.destroy(true);
      } catch {
        // ignora
      }
    }
  }

  private rebuildLabels(): void {
    if (!this.world || !this.labelSprite) return;
    const nextTexture = textureFromCanvas(buildLabelLayer(this.config));
    const oldTexture = this.labelTexture;
    this.labelSprite.texture = nextTexture;
    this.labelTexture = nextTexture;
    this.appliedLabelKey = labelKey(this.config);
    if (oldTexture) {
      try {
        oldTexture.destroy(true);
      } catch {
        // ignora
      }
    }
  }

  private rebuildFurniture(): void {
    if (!this.world) return;
    for (const sprite of this.furnitureSprites) {
      this.world.removeChild(sprite);
      try {
        sprite.destroy({ children: true });
      } catch {
        // ignora
      }
    }
    this.furnitureSprites = [];
    for (const piece of this.furniture) {
      try {
        piece.sprite.texture.destroy(true);
      } catch {
        // ignora
      }
    }
    this.furniture = buildFurnitureSet(furnitureOptionsFromConfig(this.config));
    this.appliedFurnitureKey = furnitureKey(this.config);
    const tint = getThemePalette(this.config.appearance.theme).tint;
    for (const piece of this.furniture) {
      const sprite = new Sprite(piece.sprite.texture);
      sprite.anchor.set(piece.sprite.anchorX / piece.sprite.canvas.width, piece.sprite.anchorY / piece.sprite.canvas.height);
      sprite.position.set(piece.x, piece.y);
      sprite.zIndex = depthZ(piece.depth + (piece.bias ?? 0));
      sprite.tint = tint;
      this.world.addChild(sprite);
      this.furnitureSprites.push(sprite);
    }
  }

  /* ----------------------- Props públicos ------------------------- */

  /** Aplica uma configuração visual (tema, decoração, letreiros e overrides). */
  setConfig(config: OfficeConfig): void {
    this.config = config ?? createDefaultOfficeConfig();
    // Fora do runtime (antes do init), basta guardar: buildStage aplica tudo.
    if (!this.ready || this.destroyed) return;

    if (backdropKey(this.config) !== this.appliedBackdropKey) this.rebuildBackdrop();
    if (labelKey(this.config) !== this.appliedLabelKey) this.rebuildLabels();
    if (furnitureKey(this.config) !== this.appliedFurnitureKey) this.rebuildFurniture();
    if (agentHueKey(this.config) !== this.appliedHueKey) {
      this.appliedHueKey = agentHueKey(this.config);
      for (const entity of this.entities.values()) this.syncEntityAppearance(entity);
    }
    // Nomes/aliases podem ter mudado mesmo sem mudança de paleta.
    this.refreshNameTag(this.selectedId);
  }

  setAgents(agents: AgentSnapshot[]): void {
    this.latestAgents = Array.isArray(agents) ? agents : [];
    if (this.ready && !this.destroyed) this.reconcile();
  }

  setSelected(id: string | null): void {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.refreshNameTag(this.selectedId);
  }

  setFollow(follow: boolean): void {
    this.followSelected = follow;
  }

  setSource(sourceId: SourceId): void {
    if (this.sourceId === sourceId) return;
    this.sourceId = sourceId;
    if (!this.ready || this.destroyed) return;
    this.resetAgents();
  }

  private resetAgents(): void {
    for (const [id, entity] of [...this.entities]) {
      this.removeEntity(id, entity);
    }
    this.entities.clear();
    this.knownIds.clear();
    this.roomAssignments.clear();
    this.ambientEngine.reset();
    this.ambientEngine.setEnabled(!this.reduceMotion);
    this.ambientClockMs = 0;
    this.hoveredId = null;
    this.refreshDesks();
    if (this.canvas) this.canvas.style.cursor = 'grab';
  }

  /* ------------------------ Listeners ----------------------------- */

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    if (!this.ready) return;
    const { x, y } = this.localPoint(event.clientX, event.clientY);
    let dy = event.deltaY;
    if (event.deltaMode === 1) dy *= 32;
    else if (event.deltaMode === 2) dy *= 320;
    dy = clamp(dy, -240, 240);
    const factor = Math.exp(-dy * 0.0015);
    this.zoomAt(x, y, this.cam.zoom * factor, true);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.ready || !this.canvas) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const { x, y } = this.localPoint(event.clientX, event.clientY);
    this.pointers.set(event.pointerId, { x, y });
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Alguns navegadores podem recusar; segue sem captura.
    }
    if (this.pointers.size === 1) {
      this.drag = {
        pointerId: event.pointerId,
        startX: x,
        startY: y,
        lastX: x,
        lastY: y,
        moved: false,
      };
      this.pinch = null;
    } else if (this.pointers.size === 2) {
      this.drag = null;
      const pts = [...this.pointers.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      this.pinch = {
        dist: Math.max(1, dist),
        zoom: this.cam.zoom,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      this.canvas.style.cursor = 'grabbing';
    }
    event.preventDefault();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.ready || !this.canvas) return;
    const { x, y } = this.localPoint(event.clientX, event.clientY);
    const tracked = this.pointers.get(event.pointerId);
    if (!tracked) {
      // Hover: só atualiza cursor/plaquinha.
      if (event.pointerType === 'mouse') this.updateHover(x, y);
      return;
    }
    tracked.x = x;
    tracked.y = y;

    if (this.pointers.size >= 2 && this.pinch) {
      const pts = [...this.pointers.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const dx = midX - this.pinch.midX;
      const dy = midY - this.pinch.midY;
      if (dx !== 0 || dy !== 0) {
        this.panBy(dx, dy);
        this.pinch.midX = midX;
        this.pinch.midY = midY;
      }
      if (this.pinch.dist > 0) {
        this.zoomAt(midX, midY, this.pinch.zoom * (dist / this.pinch.dist), true);
      }
      return;
    }

    if (this.drag && this.drag.pointerId === event.pointerId) {
      const dx = x - this.drag.lastX;
      const dy = y - this.drag.lastY;
      this.drag.lastX = x;
      this.drag.lastY = y;
      if (!this.drag.moved) {
        if (Math.hypot(x - this.drag.startX, y - this.drag.startY) > 4) {
          this.drag.moved = true;
          if (this.canvas) this.canvas.style.cursor = 'grabbing';
        }
      }
      if (this.drag.moved) this.panBy(dx, dy);
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.ready) return;
    const tracked = this.pointers.get(event.pointerId);
    if (!tracked) return;
    this.pointers.delete(event.pointerId);
    const wasDrag = this.drag && this.drag.pointerId === event.pointerId ? this.drag : null;
    if (wasDrag) {
      this.drag = null;
      if (!wasDrag.moved) {
        this.handleClick(tracked.x, tracked.y, event.pointerType);
      }
    }
    if (this.pointers.size < 2) this.pinch = null;
    if (this.pointers.size === 0 && this.canvas) {
      const hovered = this.hoveredId !== null;
      this.canvas.style.cursor = hovered ? 'pointer' : 'grab';
      if (!hovered) this.updateHover(tracked.x, tracked.y);
    }
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
    if (this.drag && this.drag.pointerId === event.pointerId) this.drag = null;
    if (this.pointers.size < 2) this.pinch = null;
    if (this.pointers.size === 0 && this.canvas) this.canvas.style.cursor = 'grab';
  };

  private readonly onPointerLeave = (): void => {
    if (this.pointers.size > 0) return;
    if (this.hoveredId !== null) {
      this.hoveredId = null;
      this.refreshNameTag(null);
      if (this.canvas) this.canvas.style.cursor = 'grab';
    }
  };

  private readonly onDoubleClick = (event: MouseEvent): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    this.resetView();
  };

  private readonly onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private attachListeners(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('dblclick', this.onDoubleClick);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    canvas.style.cursor = 'grab';

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        this.handleResize(w, h);
      }
    });
    this.resizeObserver.observe(this.host);
    this.windowResizeHandler = () => {
      const rect = this.host.getBoundingClientRect();
      this.handleResize(Math.round(rect.width), Math.round(rect.height));
    };
    window.addEventListener('resize', this.windowResizeHandler);

    if (typeof window.matchMedia === 'function') {
      this.motionQuery = window.matchMedia(REDUCED_MOTION_QUERY);
      this.reduceMotion = this.motionQuery.matches;
      this.ambientEngine.setEnabled(!this.reduceMotion);
      this.motionQuery.addEventListener('change', this.onMotionPreferenceChange);
    }
  }

  private detachListeners(): void {
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('wheel', this.onWheel);
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointerMove);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerCancel);
      canvas.removeEventListener('pointerleave', this.onPointerLeave);
      canvas.removeEventListener('dblclick', this.onDoubleClick);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.windowResizeHandler) {
      window.removeEventListener('resize', this.windowResizeHandler);
      this.windowResizeHandler = null;
    }
    this.motionQuery?.removeEventListener('change', this.onMotionPreferenceChange);
    this.motionQuery = null;
  }

  private localPoint(clientX: number, clientY: number): { x: number; y: number } {
    const canvas = this.canvas;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  /* --------------------------- Câmera ----------------------------- */

  private handleResize(width: number, height: number): void {
    if (!this.ready || this.destroyed || !this.app) return;
    if (width < 2 || height < 2) return;
    if (width === this.vw && height === this.vh) return;
    this.vw = width;
    this.vh = height;
    this.app.renderer.resize(width, height);
    if (this.canvas) {
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
    }
    if (!this.userAdjusted) {
      this.fitView();
    } else {
      this.cam.zoom = clamp(this.cam.zoom, MIN_ZOOM, MAX_ZOOM);
      this.clampCamera();
      this.applyCamera();
    }
  }

  private fitView(): void {
    const pad = 12;
    const zoom = clamp(Math.min((this.vw - pad * 2) / FIT.w, (this.vh - pad * 2) / FIT.h), MIN_ZOOM, MAX_ZOOM);
    this.cam.zoom = zoom;
    this.cam.cx = FIT.x + FIT.w / 2;
    this.cam.cy = FIT.y + FIT.h / 2;
    this.clampCamera();
    this.applyCamera();
  }

  private resetView(): void {
    this.userAdjusted = false;
    this.fitView();
  }

  private clampCamera(): void {
    this.cam.cx = clamp(this.cam.cx, 0, WORLD_W);
    this.cam.cy = clamp(this.cam.cy, 0, WORLD_H);
  }

  private applyCamera(): void {
    if (!this.view) return;
    const z = this.cam.zoom;
    this.view.scale.set(z);
    this.view.position.set(Math.round(this.vw / 2 - this.cam.cx * z), Math.round(this.vh / 2 - this.cam.cy * z));
  }

  private panBy(dxScreen: number, dyScreen: number): void {
    this.cam.cx -= dxScreen / this.cam.zoom;
    this.cam.cy -= dyScreen / this.cam.zoom;
    this.clampCamera();
    this.userAdjusted = true;
    this.applyCamera();
  }

  private zoomAt(screenX: number, screenY: number, nextZoom: number, byUser: boolean): void {
    const z = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    const worldX = this.cam.cx + (screenX - this.vw / 2) / this.cam.zoom;
    const worldY = this.cam.cy + (screenY - this.vh / 2) / this.cam.zoom;
    this.cam.zoom = z;
    this.cam.cx = worldX - (screenX - this.vw / 2) / z;
    this.cam.cy = worldY - (screenY - this.vh / 2) / z;
    this.clampCamera();
    if (byUser) this.userAdjusted = true;
    this.applyCamera();
  }

  /* ---------------------- Seleção / hit-test ---------------------- */

  private screenToWorld(x: number, y: number): { x: number; y: number } {
    return {
      x: this.cam.cx + (x - this.vw / 2) / this.cam.zoom,
      y: this.cam.cy + (y - this.vh / 2) / this.cam.zoom,
    };
  }

  private hitTestAgent(screenX: number, screenY: number): AgentEntity | null {
    const w = this.screenToWorld(screenX, screenY);
    let best: AgentEntity | null = null;
    for (const e of this.entities.values()) {
      if (e.mode === 'hidden' || e.alpha < 0.35) continue;
      const rx = project(e.pos.gx, e.pos.gy).x + sharedOffset(e.sharedRank).x;
      const ry = project(e.pos.gx, e.pos.gy).y + sharedOffset(e.sharedRank).y;
      const sitting = !!e.spot?.sit && (e.mode === 'arrived' || e.mode === 'settling');
      const top = sitting ? ry - 23 : ry - 27;
      if (w.x >= rx - 8 && w.x <= rx + 8 && w.y >= top && w.y <= ry + 3) {
        if (!best || e.root.zIndex > best.root.zIndex) best = e;
      }
    }
    return best;
  }

  private updateHover(screenX: number, screenY: number): void {
    const hit = this.hitTestAgent(screenX, screenY);
    const id = hit ? hit.id : null;
    if (id !== this.hoveredId) {
      this.hoveredId = id;
      this.refreshNameTag(this.selectedId);
    }
    if (this.canvas) this.canvas.style.cursor = id ? 'pointer' : 'grab';
  }

  private handleClick(x: number, y: number, pointerType: string): void {
    if (pointerType !== 'mouse') {
      const now = performance.now();
      if (this.lastTap && now - this.lastTap.time < 340 && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 30) {
        this.lastTap = null;
        this.resetView();
        return;
      }
      this.lastTap = { time: now, x, y };
    }
    const hit = this.hitTestAgent(x, y);
    const id = hit ? hit.id : null;
    this.selectedId = id;
    this.refreshNameTag(id);
    this.onSelectAgent(id);
  }

  private refreshNameTag(selected: string | null): void {
    for (const e of this.entities.values()) {
      const show = e.mode !== 'hidden' && e.alpha > 0.4 && (e.id === selected || e.id === this.hoveredId);
      e.nameTag.visible = show;
      if (show) {
        const displayName = resolveAgentName(this.config, e.id, e.data.name);
        const cached = this.getOrCreateNameTag(displayName);
        e.nameTag.texture = cached.texture;
        e.nameTag.anchor.set(cached.anchorX / cached.width, 1);
      }
    }
  }

  private getOrCreateNameTag(name: string): NameTagTexture {
    let entry = this.nameTags.get(name);
    if (!entry) {
      entry = buildNameTagTexture(name);
      this.nameTags.set(name, entry);
    }
    return entry;
  }

  /* ------------------------ Reconciliação ------------------------- */

  private reconcile(): void {
    if (!this.ready || this.destroyed || !this.world) return;
    const agents = this.latestAgents;
    const present = new Set<string>();
    for (const a of agents) if (a && typeof a.id === 'string') present.add(a.id);

    // 1. Remove agentes que sumiram.
    for (const [id, entity] of [...this.entities]) {
      if (!present.has(id)) {
        this.removeEntity(id, entity);
      }
    }
    for (const id of [...this.knownIds]) {
      if (!present.has(id)) {
        this.knownIds.delete(id);
        if (this.deskAssignments.delete(id)) saveDeskStore(this.deskAssignments);
        this.roomAssignments.delete(id);
      }
    }

    // 2. Cria entidades novas e atualiza dados.
    const validAgents = agents.filter((a) => a && typeof a.id === 'string');
    const behaviors = new Map<string, Behavior>();
    for (const agent of validAgents) {
      behaviors.set(agent.id, resolveBehavior(agent));
      let entity = this.entities.get(agent.id);
      if (!entity) {
        entity = this.createEntity(agent);
        this.entities.set(agent.id, entity);
      } else {
        entity.data = agent;
        this.syncEntityAppearance(entity);
      }
      entity.behavior = behaviors.get(agent.id) ?? entity.behavior;
    }

    // 3. Mesas estáveis por agente (hash + localStorage) e spots de apoio
    // para quem excede as 16 mesas (nunca dois agentes no mesmo PC).
    const { desks: deskByAgent, overflow: overflowByAgent } = this.assignDesks(validAgents, behaviors);
    for (const [id, entity] of this.entities) {
      entity.deskIndex = deskByAgent.get(id) ?? null;
    }

    // 4. Spots de reunião e lounge (únicos enquanto durar o grupo).
    this.assignRooms(validAgents, behaviors);

    // 5. Calcula alvo efetivo de cada agente. Spots de destino de um passeio
    // ambiente em andamento contam como ocupados para evitar sobreposição.
    const targetCounts = new Map<string, number>();
    for (const other of this.entities.values()) {
      const tripSpot = other.ambientTrip?.destSpot;
      if (!tripSpot) continue;
      targetCounts.set(tripSpot.id, (targetCounts.get(tripSpot.id) ?? 0) + 1);
    }
    for (const agent of validAgents) {
      const entity = this.entities.get(agent.id);
      if (!entity) continue;
      const behavior = behaviors.get(agent.id) ?? entity.behavior;
      let spot: Spot | null = null;
      let action: ActionKind = behavior.action;
      let bubble: BubbleKind | null = behavior.bubble;
      const room = this.roomAssignments.get(agent.id);

      if (behavior.place === 'desk') {
        const deskIdx = deskByAgent.get(agent.id);
        if (deskIdx !== undefined) {
          spot = DESKS[deskIdx].spot;
        } else {
          const overflowIdx = overflowByAgent.get(agent.id);
          if (overflowIdx !== undefined) spot = DESK_OVERFLOW_SPOTS[overflowIdx];
        }
      } else if (behavior.place === 'meeting') {
        const idx = room?.place === 'meeting' ? room.idx : 0;
        if (idx < MEETING_SPOTS.length) spot = MEETING_SPOTS[idx];
        else if (idx < MEETING_SPOTS.length + MEETING_OVERFLOW.length) spot = MEETING_OVERFLOW[idx - MEETING_SPOTS.length];
        else spot = MEETING_OVERFLOW[idx % MEETING_OVERFLOW.length];
      } else if (behavior.place === 'lounge') {
        const idx = room?.place === 'lounge' ? room.idx : 0;
        if (idx < LOUNGE_POOL.length) spot = LOUNGE_POOL[idx];
        else if (idx < LOUNGE_POOL.length + LOUNGE_OVERFLOW.length) spot = LOUNGE_OVERFLOW[idx - LOUNGE_POOL.length];
        else spot = LOUNGE_OVERFLOW[idx % LOUNGE_OVERFLOW.length];
        if (spot) {
          const isCafe = spot.flavor === 'coffee' || spot.group === 'cafe';
          if (behavior.bubble === 'warning') {
            action = 'lounging';
            bubble = 'warning';
          } else if (isCafe) {
            action = 'coffee';
            bubble = 'coffee';
          } else if (spot.id.startsWith('sofa')) {
            action = 'lounging';
            bubble = 'zzz';
          } else {
            action = behavior.action;
            bubble = behavior.bubble;
          }
        }
      }

      // Rank de compartilhamento (mesmo spot com mais de um agente).
      let sharedRank = 0;
      if (spot) {
        const count = targetCounts.get(spot.id) ?? 0;
        sharedRank = count;
        targetCounts.set(spot.id, count + 1);
      }

      this.applyTarget(entity, spot, action, bubble, sharedRank);
    }

    this.knownIds = present;
    this.refreshDesks();
    this.refreshNameTag(this.selectedId);
  }

  private assignDesks(
    agents: AgentSnapshot[],
    behaviors: Map<string, Behavior>,
  ): { desks: Map<string, number>; overflow: Map<string, number> } {
    const needers: string[] = [];
    for (const agent of agents) {
      const behavior = behaviors.get(agent.id);
      if (behavior?.place === 'desk') needers.push(agent.id);
    }
    const allocation = allocateDesks(
      needers,
      this.deskAssignments,
      (id) => hashString(id) % DESKS.length,
    );
    let dirty = allocation.persisted.size !== this.deskAssignments.size;
    if (!dirty) {
      for (const [id, idx] of allocation.persisted) {
        if (this.deskAssignments.get(id) !== idx) {
          dirty = true;
          break;
        }
      }
    }
    if (dirty) {
      this.deskAssignments = allocation.persisted;
      saveDeskStore(this.deskAssignments);
    }
    return { desks: allocation.desks, overflow: allocation.overflow };
  }

  private assignRooms(agents: AgentSnapshot[], behaviors: Map<string, Behavior>): void {
    // Remove atribuições inválidas.
    for (const [id, asg] of [...this.roomAssignments]) {
      const b = behaviors.get(id);
      if (!b || b.place !== asg.place) this.roomAssignments.delete(id);
    }
    // Resolve duplicatas mantendo o primeiro na ordem da lista.
    const taken = new Set<string>();
    for (const agent of agents) {
      const asg = this.roomAssignments.get(agent.id);
      if (!asg) continue;
      const key = `${asg.place}:${asg.idx}`;
      if (taken.has(key)) this.roomAssignments.delete(agent.id);
      else taken.add(key);
    }
    // Atribui vagas livres.
    for (const agent of agents) {
      const b = behaviors.get(agent.id);
      if (!b || (b.place !== 'meeting' && b.place !== 'lounge')) continue;
      if (this.roomAssignments.has(agent.id)) continue;
      let idx = -1;
      if (b.place === 'meeting') {
        const order: number[] = [];
        for (let i = 0; i < MEETING_SPOTS.length + MEETING_OVERFLOW.length; i += 1) order.push(i);
        for (const cand of order) {
          if (!taken.has(`meeting:${cand}`)) {
            idx = cand;
            break;
          }
        }
        if (idx < 0) idx = hashString(agent.id) % (MEETING_SPOTS.length + MEETING_OVERFLOW.length);
      } else {
        for (const cand of LOUNGE_ORDER) {
          if (!taken.has(`lounge:${cand}`)) {
            idx = cand;
            break;
          }
        }
        if (idx < 0) {
          for (let i = LOUNGE_POOL.length; i < LOUNGE_POOL.length + LOUNGE_OVERFLOW.length; i += 1) {
            if (!taken.has(`lounge:${i}`)) {
              idx = i;
              break;
            }
          }
        }
        if (idx < 0) idx = LOUNGE_ORDER[hashString(agent.id) % LOUNGE_ORDER.length];
      }
      this.roomAssignments.set(agent.id, { place: b.place, idx });
      taken.add(`${b.place}:${idx}`);
    }
  }

  /* ------------------------- Entidades ---------------------------- */

  private createEntity(agent: AgentSnapshot): AgentEntity {
    const world = this.world;
    if (!world || !this.bubbles || !this.shadowTex || !this.ringTex) {
      throw new Error('Cena não inicializada');
    }
    const appliedHue = resolveAgentHue(this.config, agent.id, agent.hue);
    const spec = buildAvatarSpec({ ...agent, hue: appliedHue });
    const sheet = buildAvatarSheet(spec);
    const root = new Container();
    root.sortableChildren = false;

    const ring = new Sprite(this.ringTex);
    ring.anchor.set(0.5, 0.5);
    ring.position.set(0, 1);
    ring.visible = false;

    const shadow = new Sprite(this.shadowTex);
    shadow.anchor.set(0.5, 0.5);
    shadow.position.set(0, 1);

    const sprite = new Sprite(sheet.textures.idle_front[0]);
    sprite.anchor.set(sheet.anchorX / sheet.cellW, sheet.anchorY / sheet.cellH);

    const bubble = new Sprite(this.bubbles.textures.typing[0]);
    bubble.anchor.set(this.bubbles.anchorX / this.bubbles.width, 1);
    bubble.visible = false;

    const nameTag = new Sprite(this.bubbles.textures.typing[0]);
    nameTag.anchor.set(0.5, 1);
    nameTag.visible = false;

    root.addChild(ring, shadow, sprite, bubble, nameTag);
    root.alpha = 0;
    root.visible = false;
    const entry = tileCenter(ENTRY_TILE[0], ENTRY_TILE[1]);
    const entity: AgentEntity = {
      id: agent.id,
      data: agent,
      behavior: resolveBehavior(agent),
      appliedHue,
      spec,
      sheet,
      root,
      ring,
      shadow,
      sprite,
      bubble,
      nameTag,
      pos: { gx: entry.gx, gy: entry.gy },
      mode: 'hidden',
      path: [],
      pathIndex: 0,
      spot: null,
      targetKey: '',
      action: 'away',
      bubbleKind: null,
      sharedRank: 0,
      facing: 'front',
      animKey: 'idle_front',
      animFrame: -1,
      flipX: false,
      speed: WALK_SPEED * (0.92 + (hashString(`${agent.id}:speed`) % 17) / 100),
      walkClock: 0,
      settleT: 0,
      settleFrom: { gx: entry.gx, gy: entry.gy },
      alpha: 0,
      targetAlpha: 0,
      phase: (hashString(agent.id) % 1000) / 100,
      deskIndex: null,
      bubbleFrame: -1,
      depth: entry.gx + entry.gy,
      baseSpot: null,
      ambientState: null,
      ambientTrip: null,
    };
    world.addChild(root);
    return entity;
  }

  /** Recria apenas a folha do avatar quando a matiz efetiva muda (sem recriar a entidade). */
  private syncEntityAppearance(entity: AgentEntity): void {
    const hue = resolveAgentHue(this.config, entity.id, entity.data.hue);
    if (hue === entity.appliedHue) return;
    entity.appliedHue = hue;
    const oldSheet = entity.sheet;
    const spec = buildAvatarSpec({ ...entity.data, hue });
    const sheet = buildAvatarSheet(spec);
    entity.spec = spec;
    entity.sheet = sheet;
    entity.animFrame = -1;
    entity.sprite.anchor.set(sheet.anchorX / sheet.cellW, sheet.anchorY / sheet.cellH);
    entity.sprite.texture = sheet.textures.idle_front[0];
    for (const list of Object.values(oldSheet.textures)) {
      for (const tex of list) tex.destroy(false);
    }
    oldSheet.source.destroy(true);
  }

  private removeEntity(id: string, entity: AgentEntity): void {
    if (this.world) this.world.removeChild(entity.root);
    entity.root.destroy({ children: true });
    // Destrói os frames (sub-texturas) e a textura-fonte do avatar.
    for (const list of Object.values(entity.sheet.textures)) {
      for (const tex of list) tex.destroy(false);
    }
    entity.sheet.source.destroy(true);
    this.entities.delete(id);
    if (this.selectedId === id) this.selectedId = null;
    if (this.hoveredId === id) this.hoveredId = null;
  }

  private applyTarget(
    entity: AgentEntity,
    spot: Spot | null,
    action: ActionKind,
    bubble: BubbleKind | null,
    sharedRank: number,
  ): void {
    const newKey = spot ? spot.id : '__away__';
    const prevKey = entity.targetKey;
    entity.action = action;
    entity.bubbleKind = bubble;
    entity.sharedRank = sharedRank;

    if (newKey === prevKey) {
      if (spot) {
        entity.baseSpot = spot;
        // Em passeio ambiente, o spot efetivo continua sendo o destino do trip.
        if (!entity.ambientTrip) entity.spot = spot;
      }
      return;
    }
    entity.targetKey = newKey;
    // Atribuição real mudou: cancela qualquer passeio ambiente e vai ao novo alvo.
    entity.ambientTrip = null;
    entity.baseSpot = spot;

    if (!spot) {
      // Ausente: para onde estiver e some suavemente.
      entity.spot = null;
      entity.path = [];
      entity.pathIndex = 0;
      entity.targetAlpha = 0;
      if (entity.mode !== 'hidden') entity.mode = 'fading';
      this.refreshDesksSoft(entity);
      return;
    }

    entity.spot = spot;
    entity.targetAlpha = 1;
    this.startWalkTo(entity, spot);
    this.refreshDesksSoft(entity);
  }

  private startWalkTo(entity: AgentEntity, spot: Spot): void {
    const fromTile = nearestWalkable(entity.pos.gx, entity.pos.gy);
    let tiles = findPath(fromTile, spot.stand);
    if (!tiles || tiles.length === 0) tiles = [fromTile, spot.stand];
    const waypoints: Point[] = [];
    const first = tileCenter(tiles[0][0], tiles[0][1]);
    const distToFirst = Math.hypot(entity.pos.gx - first.gx, entity.pos.gy - first.gy);
    if (entity.mode !== 'hidden' && distToFirst > 0.06) {
      waypoints.push({ gx: entity.pos.gx, gy: entity.pos.gy });
    }
    for (const [tx, ty] of tiles) waypoints.push(tileCenter(tx, ty));
    if (waypoints.length > 1) {
      const p0 = waypoints[0];
      if (Math.hypot(entity.pos.gx - p0.gx, entity.pos.gy - p0.gy) < 0.03) waypoints.shift();
    }
    if (waypoints.length === 0) waypoints.push(tileCenter(spot.stand[0], spot.stand[1]));
    entity.path = waypoints;
    entity.pathIndex = 0;
    entity.mode = 'walking';
    entity.settleT = 0;
  }

  private finishWalk(entity: AgentEntity): void {
    const spot = entity.spot;
    if (!spot) {
      entity.mode = 'fading';
      entity.targetAlpha = 0;
      return;
    }
    entity.mode = 'settling';
    entity.settleT = 0;
    entity.settleFrom = { gx: entity.pos.gx, gy: entity.pos.gy };
    entity.facing = spot.facing;
  }

  /* --------------------------- Monitores -------------------------- */

  /** Atualiza monitores reagindo a mudanças de modo de um agente específico. */
  private refreshDesksSoft(entity: AgentEntity): void {
    if (entity.deskIndex !== null) this.refreshDesks();
  }

  private refreshDesks(): void {
    if (!this.monitors) return;
    for (let i = 0; i < DESKS.length; i += 1) {
      const mon = this.monitorSprites[i];
      if (!mon) continue;
      const deskSpotId = DESKS[i].spot.id;
      let primary: AgentEntity | null = null;
      for (const e of this.entities.values()) {
        if (e.deskIndex !== i || e.mode !== 'arrived' || e.spot?.id !== deskSpotId) continue;
        if (!primary || e.sharedRank < primary.sharedRank) primary = e;
      }
      // Cada mesa tem no máximo um ocupante (overflow tem deskIndex null).
      const state: MonitorState = primary ? phaseToMonitor(primary.data.phase) : 'off';
      if (mon.state !== state) {
        mon.state = state;
        mon.frame = -1;
      }
    }
  }

  /* --------------------------- Ticker ----------------------------- */

  private readonly tick = (ticker: Ticker): void => {
    if (!this.ready || this.destroyed) return;
    // Delta limitado: evita saltos gigantes após a aba ficar oculta, sem
    // desacelerar a simulação quando o FPS está baixo.
    const dt = Math.min(Math.max(ticker.deltaMS / 1000, 0), MAX_FRAME_DT);
    if (dt <= 0) return;
    // Com "reduzir movimento", o relógio decorativo congela (balões, pulso do
    // anel, oscilação de monitores e respiração dos personagens).
    if (!this.reduceMotion) this.time += dt;

    // Camada ambiente: atividades no posto e passeios de idle (relógio próprio
    // acumulado com o dt limitado, para pausar junto com a aba).
    this.ambientClockMs += dt * 1000;
    this.updateAmbient();

    // Follow do agente selecionado (suave; instantâneo com reduzir movimento).
    if (this.followSelected && this.pointers.size === 0 && this.selectedId) {
      const target = this.entities.get(this.selectedId);
      if (target && target.mode !== 'hidden' && target.alpha > 0.4) {
        const p = project(target.pos.gx, target.pos.gy);
        const desiredX = p.x;
        const desiredY = p.y - 8;
        const k = this.reduceMotion ? 1 : 1 - Math.exp(-dt * 4.5);
        const dx = (desiredX - this.cam.cx) * k;
        const dy = (desiredY - this.cam.cy) * k;
        if (Math.abs(dx) > 0.02 || Math.abs(dy) > 0.02) {
          this.cam.cx += dx;
          this.cam.cy += dy;
          this.clampCamera();
          this.userAdjusted = true;
          this.applyCamera();
        }
      }
    }

    for (const entity of this.entities.values()) {
      this.updateEntity(entity, dt);
    }
    this.updateMonitors();
  };

  private updateEntity(e: AgentEntity, dt: number): void {
    // Fade.
    if (e.alpha !== e.targetAlpha) {
      const rate = 3.6 * dt;
      if (e.alpha < e.targetAlpha) e.alpha = Math.min(e.targetAlpha, e.alpha + rate);
      else e.alpha = Math.max(e.targetAlpha, e.alpha - rate);
    }

    if (e.mode === 'walking') {
      this.advanceWalk(e, dt);
    } else if (e.mode === 'settling') {
      this.advanceSettle(e, dt);
    } else if (e.mode === 'fading' && e.alpha <= 0.02) {
      e.alpha = 0;
      e.mode = 'hidden';
    }

    if (e.mode === 'hidden' && e.targetAlpha === 0) {
      e.root.visible = false;
      if (e.animFrame !== -1) {
        e.animFrame = -1;
        e.bubble.visible = false;
        e.ring.visible = false;
        e.nameTag.visible = false;
      }
      return;
    }

    this.updateEntityVisual(e);
  }

  private advanceWalk(e: AgentEntity, dt: number): void {
    let remaining = e.speed * dt;
    let guard = 0;
    while (remaining > 0 && e.pathIndex < e.path.length && guard < 8) {
      guard += 1;
      const wp = e.path[e.pathIndex];
      const dx = wp.gx - e.pos.gx;
      const dy = wp.gy - e.pos.gy;
      const dist = Math.hypot(dx, dy);
      if (dist <= remaining || dist < 0.0001) {
        e.pos.gx = wp.gx;
        e.pos.gy = wp.gy;
        remaining -= dist;
        e.pathIndex += 1;
        // Direção para o próximo trecho.
        if (e.pathIndex < e.path.length) {
          const next = e.path[e.pathIndex];
          const ndx = next.gx - e.pos.gx;
          const ndy = next.gy - e.pos.gy;
          if (Math.abs(ndx) + Math.abs(ndy) > 0.001) e.facing = facingFromDelta(ndx, ndy);
        }
      } else {
        e.facing = facingFromDelta(dx, dy);
        const f = remaining / dist;
        e.pos.gx += dx * f;
        e.pos.gy += dy * f;
        remaining = 0;
      }
    }
    if (!this.reduceMotion) e.walkClock += dt;
    if (e.pathIndex >= e.path.length) {
      this.finishWalk(e);
    }
  }

  private advanceSettle(e: AgentEntity, dt: number): void {
    const spot = e.spot;
    if (!spot) {
      e.mode = 'fading';
      e.targetAlpha = 0;
      return;
    }
    e.settleT = this.reduceMotion ? 1 : Math.min(1, e.settleT + dt / SETTLE_TIME);
    const k = easeOutCubic(e.settleT);
    e.pos.gx = e.settleFrom.gx + (spot.seat.gx - e.settleFrom.gx) * k;
    e.pos.gy = e.settleFrom.gy + (spot.seat.gy - e.settleFrom.gy) * k;
    if (e.settleT >= 1) {
      e.pos.gx = spot.seat.gx;
      e.pos.gy = spot.seat.gy;
      e.mode = 'arrived';
      this.refreshDesks();
    }
  }

  private updateEntityVisual(e: AgentEntity): void {
    const arrived = e.mode === 'arrived' || e.mode === 'settling';
    const spot = e.spot;
    const sitting = !!spot?.sit && arrived;
    const moving = e.mode === 'walking';
    const ambientActivity = this.currentAmbientActivity(e, arrived);

    // Animação / view.
    let animKey: CharAnimKey;
    let flip = false;
    if (moving) {
      const v = viewForFacing(e.facing);
      animKey = `walk_${v.view}`;
      flip = v.flip;
    } else if (sitting && spot) {
      // Poses sentadas para as 4 orientações (right = left espelhado).
      if (spot.facing === 'front') animKey = 'sit_front';
      else if (spot.facing === 'back') animKey = 'sit_back';
      else {
        animKey = 'sit_left';
        flip = spot.facing === 'right';
      }
    } else {
      const v = viewForFacing(e.facing);
      animKey = `idle_${v.view}`;
      flip = v.flip;
    }
    e.animKey = animKey;
    e.flipX = flip;

    // Frame.
    let frame = 0;
    const phase = e.phase;
    const ambientTyping = ambientActivity === 'typing';
    if (animKey.startsWith('walk_')) {
      frame = Math.floor(e.walkClock * 9 + phase * 0.1) % 4;
    } else if (animKey === 'idle_front' || animKey === 'idle_back' || animKey === 'idle_left') {
      const rate = ambientTyping ? 5.5 : 1.7;
      frame = Math.floor(this.time * rate + phase) % 2;
    } else if (animKey.startsWith('sit_')) {
      const typing = ambientTyping || (spot?.group === 'desk' && e.action === 'typing' && e.mode === 'arrived');
      frame = typing ? Math.floor(this.time * 5.5 + phase) % 2 : Math.floor(this.time * 1.05 + phase) % 2;
    } else {
      frame = Math.floor(this.time * 1.3 + phase) % 2;
    }
    const frames = e.sheet.textures[animKey];
    const safeFrame = frame % frames.length;
    const tex = frames[safeFrame];
    if (e.animFrame !== frame || e.sprite.texture !== tex) {
      e.animFrame = frame;
      e.sprite.texture = tex;
    }
    e.sprite.scale.x = flip ? -1 : 1;

    // Micro-gestos ambientes no sprite (sem trocar a pose sentada).
    let gestureX = 0;
    let gestureY = 0;
    if (!this.reduceMotion && ambientActivity && arrived) {
      const t = this.time;
      switch (ambientActivity) {
        case 'typing':
          gestureY = Math.floor(t * 5.5 + phase) % 2 === 1 ? -1 : 0;
          break;
        case 'stretch':
          gestureY = -Math.round(1.5 + Math.sin(t * 4.2 + phase) * 1.5);
          break;
        case 'lookaround':
          gestureX = Math.round(Math.sin(t * 2.4 + phase) * 1);
          break;
        case 'thinking':
          gestureY = Math.floor(t * 1.6 + phase) % 2 === 1 ? -1 : 0;
          break;
        case 'chat':
          gestureY = Math.floor(t * 4.2 + phase) % 2 === 1 ? -1 : 0;
          break;
        case 'coffee':
          gestureY = Math.floor(t * 2.2 + phase) % 2 === 1 ? -1 : 0;
          break;
        default:
          break;
      }
    }
    e.sprite.position.set(gestureX, gestureY);

    // Posição no mundo. Passeios ambientes nunca usam sharedOffset/PC.
    const off = e.ambientTrip ? { x: 0, y: 0 } : sharedOffset(e.sharedRank);
    const wp = project(e.pos.gx, e.pos.gy);
    e.root.position.set(Math.round(wp.x + off.x), Math.round(wp.y + off.y));

    // Profundidade.
    let depth = e.pos.gx + e.pos.gy;
    if (spot && arrived && spot.sit) {
      const seatPos = arrived ? spot.seat : e.pos;
      depth = seatPos.gx + seatPos.gy + sitDepthBias(spot);
    }
    depth += (e.ambientTrip ? 0 : e.sharedRank) * 0.01;
    e.depth = depth;
    const z = depthZ(depth);
    // Só marca o container para reordenação quando a profundidade muda de fato.
    if (e.root.zIndex !== z) e.root.zIndex = z;

    // Alpha / visibilidade.
    e.root.alpha = e.alpha;
    e.root.visible = e.alpha > 0.01;

    // Sombra.
    e.shadow.visible = !sitting;

    // Balão de status + camada ambiente (o status crítico sempre prevalece).
    const baseBubble = e.bubbleKind;
    const criticalBubble = baseBubble === 'question' || baseBubble === 'warning';
    let bubbleKind: BubbleKind | null = baseBubble;
    let chatBubble = false;
    if (ambientActivity && !criticalBubble) {
      if (ambientActivity === 'chat') {
        bubbleKind = null;
        chatBubble = true;
      } else if (ambientActivity === 'typing') {
        bubbleKind = 'typing';
      } else if (ambientActivity === 'thinking') {
        bubbleKind = 'dots';
      } else if (ambientActivity === 'coffee') {
        bubbleKind = 'coffee';
      } else if (ambientActivity === 'lookaround' || ambientActivity === 'stretch') {
        // Acordado/em pausa: não exibe o "zzz" de sono do comportamento base.
        if (bubbleKind === 'zzz') bubbleKind = null;
      }
    }
    let bubbleList: Texture[] | null = null;
    let bubbleRate = 1.6;
    if (chatBubble && this.chatBubbles) {
      bubbleList = this.chatBubbles.frames;
      bubbleRate = 3.2;
    } else if (bubbleKind && this.bubbles) {
      bubbleList = this.bubbles.textures[bubbleKind];
      bubbleRate =
        bubbleKind === 'typing' ? 4.2 : bubbleKind === 'dots' ? 2.6 : bubbleKind === 'question' ? 2.2 : bubbleKind === 'warning' ? 2.4 : 1.6;
    }
    const showBubble = bubbleList !== null && e.mode === 'arrived' && e.alpha > 0.5;
    if (showBubble && bubbleList) {
      const list = bubbleList;
      const bf = Math.floor(this.time * bubbleRate + phase * 2) % list.length;
      if (e.bubbleFrame !== bf || e.bubble.texture !== list[bf]) {
        e.bubbleFrame = bf;
        e.bubble.texture = list[bf];
      }
      e.bubble.visible = true;
      const float = Math.sin(this.time * 2.2 + phase * 3) * 1.0;
      const baseY = sitting ? -24 : -27;
      e.bubble.position.set(0, Math.round(baseY + float));
      if (bubbleKind === 'question') {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 4.4 + phase);
        const s = 1.08 + pulse * 0.12;
        e.bubble.scale.set(s);
      } else if (bubbleKind === 'warning') {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 5.0 + phase);
        e.bubble.scale.set(1 + pulse * 0.06);
      } else if (chatBubble) {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 4.8 + phase);
        e.bubble.scale.set(1.04 + pulse * 0.06);
      } else if (bubbleKind === 'typing') {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 4.5 + phase);
        e.bubble.scale.set(1 + (this.reduceMotion ? 0 : pulse * 0.04));
      } else {
        e.bubble.scale.set(1);
      }
    } else {
      e.bubble.visible = false;
      e.bubble.scale.set(1);
    }

    // Anel de seleção.
    const selected = this.selectedId === e.id;
    if (selected) {
      e.ring.visible = true;
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 3.2);
      e.ring.alpha = 0.72 + 0.28 * pulse;
      const s = 1 + pulse * 0.045;
      e.ring.scale.set(s);
      e.ring.position.set(0, sitting ? 3 : 1);
    } else {
      e.ring.visible = false;
    }

    // Plaquinha de nome.
    if (e.nameTag.visible) {
      e.nameTag.position.set(0, sitting ? -41 : -45);
    }
  }

  /* -------------------------- Ambiente --------------------------- */

  private ambientPlaceOf(spot: Spot | null): AmbientPlace {
    if (!spot) return null;
    if (spot.group === 'desk') return spot.id.startsWith('desk-overflow') ? 'overflow' : 'desk';
    if (spot.group === 'meeting') return 'meeting';
    if (spot.group === 'cafe') return 'cafe';
    if (spot.group === 'lounge') return 'lounge';
    return null;
  }

  private updateAmbient(): void {
    const inputs: AmbientAgentInput[] = [];
    for (const e of this.entities.values()) {
      inputs.push({ id: e.id, phase: e.data.phase, place: this.ambientPlaceOf(e.baseSpot) });
    }
    const states = this.ambientEngine.update(this.ambientClockMs, inputs);
    for (const e of this.entities.values()) {
      const state = states.get(e.id) ?? null;
      e.ambientState = state;
      this.syncAmbientTrip(e, state);
    }
  }

  private pickAmbientTripSpot(target: AmbientTripTarget, agentId: string): Spot | null {
    const candidates =
      target === 'coffee'
        ? CAFE_TRIP_SPOTS
        : target === 'lounge'
          ? LOUNGE_TRIP_SPOTS
          : RECEPTION_TRIP_SPOTS;
    const used = new Set<string>();
    for (const other of this.entities.values()) {
      if (other.id === agentId) continue;
      if (other.baseSpot) used.add(other.baseSpot.id);
      if (other.ambientTrip) used.add(other.ambientTrip.destSpot.id);
    }
    for (const spot of candidates) {
      if (!used.has(spot.id)) return spot;
    }
    return null;
  }

  private syncAmbientTrip(e: AgentEntity, state: AmbientState | null): void {
    const wanted = state && state.trip && !this.reduceMotion && e.data.phase === 'idle' ? state.trip : null;
    if (e.ambientTrip) {
      const trip = e.ambientTrip;
      if (
        wanted !== trip.target ||
        !e.baseSpot ||
        e.mode === 'fading' ||
        e.mode === 'hidden'
      ) {
        this.cancelAmbientTrip(e);
        return;
      }
      if (trip.stage === 'outbound' && e.mode === 'arrived' && e.spot?.id === trip.destSpot.id) {
        trip.stage = 'staying';
      }
      return;
    }
    if (!wanted || !e.baseSpot) return;
    // Só sai do posto depois de chegar nele (evita passeio em cima da entrada).
    if (e.mode !== 'arrived' || e.spot?.id !== e.baseSpot.id) return;
    const dest = this.pickAmbientTripSpot(wanted, e.id);
    if (!dest) return;
    e.ambientTrip = { target: wanted, destSpot: dest, stage: 'outbound' };
    e.spot = dest;
    e.targetAlpha = 1;
    this.startWalkTo(e, dest);
    this.refreshDesksSoft(e);
  }

  private cancelAmbientTrip(e: AgentEntity): void {
    if (!e.ambientTrip) return;
    e.ambientTrip = null;
    if (!e.baseSpot) return;
    if (e.spot?.id !== e.baseSpot.id || e.mode !== 'arrived') {
      e.spot = e.baseSpot;
      e.targetAlpha = 1;
      this.startWalkTo(e, e.baseSpot);
    } else {
      e.spot = e.baseSpot;
    }
    this.refreshDesksSoft(e);
  }

  private cancelAllAmbientTrips(): void {
    for (const e of this.entities.values()) {
      if (e.ambientTrip) this.cancelAmbientTrip(e);
    }
  }

  /** Atividade ambiente efetiva para o visual (sem alterar dados/fase). */
  private currentAmbientActivity(e: AgentEntity, arrived: boolean): AmbientActivity | null {
    const state = e.ambientState;
    if (!state) return null;
    const spot = e.spot;
    const onTripStay = !!e.ambientTrip && e.ambientTrip.stage === 'staying' && arrived;
    if (onTripStay) {
      if (!state.trip) return null;
      return state.activity;
    }
    const atBase =
      !e.ambientTrip &&
      arrived &&
      !!spot &&
      !!e.baseSpot &&
      spot.id === e.baseSpot.id;
    if (!atBase) return null;
    if (state.trip !== null) {
      // Passeio pedido mas ainda não iniciado (ex.: sem spot livre): não finge café no posto.
      return state.activity === 'coffee' ? 'lookaround' : state.activity;
    }
    return state.activity;
  }

  private updateMonitors(): void {
    if (!this.monitors) return;
    for (let i = 0; i < this.monitorSprites.length; i += 1) {
      const mon = this.monitorSprites[i];
      const texSet = this.monitors.get(mon.facing) ?? this.monitors.get('back');
      if (!texSet) continue;
      const list = texSet.textures[mon.state];
      let frame = 0;
      if (mon.state === 'working' && list.length > 1) {
        frame = Math.floor(this.time * 2.8 + i * 0.37) % list.length;
      }
      if (mon.frame !== frame) {
        mon.frame = frame;
        mon.sprite.texture = list[frame];
      }
    }
  }

  /* --------------------------- Cleanup ---------------------------- */

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ready = false;
    const app = this.app;
    if (app) {
      try {
        app.ticker.remove(this.tick);
      } catch {
        // ignora
      }
    }
    this.detachListeners();

    for (const entity of this.entities.values()) {
      for (const list of Object.values(entity.sheet.textures)) {
        for (const tex of list) tex.destroy(false);
      }
      entity.sheet.source.destroy(true);
    }
    this.entities.clear();

    if (app) {
      try {
        app.destroy(true, { children: true });
      } catch {
        // ignora erros de destruição do renderer
      }
    }
    this.app = null;
    this.canvas = null;
    this.view = null;
    this.world = null;

    const destroyTexture = (tex: Texture | null) => {
      try {
        tex?.destroy(true);
      } catch {
        // ignora
      }
    };
    destroyTexture(this.backdropTexture);
    this.backdropTexture = null;
    destroyTexture(this.labelTexture);
    this.labelTexture = null;
    this.backdropSprite = null;
    this.labelSprite = null;
    this.furnitureSprites = [];
    for (const piece of this.furniture) destroyTexture(piece.sprite.texture);
    this.furniture = [];
    for (const piece of this.glass) destroyTexture(piece.sprite.texture);
    this.glass = [];
    if (this.monitors) {
      for (const set of this.monitors.values()) {
        for (const list of Object.values(set.textures)) for (const tex of list) destroyTexture(tex);
      }
      this.monitors = null;
    }
    if (this.bubbles) {
      for (const list of Object.values(this.bubbles.textures)) for (const tex of list) destroyTexture(tex);
      this.bubbles = null;
    }
    if (this.chatBubbles) {
      for (const tex of this.chatBubbles.frames) destroyTexture(tex);
      this.chatBubbles = null;
    }
    destroyTexture(this.shadowTex);
    this.shadowTex = null;
    destroyTexture(this.ringTex);
    this.ringTex = null;
    for (const tag of this.nameTags.values()) destroyTexture(tag.texture);
    this.nameTags.clear();
    this.monitorSprites = [];
    this.ambientEngine.reset();
    this.pointers.clear();
    this.drag = null;
    this.pinch = null;
  }
}
