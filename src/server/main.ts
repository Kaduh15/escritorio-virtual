import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerMessage, SourceId, SourceInfo } from '../shared/types';
import { OfficeConfigStore, resolveConfigDir } from './configStore';
import { DemoSource } from './demoSource';
import { OpenBotSource } from './openbotSource';
import type { OfficeSource } from './source';

// Carrega variáveis de um arquivo .env na pasta atual, se existir. Variáveis já
// definidas no ambiente têm prioridade; a ausência do arquivo não é erro.
try {
  process.loadEnvFile();
} catch {
  // .env é opcional
}

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * O servidor pode rodar de três formas:
 * - direto de `src/server/main.ts` (interface em `../../dist`);
 * - empacotado como `server.mjs` na raiz do projeto (interface em `./dist`);
 * - dentro do container Docker (interface em `/app/dist`).
 * `OFFICE_DIST_DIR` tem prioridade quando definido.
 */
function resolveDistDir(): string {
  const candidates = [
    process.env.OFFICE_DIST_DIR?.trim(),
    resolve(HERE, 'dist'),
    resolve(HERE, '../dist'),
    resolve(HERE, '../../dist'),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (existsSync(resolve(candidate, 'index.html'))) return resolve(candidate);
  }
  return resolve(candidates[0] ?? resolve(HERE, 'dist'));
}

const DIST_DIR = resolveDistDir();

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

const serveStatic = process.argv.includes('--serve') || process.env.SERVE_STATIC === '1';
const port = Number(argValue('--port') ?? process.env.PORT ?? (serveStatic ? 4173 : 8787));
const host = argValue('--host') ?? process.env.HOST ?? '127.0.0.1';

class SourceRegistry {
  readonly demo: DemoSource;
  readonly openbot: OpenBotSource;
  private refs: Record<SourceId, number> = { demo: 0, openbot: 0 };

  constructor() {
    this.demo = new DemoSource();
    this.openbot = new OpenBotSource({
      dbPath: process.env.OPENBOT_DB_PATH?.trim() || undefined,
      pollMs: process.env.OPENBOT_POLL_MS ? Number(process.env.OPENBOT_POLL_MS) : 1000,
    });
  }

  source(id: SourceId): OfficeSource {
    return id === 'demo' ? this.demo : this.openbot;
  }

  acquire(id: SourceId): OfficeSource {
    const source = this.source(id);
    if (this.refs[id] === 0) source.start();
    this.refs[id] += 1;
    return source;
  }

  release(id: SourceId): void {
    this.refs[id] = Math.max(0, this.refs[id] - 1);
    if (this.refs[id] === 0) this.source(id).stop();
  }

  defaultSource(): SourceId {
    const forced = process.env.OFFICE_SOURCE?.trim();
    if (forced === 'demo' || forced === 'openbot') return forced;
    return this.openbot.probeInfo().available ? 'openbot' : 'demo';
  }

  descriptor(): { sources: SourceInfo[]; defaultSource: SourceId; static: boolean } {
    return {
      sources: [this.openbot.probeInfo(), this.demo.info()],
      defaultSource: this.defaultSource(),
      static: serveStatic,
    };
  }

  stopAll(): void {
    this.demo.stop();
    this.openbot.stop();
  }
}

const registry = new SourceRegistry();
const configStore = new OfficeConfigStore(resolveConfigDir());
const MAX_CONFIG_BODY_BYTES = 32 * 1024;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function json(
  res: ServerResponse,
  status: number,
  body: unknown,
  options: { head?: boolean; headers?: Record<string, string> } = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(payload),
    ...options.headers,
  });
  res.end(options.head ? undefined : payload);
}

function parseSourceId(value: string | null): SourceId | null {
  return value === 'demo' || value === 'openbot' ? value : null;
}

type BodyReadResult =
  | { kind: 'ok'; buffer: Buffer }
  | { kind: 'too-large' }
  | { kind: 'error' };

function readRequestBody(req: IncomingMessage, limit: number): Promise<BodyReadResult> {
  return new Promise((resolvePromise) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAborted);
    };

    const finish = (result: BodyReadResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolvePromise(result);
    };

    const onData = (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buf.length;
      if (size > limit) {
        finish({ kind: 'too-large' });
        // Para de ler imediatamente; o handler responde 413 com Connection: close.
        req.pause();
        return;
      }
      chunks.push(buf);
    };
    const onEnd = () => finish({ kind: 'ok', buffer: Buffer.concat(chunks) });
    const onError = () => finish({ kind: 'error' });
    const onAborted = () => finish({ kind: 'error' });

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
  });
}

async function handleConfig(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
): Promise<void> {
  if (method === 'GET' || method === 'HEAD') {
    const config = configStore.load();
    json(res, 200, { config }, { head: method === 'HEAD' });
    return;
  }

  if (method !== 'PUT') {
    res.writeHead(405, {
      Allow: 'GET, HEAD, PUT',
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify({ error: 'Método não permitido' }));
    return;
  }

  const contentType = req.headers['content-type'];
  const mediaType = typeof contentType === 'string' ? contentType.split(';')[0].trim().toLowerCase() : '';
  if (mediaType !== 'application/json') {
    json(res, 415, { error: 'Content-Type deve ser application/json.' });
    req.resume();
    return;
  }

  const declaredLength = Number(req.headers['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_CONFIG_BODY_BYTES) {
    req.pause();
    json(
      res,
      413,
      { error: 'Configuração muito grande (máximo 32 KB).' },
      { headers: { Connection: 'close' } },
    );
    return;
  }

  const body = await readRequestBody(req, MAX_CONFIG_BODY_BYTES);
  if (body.kind === 'too-large') {
    json(
      res,
      413,
      { error: 'Configuração muito grande (máximo 32 KB).' },
      { headers: { Connection: 'close' } },
    );
    return;
  }
  if (body.kind === 'error') {
    if (!res.destroyed && !res.writableEnded) {
      json(res, 400, { error: 'Não foi possível ler o corpo da requisição.' });
    }
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.buffer.toString('utf8'));
  } catch {
    json(res, 400, { error: 'JSON inválido.' });
    return;
  }

  try {
    const result = configStore.save(parsed);
    if (!result.ok) {
      json(res, 400, { error: 'Configuração inválida.', issues: result.issues });
      return;
    }
    json(res, 200, { config: result.config });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    console.error(
      `[escritorio-virtual] falha ao salvar a configuração${code ? ` (${code})` : ''}.`,
    );
    json(res, 500, { error: 'Não foi possível salvar a configuração.' });
  }
}

function handleStream(req: IncomingMessage, res: ServerResponse, url: URL): void {
  const requested = parseSourceId(url.searchParams.get('source'));
  const id = requested ?? registry.defaultSource();

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff',
  });
  req.socket.setNoDelay(true);
  req.socket.setKeepAlive(true);
  res.write('retry: 2000\n\n');

  const source = registry.acquire(id);
  const send = (message: ServerMessage) => {
    if (res.writableEnded) return;
    try {
      res.write(`data: ${JSON.stringify(message)}\n\n`);
    } catch {
      // conexão caiu; o cleanup em 'close' cuida da assinatura
    }
  };

  send({ kind: 'snapshot', payload: source.snapshot() });

  const unsubscribe = source.subscribe({
    onAgent: (agent) => send({ kind: 'agent', agent }),
    onRemove: (agentId) => send({ kind: 'remove', agentId }),
    onEvent: (event) => send({ kind: 'event', event }),
    onError: (message, fatal) => send({ kind: 'error', message, fatal }),
  });

  const heartbeat = setInterval(() => {
    if (res.writableEnded) return;
    try {
      res.write(': ping\n\n');
    } catch {
      // ignora
    }
  }, 15_000);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    unsubscribe();
    registry.release(id);
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
}

function serveStaticFile(req: IncomingMessage, res: ServerResponse, url: URL): void {
  if (!existsSync(DIST_DIR)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('A interface ainda não foi compilada. Rode "npm run build" (ou use "npm run dev").');
    return;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Caminho inválido');
    return;
  }

  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let filePath = resolve(DIST_DIR, relativePath);
  if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Proibido');
    return;
  }

  let isFile = false;
  try {
    isFile = statSync(filePath).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) {
    // Fallback de SPA: qualquer rota desconhecida devolve o index.
    filePath = resolve(DIST_DIR, 'index.html');
    if (!existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Não encontrado');
      return;
    }
  }

  const ext = extname(filePath).toLowerCase();
  const headers: Record<string, string> = {
    'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': filePath.includes(`${sep}assets${sep}`)
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath).on('error', () => res.end()).pipe(res);
}

const server = createServer((req, res) => {
  const method = req.method ?? 'GET';
  let url: URL;
  try {
    url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
  } catch {
    json(res, 400, { error: 'URL inválida' });
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/config') {
      // Tratado antes da checagem genérica de métodos (aceita PUT, além de GET/HEAD).
      void handleConfig(req, res, method);
      return;
    }
    if (url.pathname === '/api/stream') {
      // SSE exige GET persistente; HEAD ficaria pendurado e assinaria a fonte à toa.
      if (method !== 'GET') {
        res.writeHead(405, {
          Allow: 'GET',
          'Content-Type': 'application/json; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Método não permitido' }));
        return;
      }
      handleStream(req, res, url);
      return;
    }
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, {
        Allow: 'GET, HEAD',
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify({ error: 'Método não permitido' }));
      return;
    }
    if (url.pathname === '/api/health') {
      json(res, 200, { ok: true, ...registry.descriptor() });
      return;
    }
    if (url.pathname === '/api/sources') {
      json(res, 200, registry.descriptor());
      return;
    }
    json(res, 404, { error: 'Rota não encontrada' });
    return;
  }

  if (!serveStatic) {
    json(res, 404, { error: 'Servidor de API. A interface é servida pelo Vite em modo de desenvolvimento.' });
    return;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Método não permitido');
    return;
  }
  serveStaticFile(req, res, url);
});

server.listen(port, host, () => {
  const base = `http://${host}:${port}`;
  const info = registry.descriptor();
  console.log(`[escritorio-virtual] ${serveStatic ? 'app' : 'API'} em ${base}`);
  console.log(
    `[escritorio-virtual] fontes: openbot=${info.sources[0].available ? 'disponível' : 'indisponível'} · demo=disponível · padrão=${info.defaultSource}`,
  );
  if (info.sources[0].detail) console.log(`[escritorio-virtual] openbot: ${info.sources[0].detail}`);
  if (!serveStatic) console.log('[escritorio-virtual] abra a interface em http://127.0.0.1:5173');
});

function shutdown(): void {
  registry.stopAll();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
