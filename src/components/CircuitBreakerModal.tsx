import { useEffect } from 'react';
import {
  AlertOctagon,
  Clock,
  Repeat,
  ShieldAlert,
  TerminalSquare,
  X,
} from 'lucide-react';
import type { CircuitBreakerEvent } from '../../shared/types';

export interface CircuitBreakerModalProps {
  event: CircuitBreakerEvent | null;
  onInspectTerminal: (sessionId: string) => void;
  onDismiss: () => void;
}

function formatDateTime(raw: string): string {
  try {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    return d.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return raw;
  }
}

export function CircuitBreakerModal({
  event,
  onInspectTerminal,
  onDismiss,
}: CircuitBreakerModalProps) {
  useEffect(() => {
    if (!event) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [event, onDismiss]);

  if (!event) return null;

  const isTimeout = event.reason === 'timeout';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="circuit-breaker-title"
      aria-describedby="circuit-breaker-detail"
      onClick={onDismiss}
    >
      <div
        className={`w-full max-w-xl overflow-hidden rounded-xl border bg-white shadow-2xl ${
          isTimeout
            ? 'border-[#F59E0B]/60 shadow-[0_0_40px_rgba(245,158,11,0.18)]'
            : 'border-[#F43F5E]/65 shadow-[0_0_40px_rgba(244,63,94,0.22)]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`flex items-start justify-between gap-3 border-b px-5 py-4 ${
            isTimeout
              ? 'border-[#F59E0B]/30 bg-amber-50'
              : 'border-[#F43F5E]/30 bg-rose-50'
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                isTimeout
                  ? 'border-[#F59E0B]/50 bg-[#F59E0B]/20 text-[#B45309]'
                  : 'border-[#F43F5E]/50 bg-[#F43F5E]/20 text-rose-600'
              }`}
            >
              {isTimeout ? (
                <Clock className="h-5 w-5" />
              ) : (
                <AlertOctagon className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    isTimeout
                      ? 'border-[#F59E0B]/50 bg-[#F59E0B]/20 text-[#92400E]'
                      : 'border-[#F43F5E]/50 bg-[#F43F5E]/20 text-[#FECDD3]'
                  }`}
                >
                  <ShieldAlert className="h-3 w-3" />
                  安全熔断已触发
                </span>
                <span
                  className={`font-mono text-[10px] font-medium ${
                    isTimeout ? 'text-[#B45309]' : 'text-rose-600'
                  }`}
                >
                  {isTimeout ? '单任务超时自动暂停' : '死循环报错自动挂起'}
                </span>
              </div>
              <h2
                id="circuit-breaker-title"
                className="mt-1.5 text-sm font-semibold text-[#0F172A]"
              >
                {event.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="关闭熔断告警弹窗"
            className="rounded-lg p-1 text-[#94A3B8] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 px-5 py-4">
          <div className="grid grid-cols-1 gap-2 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-3 text-xs sm:grid-cols-2">
            <div>
              <div className="text-[10px] text-[#64748B]">会话 ID</div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-[#334155]">
                {event.sessionId}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#64748B]">触发 Agent</div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-[#334155]">
                {event.agentId || 'unknown'}
              </div>
            </div>
            <div className="sm:col-span-2">
              <div className="text-[10px] text-[#64748B]">触发时间</div>
              <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8]">
                {formatDateTime(event.triggeredAt)}
              </div>
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium text-[#94A3B8]">
              熔断原因详情
            </div>
            <p
              id="circuit-breaker-detail"
              className="rounded-lg border border-[#E5E7EB] bg-[#F3F5F8] px-3 py-2.5 text-xs leading-relaxed text-[#0F172A]"
            >
              {event.detail}
            </p>
          </div>

          {!isTimeout && (event.errorSignature || event.repeatCount !== undefined) && (
            <div className="rounded-lg border border-[#F43F5E]/35 bg-[#F43F5E]/[0.07] p-3">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-600">
                  <Repeat className="h-3.5 w-3.5" />
                  归一化错误签名
                </span>
                {typeof event.repeatCount === 'number' && (
                  <span className="rounded-full border border-[#F43F5E]/45 bg-[#F43F5E]/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#FECDD3]">
                    连续出现 {event.repeatCount} 次
                  </span>
                )}
              </div>
              {event.errorSignature && (
                <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[#FECDD3]">
                  {event.errorSignature}
                </pre>
              )}
            </div>
          )}

          <p className="text-[11px] leading-relaxed text-[#64748B]">
            为防止额度空耗与进程失控，该 PTY 进程已被自动终止/挂起，相关事件已写入本地审计日志。你可以直接打开对应终端查看现场输出。
          </p>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] bg-[#F8FAFC] px-5 py-3">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-3.5 py-1.5 text-xs font-medium text-[#334155] transition hover:border-[#CBD5E1] hover:text-[#0F172A]"
          >
            确认并关闭
          </button>
          <button
            type="button"
            onClick={() => onInspectTerminal(event.sessionId)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#3B82F6]/50 bg-[#EFF6FF] px-3.5 py-1.5 text-xs font-medium text-[#1D4ED8] transition hover:bg-[#3B82F6]/30 hover:text-[#0F172A]"
          >
            <TerminalSquare className="h-3.5 w-3.5" />
            打开终端排查
          </button>
        </div>
      </div>
    </div>
  );
}

export default CircuitBreakerModal;
