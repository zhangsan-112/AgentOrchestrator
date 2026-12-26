import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import {
  AlertTriangle,
  Check,
  CornerDownLeft,
  ExternalLink,
  Send,
  TerminalSquare,
  X,
} from 'lucide-react';
import type { WorkerRunStatus } from '../../shared/types';

export interface EmbeddedPtyTerminalProps {
  sessionId: string;
  messageId: string;
  status: WorkerRunStatus;
  awaitingConfirmation?: boolean;
  confirmationHint?: string;
  onSendInput: (messageId: string, data: string) => void;
  onOpenInFullTerminal?: (sessionId: string) => void;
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

function isInteractiveStatus(status: WorkerRunStatus): boolean {
  return status === 'running' || status === 'awaiting-confirmation';
}

function getStatusDotClass(status: WorkerRunStatus, awaiting?: boolean): string {
  if (awaiting || status === 'awaiting-confirmation') {
    return 'animate-pulse bg-[#F59E0B]';
  }
  switch (status) {
    case 'running':
      return 'animate-pulse bg-[#10B981]';
    case 'completed':
      return 'bg-[#10B981]';
    case 'failed':
      return 'bg-rose-400';
    default:
      return 'bg-[#64748B]';
  }
}

function getStatusLabel(status: WorkerRunStatus, awaiting?: boolean): string {
  if (awaiting || status === 'awaiting-confirmation') return '等待确认';
  switch (status) {
    case 'queued':
      return '排队中';
    case 'running':
      return '交互运行中';
    case 'completed':
      return '已结束';
    case 'failed':
      return '异常退出';
    case 'cancelled':
      return '已取消';
  }
}

export function EmbeddedPtyTerminal({
  sessionId,
  messageId,
  status,
  awaitingConfirmation = false,
  confirmationHint,
  onSendInput,
  onOpenInFullTerminal,
}: EmbeddedPtyTerminalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const isHydratingRef = useRef(false);
  const pendingChunksRef = useRef<string[]>([]);
  const statusRef = useRef<WorkerRunStatus>(status);
  const messageIdRef = useRef(messageId);
  const onSendInputRef = useRef(onSendInput);

  const [replyText, setReplyText] = useState('');

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    messageIdRef.current = messageId;
  }, [messageId]);

  useEffect(() => {
    onSendInputRef.current = onSendInput;
  }, [onSendInput]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      theme: XTERM_THEME,
      fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, monospace',
      fontSize: 12,
      lineHeight: 1.25,
      cursorBlink: true,
      convertEol: false,
      scrollback: 3000,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;
    pendingChunksRef.current = [];
    isHydratingRef.current = true;

    const fitAndResize = (syncPty: boolean) => {
      if (!container || !terminalRef.current || !fitAddonRef.current) return;
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      try {
        fitAddon.fit();
        if (
          syncPty &&
          isInteractiveStatus(statusRef.current) &&
          window.orchestrator
        ) {
          void window.orchestrator.pty
            .resize(sessionId, Math.max(2, term.cols), Math.max(1, term.rows))
            .catch(() => {});
        }
      } catch {
        // Ignore transient fit errors while card expands/collapses
      }
    };

    const onInputDisposable = term.onData((data) => {
      if (!isInteractiveStatus(statusRef.current)) return;
      onSendInputRef.current(messageIdRef.current, data);
    });

    const unsubscribeData = window.orchestrator?.pty.onData((event) => {
      if (event.sessionId !== sessionId) return;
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

    let cancelled = false;
    fitAndResize(false);

    if (window.orchestrator) {
      window.orchestrator.pty
        .getBuffer(sessionId)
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
        })
        .catch(() => {
          if (cancelled) return;
          pendingChunksRef.current = [];
          isHydratingRef.current = false;
          fitAndResize(true);
        });
    } else {
      isHydratingRef.current = false;
    }

    return () => {
      cancelled = true;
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
  }, [sessionId]);

  const handleQuickReply = (e: FormEvent) => {
    e.preventDefault();
    if (!replyText.trim() && replyText.length === 0) return;
    onSendInput(messageId, `${replyText}\r`);
    setReplyText('');
  };

  const shortSessionId = sessionId.slice(0, 8);
  const interactive = isInteractiveStatus(status);

  return (
    <div
      className={`mt-2.5 overflow-hidden rounded-lg border bg-[#F8FAFC] ${
        awaitingConfirmation
          ? 'border-[#F59E0B]/70 shadow-[0_0_0_1px_rgba(245,158,11,0.2)]'
          : 'border-[#E5E7EB]'
      }`}
    >
      {/* Amber interactive confirmation strip */}
      {awaitingConfirmation && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-xs text-amber-700">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 animate-pulse text-[#F59E0B]" />
              <span className="truncate font-medium">
                {confirmationHint || '检测到交互确认提示'}
              </span>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onSendInput(messageId, 'y\r')}
                className="inline-flex items-center gap-1 rounded border border-[#10B981]/50 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-[#059669] transition hover:bg-[#10B981]/30"
              >
                <Check className="h-3 w-3" />
                同意 (y)
              </button>
              <button
                type="button"
                onClick={() => onSendInput(messageId, 'n\r')}
                className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 transition hover:bg-rose-500/25"
              >
                <X className="h-3 w-3" />
                拒绝 (n)
              </button>
              <button
                type="button"
                onClick={() => onSendInput(messageId, '\r')}
                className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 transition hover:bg-[#F59E0B]/25"
              >
                <CornerDownLeft className="h-3 w-3" />
                回车 (Enter)
              </button>
            </div>
          </div>

          <form
            onSubmit={handleQuickReply}
            className="mt-2 flex items-center gap-1.5"
          >
            <input
              type="text"
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="输入自定义回复后按回车发送…"
              className="min-w-0 flex-1 rounded border border-amber-200 bg-[#F8FAFC] px-2.5 py-1 text-[11px] text-[#0F172A] placeholder-[#64748B] focus:border-[#F59E0B] focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1 rounded bg-[#F59E0B] px-2.5 py-1 text-[11px] font-medium text-[#0B0E14] transition hover:bg-amber-400"
            >
              <Send className="h-3 w-3" />
              发送
            </button>
          </form>
        </div>
      )}

      {/* Subtle top micro-toolbar */}
      <div className="flex h-7 items-center justify-between gap-2 border-b border-[#E5E7EB] bg-white px-2.5 text-[10px]">
        <div className="flex min-w-0 items-center gap-2 text-[#94A3B8]">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${getStatusDotClass(status, awaitingConfirmation)}`}
          />
          <TerminalSquare className="h-3 w-3 shrink-0 text-[#64748B]" />
          <span className="font-mono text-[#334155]">{shortSessionId}</span>
          <span className="text-[#64748B]">·</span>
          <span
            className={
              awaitingConfirmation ? 'text-amber-700' : 'text-[#94A3B8]'
            }
          >
            {getStatusLabel(status, awaitingConfirmation)}
          </span>
          {!interactive && (
            <span className="rounded border border-[#E5E7EB] bg-[#F3F5F8] px-1 py-0 text-[9px] text-[#64748B]">
              只读
            </span>
          )}
        </div>

        {onOpenInFullTerminal && (
          <button
            type="button"
            onClick={() => onOpenInFullTerminal(sessionId)}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-[#E5E7EB] bg-[#F3F5F8] px-1.5 py-0.5 text-[10px] font-medium text-[#334155] transition hover:border-[#3B82F6]/50 hover:text-[#0F172A]"
          >
            <ExternalLink className="h-2.5 w-2.5" />
            在独立终端打开
          </button>
        )}
      </div>

      {/* Embedded xterm.js viewport */}
      <div className="h-[240px] w-full bg-[#F8FAFC]">
        <div ref={containerRef} className="terminal-host" />
      </div>
    </div>
  );
}

export default EmbeddedPtyTerminal;
