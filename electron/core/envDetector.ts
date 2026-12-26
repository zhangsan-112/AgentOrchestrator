import { execFile } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { DetectedTool } from '../../shared/types';

const BUILT_IN_PROBES: readonly string[] = [
  'agy',
  'codex',
  'claude',
  'git',
  'muse',
  'grokbot',
];

const WINDOWS_EXTENSIONS: readonly string[] = ['.exe', '.cmd', '.bat'];
const EXEC_TIMEOUT_MS = 5000;
const ANSI_ESCAPE_RE =
  // eslint-disable-next-line no-control-regex
  /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;

type ResolvedSource = 'path' | 'common-dir' | 'custom';

export interface ResolvedExecutable {
  path: string;
  source: ResolvedSource;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  error: Error | null;
}

function execFileAsync(
  file: string,
  args: string[],
  timeout = EXEC_TIMEOUT_MS,
): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        timeout,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        resolve({
          stdout: typeof stdout === 'string' ? stdout : String(stdout ?? ''),
          stderr: typeof stderr === 'string' ? stderr : String(stderr ?? ''),
          error: error ?? null,
        });
      },
    );
  });
}

function stripAnsi(input: string): string {
  return input.replace(ANSI_ESCAPE_RE, '');
}

function parseVersionLine(stdout: string, stderr: string): string | null {
  const source = stdout.trim() ? stdout : stderr;
  if (!source) return null;
  const lines = stripAnsi(source).split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return null;
}

function looksLikeExplicitPath(commandOrPath: string): boolean {
  return (
    path.isAbsolute(commandOrPath) ||
    commandOrPath.includes('/') ||
    commandOrPath.includes('\\')
  );
}

async function isExistingFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') {
      await fs.access(filePath, fsConstants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function rankWindowsCandidate(filePath: string): number {
  const ext = path.extname(filePath).toLowerCase();
  const idx = WINDOWS_EXTENSIONS.indexOf(ext);
  return idx >= 0 ? idx : 99;
}

function getCommonDirectories(): string[] {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA ?? '';
    const appData = process.env.APPDATA ?? '';
    const userProfile = process.env.USERPROFILE ?? home;
    const dirs = [
      localAppData ? path.join(localAppData, 'agy', 'bin') : '',
      appData ? path.join(appData, 'npm') : '',
      localAppData ? path.join(localAppData, 'Programs', 'Git', 'cmd') : '',
      'C:\\Program Files\\Git\\cmd',
      'D:\\Programming\\tools\\Git\\Git\\cmd',
      userProfile ? path.join(userProfile, '.local', 'bin') : '',
      userProfile ? path.join(userProfile, '.claude', 'local') : '',
    ];
    return Array.from(new Set(dirs.filter((d) => d.length > 0)));
  }

  return Array.from(
    new Set([
      '/usr/local/bin',
      '/opt/homebrew/bin',
      path.join(home, '.local', 'bin'),
      path.join(home, '.npm-global', 'bin'),
    ]),
  );
}

export class EnvDetector {
  async detectAll(
    customPaths?: Record<string, string | undefined>,
  ): Promise<DetectedTool[]> {
    return Promise.all(
      BUILT_IN_PROBES.map(async (id) => {
        const customPath = customPaths?.[id]?.trim();
        if (customPath) {
          const customResolved = await this.resolveCustomPath(customPath);
          if (customResolved) {
            return this.buildDetectedTool(id, id, customResolved);
          }
        }
        return this.detectTool(id, id);
      }),
    );
  }

  async detectTool(
    id: string,
    commandOrPath: string,
  ): Promise<DetectedTool> {
    const trimmed = commandOrPath.trim();
    const resolved = await this.resolveExecutable(trimmed);
    if (!resolved) {
      return {
        id,
        command: trimmed || id,
        resolvedPath: null,
        available: false,
        version: null,
        source: 'not-found',
        checkedAt: new Date().toISOString(),
        error: trimmed
          ? `Executable not found: ${trimmed}`
          : 'Command or path is empty',
      };
    }

    return this.buildDetectedTool(id, trimmed || id, resolved);
  }

  async resolveExecutable(
    commandOrPath: string,
  ): Promise<ResolvedExecutable | null> {
    const trimmed = commandOrPath.trim();
    if (!trimmed) return null;

    if (looksLikeExplicitPath(trimmed)) {
      return this.resolveCustomPath(trimmed);
    }

    const fromPath = await this.findInSystemPath(trimmed);
    if (fromPath) {
      return { path: fromPath, source: 'path' };
    }

    const fromCommon = await this.findInCommonDirs(trimmed);
    if (fromCommon) {
      return { path: fromCommon, source: 'common-dir' };
    }

    return null;
  }

  private async resolveCustomPath(
    customPath: string,
  ): Promise<ResolvedExecutable | null> {
    const resolved = path.resolve(customPath);
    if (await isExistingFile(resolved)) {
      return { path: resolved, source: 'custom' };
    }
    return null;
  }

  private async findInSystemPath(command: string): Promise<string | null> {
    const locator = process.platform === 'win32' ? 'where.exe' : 'which';
    const result = await execFileAsync(locator, [command]);
    if (result.error || !result.stdout.trim()) {
      return null;
    }

    const candidates = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (process.platform !== 'win32') {
      for (const candidate of candidates) {
        if (await isExistingFile(candidate)) {
          return candidate;
        }
      }
      return null;
    }

    const existing: string[] = [];
    for (const candidate of candidates) {
      const ext = path.extname(candidate).toLowerCase();
      if (ext === '.ps1') continue;
      if (await isExistingFile(candidate)) {
        existing.push(candidate);
      }
    }

    if (existing.length === 0) return null;

    const preferred = existing.filter((c) => rankWindowsCandidate(c) < 99);
    const pool = preferred.length > 0 ? preferred : existing;
    pool.sort((a, b) => rankWindowsCandidate(a) - rankWindowsCandidate(b));
    return pool[0] ?? null;
  }

  private async findInCommonDirs(command: string): Promise<string | null> {
    const dirs = getCommonDirectories();
    const hasExt = path.extname(command).length > 0;

    for (const dir of dirs) {
      if (process.platform === 'win32') {
        const candidates = hasExt
          ? [path.join(dir, command)]
          : WINDOWS_EXTENSIONS.map((ext) => path.join(dir, `${command}${ext}`));
        for (const candidate of candidates) {
          if (await isExistingFile(candidate)) {
            return candidate;
          }
        }
      } else {
        const candidate = path.join(dir, command);
        if (await isExistingFile(candidate)) {
          return candidate;
        }
      }
    }

    return null;
  }

  private async buildDetectedTool(
    id: string,
    command: string,
    resolved: ResolvedExecutable,
  ): Promise<DetectedTool> {
    const { version, error } = await this.probeVersion(resolved.path);
    const tool: DetectedTool = {
      id,
      command,
      resolvedPath: resolved.path,
      available: true,
      version,
      source: resolved.source,
      checkedAt: new Date().toISOString(),
    };
    if (error) {
      tool.error = error;
    }
    return tool;
  }

  private async probeVersion(
    resolvedPath: string,
  ): Promise<{ version: string | null; error?: string }> {
    const isWinCmdOrBat =
      process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolvedPath);

    const result = isWinCmdOrBat
      ? await execFileAsync(
          process.env.ComSpec || 'cmd.exe',
          ['/d', '/c', resolvedPath, '--version'],
          EXEC_TIMEOUT_MS,
        )
      : await execFileAsync(resolvedPath, ['--version'], EXEC_TIMEOUT_MS);

    const version = parseVersionLine(result.stdout, result.stderr);
    if (result.error) {
      return {
        version: null,
        error: result.error.message || 'Failed to read version',
      };
    }

    return { version };
  }
}
