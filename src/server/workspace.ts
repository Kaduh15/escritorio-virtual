import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const CACHE_TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;
const MAX_DEPTH = 16;

interface CacheEntry {
  bytes: number | null;
  at: number;
}

const cache = new Map<string, CacheEntry>();

/**
 * Mede o tamanho em disco do workspace de um agente do OpenBot.
 * Regras de segurança: só aceita caminhos absolutos dentro de
 * `~/OpenBot/Agents/`, nunca segue symlinks e nunca devolve o caminho ao browser.
 */
export function measureWorkspaceFootprint(
  workspacePath: string | null | undefined,
  options: { agentsRoot?: string; now?: number } = {},
): number | null {
  if (typeof workspacePath !== 'string' || !workspacePath || !isAbsolute(workspacePath)) return null;
  const root = resolve(options.agentsRoot ?? join(homedir(), 'OpenBot', 'Agents'));
  const candidate = resolve(workspacePath);
  const rel = relative(root, candidate);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) return null;
  if (!rel.split(sep).every((part) => part === '.' || /^agent-[a-z0-9-]+$/i.test(part))) return null;

  const now = options.now ?? Date.now();
  const cached = cache.get(candidate);
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.bytes;

  let bytes: number | null = null;
  try {
    const stat = lstatSync(candidate);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      return remember(candidate, null, now);
    }
    const real = realpathSync(candidate);
    const realRel = relative(realpathSync(root), real);
    if (!realRel || realRel.startsWith('..') || isAbsolute(realRel)) {
      return remember(candidate, null, now);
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
  return remember(candidate, bytes, now);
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
