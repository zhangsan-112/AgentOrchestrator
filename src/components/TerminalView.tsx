import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import {
  Eraser,
  Play,
  Plus,
  Square,
  TerminalSquare,
  X,
} from 'lucide-react';
import type {
  AgentRegistrySnapshot,
  DetectedTool,
  PtySessionInfo,
} from '../../shared/types';
import { findDetectedTool } from './AgentStatusSidebar';

export interface TerminalViewProps {
  sessions: PtySessionInfo[];
  activeSessionId: string | null;
  registry: AgentRegistrySnapshot | null;
  detectedTools: Record<string, DetectedTool>;
  onSelectSession: (sessionId: string) => void;
  onCloseTab: (sessionId: string) => void;
  onKillSession: (sessionId: string) => void;
  onOpenShell: () => void;
  onLaunchAgent: (
    kind: 'person' | 'worker',
    agentId: string,
    mode: 'interactive' | 'login',
  ) => void;
}

const XTERM_THEME = {
  background: '#F8FAFC',
  foreground: '#0F172A',
  cursor: '#2563EB',
  cursorAccent: '#FFFFFF',
  selectionBackground: '#BFDBFE',
  selectionForeground: '#0F172A',
  black: '#0F172A',
  red: '#DC2626',
  green: '#059669',
  yellow: '#B45309',
  blue: '#2563EB',
  magenta: '#7C3AED',
  cyan: '#0891B2',
  white: '#E2E8F0',
  brightBlack: '#64748B',
  brightRed: '#EF4444',
  brightGreen: '#10B981',
  brightYellow: '#D97706',
  brightBlue: '#3B82F6',
  brightMagenta: '#8B5CF6',
  brightCyan: '#06B6D4',
  brightWhite: '#F8FAFC',
};

export function TerminalView({
  sessions,
  activeSessionId,
  registry,
  detectedTools,
  onSelectSession,
  onCloseTab,
  onKillSession,
  onOpenShell,
  onLaunchAgent,
}: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  const activeSessionStatusRef = useRef<PtySessionInfo['status'] | null>(null);
  const isHydratingRef = useRef(false);
  const pendingChunksRef = useRef<string[]>([]);

  const activeSession =
    sessions.find((session) => session.sessionId === activeSessionId) ?? null;

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
    activeSessionStatusRef.current = activeSession?.status ?? null;
  }, [activeSessionId, activeSession?.status]);

  // Helper to safely fit xterm and notify main process of new dimensions
  const fitAndResize = (syncPty: boolean) => {
    const container = containerRef.current;
    const term = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    if (!container || !term || !fitAddon) return;
    if (container.clientWidth === 0 || container.clientHeight === 0) return;

    try {
      fitAddon.fit();
      const sid = activeSessionIdRef.current;
      if (
        syncPty &&
        sid &&
        activeSessionStatusRef.current === 'running' &&
        window.orchestrator
      ) {
        void window.orchestrator.pty
          .resize(sid, Math.max(2, term.cols), Math.max(1, term.rows))
          .catch(() => {});
      }
    } catch {
      // Ignore fit errors during transient layout transitions
    }
  };

  // Mount xterm once and wire global PTY data + ResizeObserver
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      theme: XTERM_THEME,
      fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      convertEol: false,
      scrollback: 5000,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;

    const onInputDisposable = term.onData((data) => {
      const sid = activeSessionIdRef.current;
      if (!sid || activeSessionStatusRef.current !== 'running') return;
      if (!window.orchestrator) return;
      void window.orchestrator.pty.write(sid, data).catch(() => {});
    });

    const unsubscribeData = window.orchestrator?.pty.onData((event) => {
      if (event.sessionId !== activeSessionIdRef.current) return;
      if (isHydratingRef.current) {
        pendingChunksRef.current.push(event.data);
        return;
      }
      term.write(event.data);
    });

    let resizeTimer: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
      }
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        fitAndResize(true);
      }, 60);
    });
    resizeObserver.observe(container);

    // Initial fit
    fitAndResize(false);

    return () => {
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
      }
      resizeObserver.disconnect();
      unsubscribeData?.();
      onInputDisposable.dispose();
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, []);

  // Hydrate terminal buffer whenever active session changes
  useEffect(() => {
    const term = terminalRef.current;
    if (!term) return;

    term.reset();
    pendingChunksRef.current = [];

    if (!activeSessionId || !window.orchestrator) {
      isHydratingRef.current = false;
      return;
    }

    let cancelled = false;
    isHydratingRef.current = true;

    window.orchestrator.pty
      .getBuffer(activeSessionId)
      .then((buffer) => {
        if (cancelled) return;
        if (buffer) {
          term.write(buffer);
        }
        const pending = pendingChunksRef.current.join('');
        pendingChunksRef.current = [];
        isHydratingRef.current = false;
        if (pending && (!buffer || !buffer.endsWith(pending))) {
          term.write(pending);
        }
        fitAndResize(true);
        term.focus();
      })
      .catch(() => {
        if (cancelled) return;
        pendingChunksRef.current = [];
        isHydratingRef.current = false;
        fitAndResize(true);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSessionId]);

  const handleClear = () => {
    terminalRef.current?.clear();
    terminalRef.current?.focus();
  };

  // Available quick-launch agents for empty state
  const quickLaunchAgents = [
    ...(registry?.personAgents
      .filter(
        (a) =>
          a.providerType === 'cli' &&
          findDetectedTool(a, detectedTools)?.available,
      )
      .map((a) => ({ kind: 'person' as const, id: a.id, name: a.name })) ?? []),
    ...(registry?.workerAgents
      .filter((w) => findDetectedTool(w, detectedTools)?.available)
      .map((w) => ({ kind: 'worker' as const, id: w.id, name: w.name })) ?? []),
  ].slice(0, 6);

  return (
    <section className="flex h-full flex-1 flex-col min-w-0 bg-[#F8FAFC]">
      {/* Tab Bar */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#E5E7EB] bg-white px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1">
          {sessions.map((session) => {
            const isSelected = session.sessionId === activeSessionId;
            const isRunning = session.status === 'running';
            return (
              <div
                key={session.sessionId}
                onClick={() => onSelectSession(session.sessionId)}
                role="tab"
                aria-selected={isSelected}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectSession(session.sessionId);
                  }
                }}
                className={`group flex shrink-0 cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1 text-xs transition ${
                  isSelected
                    ? 'border-[#3B82F6]/50 bg-[#F3F5F8] text-[#0F172A]'
                    : 'border-transparent bg-transparent text-[#94A3B8] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    isRunning ? 'animate-pulse bg-[#10B981]' : 'bg-[#64748B]'
                  }`}
                />
                <span className="max-w-[160px] truncate font-medium">
                  {session.title}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(session.sessionId);
                  }}
                  title="关闭标签页"
                  aria-label={`关闭 ${session.title}`}
                  className="rounded p-0.5 text-[#64748B] opacity-70 transition hover:bg-[#273244] hover:text-[#0F172A] hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenShell}
          className="ml-2 inline-flex shrink-0 items-center gap-1 rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-2.5 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[#3B82F6]/60 hover:text-[#0F172A]"
        >
          <Plus className="h-3.5 w-3.5" />
          本地终端
        </button>
      </div>

      {/* Active Session Toolbar */}
      {activeSession && (
        <div className="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-[#E5E7EB] bg-[#0D1119] px-3 text-[11px]">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                activeSession.status === 'running'
                  ? 'border-emerald-200 bg-emerald-50 text-[#059669]'
                  : activeSession.status === 'paused'
                    ? 'border-amber-200 bg-amber-50 text-[#B45309]'
                    : 'border-[#CBD5E1] bg-[#F1F5F9]/60 text-[#94A3B8]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  activeSession.status === 'running'
                    ? 'bg-[#10B981]'
                    : activeSession.status === 'paused'
                      ? 'animate-pulse bg-[#F59E0B]'
                      : 'bg-[#64748B]'
                }`}
              />
              {activeSession.status === 'running'
                ? '运行中'
                : activeSession.status === 'paused'
                  ? activeSession.pausedReason === 'timeout'
                    ? '已熔断暂停 · 超时'
                    : activeSession.pausedReason === 'error-loop'
                      ? '已熔断暂停 · 死循环'
                      : '已熔断暂停'
                  : `已退出 (${activeSession.exitCode ?? 0})`}
            </span>

            <span className="shrink-0 font-mono text-[#94A3B8]">
              PID {activeSession.pid}
            </span>

            <span
              className="truncate font-mono text-[#64748B]"
              title={activeSession.cwd}
            >
              {activeSession.cwd}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] bg-[#F3F5F8] px-2 py-0.5 text-[11px] text-[#94A3B8] transition hover:text-[#0F172A]"
            >
              <Eraser className="h-3 w-3" />
              清屏
            </button>
            <button
              type="button"
              disabled={activeSession.status !== 'running'}
              onClick={() => onKillSession(activeSession.sessionId)}
              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] text-rose-600 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Square className="h-3 w-3" />
              终止进程
            </button>
          </div>
        </div>
      )}

      {/* Terminal Viewport (always mounted to preserve xterm instance) */}
      <div className="relative flex-1 min-h-0 overflow-hidden bg-[#F8FAFC]">
        <div
          ref={containerRef}
          className={`terminal-host ${activeSession ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        />

        {/* Empty State Overlay */}
        {!activeSession && (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F3F5F8]">
              <TerminalSquare className="h-6 w-6 text-[#3B82F6]" />
            </div>
            <h3 className="text-sm font-semibold text-[#0F172A]">
              尚无活动终端会话
            </h3>
            <p className="mt-1 max-w-sm text-xs text-[#64748B]">
              从左侧栏启动官方 CLI Agent 或执行官方登录，也可以直接打开一个本地终端。
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onOpenShell}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#3B82F6] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#2563EB]"
              >
                <Plus className="h-3.5 w-3.5" />
                打开本地终端
              </button>
              {quickLaunchAgents.map((agent) => (
                <button
                  key={`${agent.kind}:${agent.id}`}
                  type="button"
                  onClick={() =>
                    onLaunchAgent(agent.kind, agent.id, 'interactive')
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-3 py-1.5 text-xs font-medium text-[#334155] transition hover:border-[#10B981]/50 hover:text-[#0F172A]"
                >
                  <Play className="h-3 w-3 text-[#10B981]" />
                  {agent.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export default TerminalView;
