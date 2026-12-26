import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as path from 'node:path';

export interface WarmAgyTurnOptions {
  agyPath: string;
  cwd: string;
  prompt: string;
  onDelta?: (textDelta: string) => void;
  timeoutMs?: number;
}

export interface WarmAgyTurnResult {
  ok: boolean;
  response: string;
  exitCode: number;
  error?: string;
}

interface PendingTurn {
  resolve: (result: WarmAgyTurnResult) => void;
  onDelta?: (textDelta: string) => void;
  accumulated: string;
  timer: NodeJS.Timeout;
}

/**
 * Keeps a single warm `agy` stream-json process per working directory so
 * subsequent Antigravity turns skip the ~10-17s cold-start overhead and stream
 * text deltas directly into the chat dialog.
 */
export class WarmAgyRunner {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private activeCwd: string | null = null;
  private activeAgyPath: string | null = null;
  private isReady = false;
  private readyResolvers: Array<(ready: boolean) => void> = [];
  private stdoutBuf = '';
  private pendingTurn: PendingTurn | null = null;

  private normalizePath(p: string): string {
    return path.resolve(p).toLowerCase();
  }

  private resetProcess(reason?: string): void {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // Ignore cleanup errors
      }
      this.proc = null;
    }
    this.activeCwd = null;
    this.activeAgyPath = null;
    this.isReady = false;
    this.stdoutBuf = '';

    const waiters = this.readyResolvers.splice(0);
    for (const resolve of waiters) {
      resolve(false);
    }

    if (this.pendingTurn) {
      const turn = this.pendingTurn;
      this.pendingTurn = null;
      clearTimeout(turn.timer);
      turn.resolve({
        ok: false,
        response: turn.accumulated.trim(),
        exitCode: 1,
        error: reason || 'Antigravity 常驻会话已断开',
      });
    }
  }

  private async ensureWarmProcess(
    agyPath: string,
    cwd: string,
  ): Promise<boolean> {
    const normCwd = this.normalizePath(cwd);
    const normAgy = this.normalizePath(agyPath);

    if (
      this.proc &&
      !this.proc.killed &&
      this.proc.exitCode === null &&
      this.activeCwd === normCwd &&
      this.activeAgyPath === normAgy
    ) {
      if (this.isReady) return true;
      return new Promise<boolean>((resolve) => {
        this.readyResolvers.push(resolve);
      });
    }

    this.resetProcess();

    const proc = spawn(
      agyPath,
      [
        '--disable-slash-commands',
        '--effort',
        'low',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '-p',
        '',
      ],
      {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );

    this.proc = proc;
    this.activeCwd = normCwd;
    this.activeAgyPath = normAgy;
    this.isReady = false;
    this.stdoutBuf = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      this.stdoutBuf += chunk.toString('utf8');
      const lines = this.stdoutBuf.split('\n');
      this.stdoutBuf = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        this.handleEventLine(line);
      }
    });

    proc.on('error', (err) => {
      this.resetProcess(err.message);
    });

    proc.on('exit', () => {
      this.resetProcess('Antigravity 进程已退出');
    });

    return new Promise<boolean>((resolve) => {
      const initTimer = setTimeout(() => {
        if (!this.isReady) {
          this.resetProcess('Antigravity 常驻进程初始化超时');
          resolve(false);
        }
      }, 25_000);

      this.readyResolvers.push((ok) => {
        clearTimeout(initTimer);
        resolve(ok);
      });
    });
  }

  private handleEventLine(line: string): void {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    const ev = obj.event;
    if (ev === 'init') {
      this.isReady = true;
      const waiters = this.readyResolvers.splice(0);
      for (const resolve of waiters) {
        resolve(true);
      }
      return;
    }

    if (ev === 'step_update' && this.pendingTurn) {
      const step = obj.step_update as Record<string, unknown> | undefined;
      if (
        step &&
        step.step_type === 'agent_response' &&
        typeof step.text_delta === 'string' &&
        step.text_delta.length > 0
      ) {
        this.pendingTurn.accumulated += step.text_delta;
        this.pendingTurn.onDelta?.(step.text_delta);
      }
      return;
    }

    if (ev === 'result' && this.pendingTurn) {
      const turn = this.pendingTurn;
      this.pendingTurn = null;
      clearTimeout(turn.timer);
      const res = obj.result as Record<string, unknown> | undefined;
      const status = typeof res?.status === 'string' ? res.status : '';
      const responseText =
        typeof res?.response === 'string' && res.response.trim()
          ? res.response.trim()
          : turn.accumulated.trim();
      const errText =
        typeof res?.error === 'string' && res.error.trim()
          ? res.error.trim()
          : undefined;
      const ok = status === 'SUCCESS' || (!errText && responseText.length > 0);
      turn.resolve({
        ok,
        response: responseText,
        exitCode: ok ? 0 : 1,
        error: ok ? undefined : errText || 'Antigravity 执行失败',
      });
    }
  }

  async runTurn(options: WarmAgyTurnOptions): Promise<WarmAgyTurnResult> {
    const ready = await this.ensureWarmProcess(options.agyPath, options.cwd);
    if (!ready || !this.proc || !this.proc.stdin.writable) {
      return {
        ok: false,
        response: '',
        exitCode: 1,
        error: '无法启动 Antigravity 常驻会话',
      };
    }

    const timeoutMs = options.timeoutMs ?? 120_000;
    return new Promise<WarmAgyTurnResult>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingTurn) {
          this.resetProcess('Antigravity 响应超时');
        }
      }, timeoutMs);

      this.pendingTurn = {
        resolve,
        onDelta: options.onDelta,
        accumulated: '',
        timer,
      };

      const payload = JSON.stringify({
        event: 'user',
        message: {
          content: options.prompt,
          text: options.prompt,
        },
      });
      this.proc!.stdin.write(`${payload}\n`);
    });
  }

  cancelActiveTurn(): void {
    if (this.pendingTurn) {
      this.resetProcess('任务已取消');
    }
  }

  dispose(): void {
    this.resetProcess('会话已关闭');
  }
}
