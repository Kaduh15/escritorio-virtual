import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';

const CACHE_TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;
const MAX_DEPTH = 16;
const SAFE_BASENAME = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

interface CacheEntry {
  bytes: number | null;
  at: number;
}

const cache = new Map<string, CacheEntry>();

/**
 * Raiz onde ficam os workspaces dos agentes do OpenBot.
 * Pode ser configurada por `OPENBOT_AGENTS_DIR` (ex.: `/openbot/Agents` no
 * container); valores relativos ou vazios caem no padrão `~/OpenBot/Agents`.
 */
export function defaultAgentsRoot(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  const configured = env.OPENBOT_AGENTS_DIR?.trim();
  if (configured && isAbsolute(configured)) return resolve(configured);
  return resolve(join(home, 'OpenBot', 'Agents'));
}

function isSafeSegment(segment: string): boolean {
  return (
    segment !== '.' &&
    segment !== '..' &&
    !segment.includes('..') &&
    SAFE_BASENAME.test(segment)
  );
}

/**
 * Extrai apenas o nome (basename) seguro do workspace, sem jamais devolver
 * diretórios ou caminhos absolutos ao navegador.
 */
export function sanitizeWorkspaceName(workspacePath: string | null | undefined): string | null {
  if (typeof workspacePath !== 'string' || !workspacePath || !isAbsolute(workspacePath)) return null;
  const name = basename(resolve(workspacePath));
  return isSafeSegment(name) ? name : null;
}

/** Rejeita symlinks em qualquer componente do caminho abaixo da raiz. */
function hasSymlinkBelowRoot(root: string, segments: string[]): boolean {
  let current = root;
  for (let index = 0; index < segments.length; index += 1) {
    current = join(current, segments[index]);
    let stat;
    try {
      stat = lstatSync(current);
    } catch {
      return true;
    }
    if (stat.isSymbolicLink()) return true;
    if (index < segments.length - 1 && !stat.isDirectory()) return true;
  }
  return false;
}

/**
 * Mede o tamanho em disco do workspace de um agente do OpenBot.
 * Regras de segurança: só aceita caminhos absolutos dentro da raiz de agentes
 * (`OPENBOT_AGENTS_DIR` ou `~/OpenBot/Agents`), valida o basename, nunca segue
 * symlinks e nunca devolve o caminho ao browser.
 */
export function measureWorkspaceFootprint(
  workspacePath: string | null | undefined,
  options: { agentsRoot?: string; now?: number } = {},
): number | null {
  if (typeof workspacePath !== 'string' || !workspacePath || !isAbsolute(workspacePath)) return null;
  const root = resolve(options.agentsRoot ?? defaultAgentsRoot());
  const candidate = resolve(workspacePath);
  const rel = relative(root, candidate);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  const segments = rel.split(sep);
  if (segments.length === 0 || segments.some((part) => !isSafeSegment(part))) return null;

  const now = options.now ?? Date.now();
  const cacheKey = `${root}\0${candidate}`;
  const cached = cache.get(cacheKey);
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.bytes;

  let bytes: number | null = null;
  try {
    let realRoot: string;
    try {
      realRoot = realpathSync(root);
    } catch {
      return remember(cacheKey, null, now);
    }
    if (hasSymlinkBelowRoot(root, segments)) {
      return remember(cacheKey, null, now);
    }
    const stat = lstatSync(candidate);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      return remember(cacheKey, null, now);
    }
    const real = realpathSync(candidate);
    const realRel = relative(realRoot, real);
    if (!realRel || realRel.startsWith('..') || isAbsolute(realRel)) {
      return remember(cacheKey, null, now);
    }

    let total = 0;
    let seen = 0;
    const stack: Array<{ dir: string; depth: number }> = [{ dir: candidate, depth: 0 }];
    while (stack.length > 0 && seen < MAX_ENTRIES) {
      const current = stack.pop()!;
      let names: string[];
      try {
        names = readdirSync(current.dir);
      } catch {
        continue;
      }
      for (const name of names) {
        if (seen >= MAX_ENTRIES) break;
        seen += 1;
        const full = join(current.dir, name);
        let item;
        try {
          item = lstatSync(full);
        } catch {
          continue;
        }
        if (item.isSymbolicLink()) continue;
        if (item.isDirectory()) {
          if (current.depth < MAX_DEPTH) stack.push({ dir: full, depth: current.depth + 1 });
        } else if (item.isFile()) {
          total += item.size;
        }
      }
    }
    bytes = total;
  } catch {
    bytes = null;
  }
  return remember(cacheKey, bytes, now);
}

function remember(key: string, bytes: number | null, now: number): number | null {
  if (cache.size > 128) cache.clear();
  cache.set(key, { bytes, at: now });
  return bytes;
}

/** Visível para testes. */
export function clearWorkspaceCache(): void {
  cache.clear();
}
