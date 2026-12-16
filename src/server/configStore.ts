import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  createDefaultOfficeConfig,
  validateOfficeConfig,
  type OfficeConfig,
  type OfficeConfigValidation,
} from '../shared/officeConfig';

const CONFIG_FILE_NAME = 'office-config.json';

/**
 * Diretório onde `office-config.json` é persistido.
 * `OFFICE_CONFIG_DIR` (com trim) tem prioridade; o padrão é `<cwd>/data`.
 */
export function resolveConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.OFFICE_CONFIG_DIR?.trim();
  return custom || resolve(process.cwd(), 'data');
}

/** Evita repetir o mesmo aviso de leitura em loads sucessivos do mesmo arquivo. */
const warnedPaths = new Set<string>();

function warnOnce(filePath: string, message: string): void {
  if (warnedPaths.has(filePath)) return;
  warnedPaths.add(filePath);
  console.warn(message);
}

/**
 * Armazena a configuração do escritório em `office-config.json` dentro de um
 * diretório. Escrita atômica (tmp no mesmo diretório + rename), modo 0600.
 */
export class OfficeConfigStore {
  readonly filePath: string;

  constructor(dir: string) {
    this.filePath = resolve(dir, CONFIG_FILE_NAME);
  }

  /**
   * Lê a configuração do disco. Arquivo ausente, JSON corrompido ou conteúdo
   * inválido resultam nos padrões (nunca lança); corrupção/invalidez gera um
   * único aviso no console.
   */
  load(): OfficeConfig {
    let raw: string;
    try {
      raw = readFileSync(this.filePath, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT') {
        warnOnce(
          this.filePath,
          '[escritorio-virtual] Não foi possível ler a configuração; usando padrões.',
        );
      }
      return createDefaultOfficeConfig();
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      const result = validateOfficeConfig(parsed);
      if (!result.ok) {
        warnOnce(
          this.filePath,
          '[escritorio-virtual] Configuração inválida; usando padrões.',
        );
        return createDefaultOfficeConfig();
      }
      return result.config;
    } catch {
      warnOnce(
        this.filePath,
        '[escritorio-virtual] Configuração corrompida (JSON inválido); usando padrões.',
      );
      return createDefaultOfficeConfig();
    }
  }

  /**
   * Valida e grava a configuração de forma atômica. Entrada inválida retorna
   * `{ ok: false, issues }` sem tocar no disco. Erros de I/O são propagados
   * para o chamador (a API responde 500 sem vazar caminhos).
   */
  save(input: unknown): OfficeConfigValidation {
    const result = validateOfficeConfig(input);
    if (!result.ok) return result;

    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true });

    const tmpPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    const payload = `${JSON.stringify(result.config, null, 2)}\n`;

    try {
      writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
      chmodSync(tmpPath, 0o600);
      renameSync(tmpPath, this.filePath);
    } catch (error) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // tmp pode nem ter sido criado
      }
      throw error;
    }

    return result;
  }
}
