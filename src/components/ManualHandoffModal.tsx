import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Database,
  Loader2,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  DetectedTool,
  ManualHandoffInput,
  SharedMemoryDocument,
  WorkerAgentConfig,
} from '../../shared/types';
import { findDetectedTool } from './AgentStatusSidebar';

export interface ManualHandoffModalProps {
  isOpen: boolean;
  projectPath: string;
  workers: WorkerAgentConfig[];
  detectedTools: Record<string, DetectedTool>;
  initialTargetWorkerId?: string;
  sourceMessage?: ChatMessage | null;
  lastExecutorName?: string | null;
  isBusy: boolean;
  onClose: () => void;
  onConfirm: (input: ManualHandoffInput) => Promise<void>;
}

interface WorkerCardPalette {
  selectedBorder: string;
  selectedBg: string;
  ring: string;
  badgeClass: string;
}

function getWorkerCardPalette(workerId: string): WorkerCardPalette {
  const key = workerId.toLowerCase();
  if (key.includes('codex')) {
    return {
      selectedBorder: 'border-[#10B981]/70',
      selectedBg: 'bg-emerald-50',
      ring: 'ring-1 ring-[#10B981]/35',
      badgeClass: 'border-emerald-200 bg-emerald-50 text-[#059669]',
    };
  }
  if (key.includes('antigravity') || key.includes('agy')) {
    return {
      selectedBorder: 'border-cyan-400/70',
      selectedBg: 'bg-cyan-500/10',
      ring: 'ring-1 ring-cyan-400/35',
      badgeClass: 'border-cyan-500/35 bg-cyan-500/12 text-sky-700',
    };
  }
  if (key.includes('claude')) {
    return {
      selectedBorder: 'border-[#F59E0B]/70',
      selectedBg: 'bg-amber-50',
      ring: 'ring-1 ring-[#F59E0B]/35',
      badgeClass: 'border-amber-200 bg-amber-50 text-amber-700',
    };
  }
  return {
    selectedBorder: 'border-[#8B5CF6]/70',
    selectedBg: 'bg-violet-50',
    ring: 'ring-1 ring-[#8B5CF6]/35',
    badgeClass: 'border-violet-200 bg-violet-50 text-[#7C3AED]',
  };
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function ManualHandoffModal({
  isOpen,
  projectPath,
  workers,
  detectedTools,
  initialTargetWorkerId,
  sourceMessage,
  lastExecutorName,
  isBusy,
  onClose,
  onConfirm,
}: ManualHandoffModalProps) {
  const selectableWorkers = useMemo(
    () => workers.filter((w) => w.enabled),
    [workers],
  );

  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const [includeSharedMemory, setIncludeSharedMemory] = useState(true);
  const [note, setNote] = useState('');
  const [memoryDoc, setMemoryDoc] = useState<SharedMemoryDocument | null>(null);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Initialize form state when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setNote('');
    setIncludeSharedMemory(true);
    setSubmitError(null);

    if (
      initialTargetWorkerId &&
      selectableWorkers.some((w) => w.id === initialTargetWorkerId)
    ) {
      setSelectedWorkerId(initialTargetWorkerId);
      return;
    }

    const sourceWorkerId = sourceMessage?.workerId;
    const candidate =
      selectableWorkers.find(
        (w) =>
          w.id !== sourceWorkerId &&
          Boolean(findDetectedTool(w, detectedTools)?.available),
      ) ??
      selectableWorkers.find((w) => w.id !== sourceWorkerId) ??
      selectableWorkers[0];

    setSelectedWorkerId(candidate?.id ?? '');
  }, [
    isOpen,
    initialTargetWorkerId,
    sourceMessage?.workerId,
    selectableWorkers,
    detectedTools,
  ]);

  // Fetch live shared memory preview when opened
  useEffect(() => {
    if (!isOpen) return;
    const trimmedPath = projectPath.trim();
    const api = window.orchestrator;
    if (!api || !trimmedPath) {
      setMemoryDoc(null);
      setMemoryError(null);
      setMemoryLoading(false);
      return;
    }

    let cancelled = false;
    setMemoryLoading(true);
    setMemoryError(null);

    api.memory
      .readSharedMemory(trimmedPath)
      .then((doc) => {
        if (cancelled) return;
        setMemoryDoc(doc);
      })
      .catch((err) => {
        if (cancelled) return;
        setMemoryDoc(null);
        setMemoryError(getErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setMemoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, projectPath]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  const sourceLabel = useMemo(() => {
    if (sourceMessage) {
      return `来源：${sourceMessage.senderName} 执行卡片`;
    }
    if (lastExecutorName) {
      return `来源：当前会话 (${lastExecutorName})`;
    }
    return '来源：项目共享记忆';
  }, [sourceMessage, lastExecutorName]);

  const memoryStats = useMemo(() => {
    const content = memoryDoc?.content ?? '';
    const trimmed = content.trim();
    if (!memoryDoc?.exists || !trimmed) {
      return { empty: true, lineCount: 0, preview: '' };
    }
    const lines = content.split(/\r?\n/);
    const previewLines = lines.slice(0, 14);
    const suffix =
      lines.length > 14 ? `\n...（其余 ${lines.length - 14} 行已折叠）` : '';
    return {
      empty: false,
      lineCount: lines.length,
      preview: `${previewLines.join('\n')}${suffix}`,
    };
  }, [memoryDoc]);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    if (!selectedWorkerId || isBusy || isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await onConfirm({
        targetWorkerId: selectedWorkerId,
        projectPath: projectPath.trim() || undefined,
        sourceMessageId: sourceMessage?.id,
        note: note.trim() || undefined,
        includeSharedMemory,
      });
    } catch (err) {
      setSubmitError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="手动接力与上下文移交"
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#E5E7EB] bg-[#F3F5F8] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]">
                <ArrowRightLeft className="h-3.5 w-3.5" />
              </div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                手动接力（上下文移交）
              </h2>
              <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-[11px] font-medium text-[#6D28D9]">
                {sourceLabel}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-[#94A3B8]">
              将当前上下文与本地共享记忆移交给指定 Worker Agent 继续执行
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="关闭弹窗"
            className="rounded-md p-1 text-[#94A3B8] transition hover:bg-[#1F2937] hover:text-[#0F172A] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Busy Warning */}
          {isBusy && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
              <span>当前有任务正在执行中，请等待完成或先停止任务后再发起移交。</span>
            </div>
          )}

          {/* Target Worker Selector */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-[#0F172A]">
                选择目标 Worker Agent
              </span>
              <span className="text-[11px] text-[#64748B]">
                共 {selectableWorkers.length} 个已启用
              </span>
            </div>

            {selectableWorkers.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#E5E7EB] bg-[#F8FAFC] px-4 py-6 text-center text-xs text-[#64748B]">
                暂无可用的 Worker Agent，请先在左侧栏启用或添加 Worker。
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {selectableWorkers.map((worker) => {
                  const tool = findDetectedTool(worker, detectedTools);
                  const available = Boolean(tool?.available);
                  const isSelected = selectedWorkerId === worker.id;
                  const palette = getWorkerCardPalette(worker.id);
                  const isSameAsSource =
                    Boolean(sourceMessage?.workerId) &&
                    sourceMessage?.workerId === worker.id;

                  return (
                    <button
                      key={worker.id}
                      type="button"
                      onClick={() => setSelectedWorkerId(worker.id)}
                      className={`group flex flex-col items-start rounded-lg border p-3 text-left transition ${
                        isSelected
                          ? `${palette.selectedBorder} ${palette.selectedBg} ${palette.ring}`
                          : 'border-[#E5E7EB] bg-[#F3F5F8] hover:border-[#CBD5E1]'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              available ? 'bg-[#10B981]' : 'bg-[#64748B]'
                            }`}
                          />
                          <span className="truncate text-xs font-semibold text-[#0F172A]">
                            {worker.name}
                          </span>
                          {isSameAsSource && (
                            <span className="shrink-0 rounded border border-[#CBD5E1] bg-[#F8FAFC] px-1 py-0 text-[9px] text-[#94A3B8]">
                              来源
                            </span>
                          )}
                        </div>
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition ${
                            isSelected
                              ? 'border-[#3B82F6] bg-[#2563EB] text-white'
                              : 'border-[#CBD5E1] bg-[#F8FAFC]'
                          }`}
                        >
                          {isSelected && <Check className="h-2.5 w-2.5" />}
                        </span>
                      </div>

                      <div className="mt-1 flex w-full items-center gap-2 text-[10px] text-[#64748B]">
                        <span
                          className={
                            available ? 'text-[#059669]' : 'text-[#64748B]'
                          }
                        >
                          {available ? '环境就绪' : '未检测到 CLI'}
                        </span>
                        <span>·</span>
                        <span className="truncate font-mono">
                          {worker.command}
                        </span>
                      </div>

                      {worker.roles.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {worker.roles.map((role) => (
                            <span
                              key={role}
                              className={`rounded border px-1.5 py-0 font-mono text-[9px] font-medium ${palette.badgeClass}`}
                            >
                              {role}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Shared Memory Checkbox & Live Preview */}
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F3F5F8] p-3">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={includeSharedMemory}
                onChange={(e) => setIncludeSharedMemory(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded border-[#CBD5E1] bg-[#F8FAFC] text-[#3B82F6] accent-[#3B82F6]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F172A]">
                    <Database className="h-3.5 w-3.5 text-[#10B981]" />
                    附带{' '}
                    <code className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-1 py-0.5 font-mono text-[10px] text-[#2563EB]">
                      .orchestrator/SHARED_MEMORY.md
                    </code>{' '}
                    共享记忆摘要
                  </span>
                  {memoryLoading ? (
                    <span className="inline-flex items-center gap-1 text-[10px] text-[#94A3B8]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      读取中…
                    </span>
                  ) : memoryError ? (
                    <span className="text-[10px] text-rose-600">读取失败</span>
                  ) : memoryStats.empty ? (
                    <span className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-1.5 py-0 text-[10px] text-[#64748B]">
                      暂无内容
                    </span>
                  ) : (
                    <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0 font-mono text-[10px] text-[#059669]">
                      {memoryStats.lineCount} 行
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  勾选后会将本地架构决策、踩坑记录与流转日志一并注入目标 Worker 上下文。
                </p>
              </div>
            </label>

            {includeSharedMemory && (
              <div className="mt-2.5 overflow-hidden rounded-md border border-[#E5E7EB] bg-[#F8FAFC]">
                <div className="flex items-center justify-between border-b border-[#E5E7EB] px-2.5 py-1 text-[10px] text-[#64748B]">
                  <span className="truncate font-mono">
                    {memoryDoc?.filePath ||
                      (projectPath
                        ? `${projectPath}/.orchestrator/SHARED_MEMORY.md`
                        : '.orchestrator/SHARED_MEMORY.md')}
                  </span>
                  <span className="shrink-0 pl-2">只读预览</span>
                </div>
                {memoryLoading ? (
                  <div className="flex items-center gap-2 px-3 py-3 text-[11px] text-[#94A3B8]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3B82F6]" />
                    正在加载共享记忆预览…
                  </div>
                ) : memoryError ? (
                  <div className="px-3 py-2.5 text-[11px] text-rose-600">
                    无法读取共享记忆：{memoryError}
                  </div>
                ) : memoryStats.empty ? (
                  <div className="px-3 py-3 text-[11px] text-[#64748B]">
                    当前项目尚无共享记忆内容（仍可继续移交，或先在顶部「共享记忆 &amp; MCP」中添加条目）。
                  </div>
                ) : (
                  <pre className="max-h-36 overflow-auto px-3 py-2 font-mono text-[11px] leading-relaxed text-[#334155]">
                    {memoryStats.preview}
                  </pre>
                )}
              </div>
            )}
          </div>

          {/* Optional Handoff Note */}
          <div>
            <label
              htmlFor="handoff-note-input"
              className="mb-1.5 block text-xs font-medium text-[#0F172A]"
            >
              交接说明
              <span className="ml-1.5 text-[11px] font-normal text-[#64748B]">
                （可选）
              </span>
            </label>
            <textarea
              id="handoff-note-input"
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="补充接力要求，例如：请基于上一轮的改动补充单元测试并检查边界条件…"
              className="w-full resize-y rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-xs leading-relaxed text-[#0F172A] placeholder-[#64748B] transition focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          {submitError && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span className="break-words">{submitError}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#F3F5F8] px-5 py-3">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3.5 py-1.5 text-xs font-medium text-[#94A3B8] transition hover:border-[#CBD5E1] hover:text-[#0F172A] disabled:opacity-40"
          >
            取消
          </button>
          <button
            type="button"
            disabled={isBusy || isSubmitting || !selectedWorkerId}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-1.5 text-xs font-medium text-white transition hover:bg-[#2563EB] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                正在移交…
              </>
            ) : (
              <>
                <ArrowRightLeft className="h-3.5 w-3.5" />
                确认移交并执行
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ManualHandoffModal;
