import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Edit3,
  Eye,
  FileText,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  McpConfigSnippet,
  MemoryTaskRecord,
  SharedMemoryDocument,
  SharedMemorySection,
} from '../../shared/types';
import { MarkdownContent } from './MarkdownContent';

export interface MemoryAndMcpModalProps {
  isOpen: boolean;
  projectPath: string;
  onClose: () => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const SECTION_OPTIONS: Array<{
  value: SharedMemorySection;
  label: string;
  hint: string;
}> = [
  { value: 'architecture', label: '架构决策', hint: '模块划分、接口约定与技术选型' },
  { value: 'modified_files', label: '已修改文件', hint: '关键文件变更路径与作用摘要' },
  { value: 'pitfalls', label: '踩坑记录', hint: '已排查的问题、兼容性陷阱与规避方案' },
  { value: 'handoff_log', label: '任务流转记录', hint: '跨 Agent 交接摘要与下一步待办' },
];

function formatDateTime(raw: string): string {
  try {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    return d.toLocaleString('zh-CN', {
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

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function MemoryAndMcpModal({
  isOpen,
  projectPath,
  onClose,
  onSuccess,
  onError,
}: MemoryAndMcpModalProps) {
  const [activeTab, setActiveTab] = useState<'memory' | 'mcp'>('memory');

  // Shared Memory state
  const [doc, setDoc] = useState<SharedMemoryDocument | null>(null);
  const [draft, setDraft] = useState('');
  const [viewMode, setViewMode] = useState<'preview' | 'edit'>('preview');
  const [records, setRecords] = useState<MemoryTaskRecord[]>([]);
  const [isLoadingMemory, setIsLoadingMemory] = useState(false);
  const [isSavingDoc, setIsSavingDoc] = useState(false);
  const [deletingRecordId, setDeletingRecordId] = useState<string | null>(null);

  // Append entry form state
  const [showAppendForm, setShowAppendForm] = useState(true);
  const [section, setSection] = useState<SharedMemorySection>('architecture');
  const [agentName, setAgentName] = useState('developer');
  const [entryText, setEntryText] = useState('');
  const [changedFilesRaw, setChangedFilesRaw] = useState('');
  const [isAppending, setIsAppending] = useState(false);

  // MCP config state
  const [mcpConfig, setMcpConfig] = useState<McpConfigSnippet | null>(null);
  const [isLoadingMcp, setIsLoadingMcp] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  const copyTimerRef = useRef<number | null>(null);
  const memoryReqRef = useRef(0);
  const mcpReqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadMemoryData = useCallback(async () => {
    const api = window.orchestrator;
    const trimmedPath = projectPath.trim();
    if (!api || !trimmedPath) {
      setDoc(null);
      setDraft('');
      setRecords([]);
      return;
    }

    const seq = ++memoryReqRef.current;
    setIsLoadingMemory(true);
    try {
      const [nextDoc, nextRecords] = await Promise.all([
        api.memory.readSharedMemory(trimmedPath),
        api.memory.listTaskRecords(trimmedPath, 100),
      ]);
      if (seq !== memoryReqRef.current) return;
      setDoc(nextDoc);
      setDraft(nextDoc.content);
      setRecords(nextRecords);
    } catch (err) {
      if (seq !== memoryReqRef.current) return;
      onError(`加载本地共享记忆失败：${getErrorMessage(err)}`);
    } finally {
      if (seq === memoryReqRef.current) {
        setIsLoadingMemory(false);
      }
    }
  }, [projectPath, onError]);

  const loadMcpConfig = useCallback(async () => {
    const api = window.orchestrator;
    const trimmedPath = projectPath.trim();
    if (!api || !trimmedPath) {
      setMcpConfig(null);
      setMcpError(null);
      return;
    }

    const seq = ++mcpReqRef.current;
    setIsLoadingMcp(true);
    setMcpError(null);
    try {
      const snippet = await api.memory.getMcpConfig(trimmedPath);
      if (seq !== mcpReqRef.current) return;
      setMcpConfig(snippet);
    } catch (err) {
      if (seq !== mcpReqRef.current) return;
      const msg = getErrorMessage(err);
      setMcpError(msg);
      onError(`读取 MCP Server 配置失败：${msg}`);
    } finally {
      if (seq === mcpReqRef.current) {
        setIsLoadingMcp(false);
      }
    }
  }, [projectPath, onError]);

  useEffect(() => {
    if (!isOpen) return;
    void loadMemoryData();
    void loadMcpConfig();
  }, [isOpen, loadMemoryData, loadMcpConfig]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleAppendSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const api = window.orchestrator;
    const trimmedPath = projectPath.trim();
    const trimmedEntry = entryText.trim();
    if (!api || !trimmedPath || !trimmedEntry || isAppending) return;

    const changedFiles = changedFilesRaw
      .split(/[,，]/)
      .map((f) => f.trim())
      .filter(Boolean);

    setIsAppending(true);
    try {
      const result = await api.memory.appendSharedMemory({
        projectPath: trimmedPath,
        section,
        agentName: agentName.trim() || 'developer',
        entry: trimmedEntry,
        changedFiles: changedFiles.length > 0 ? changedFiles : undefined,
        recordToDb: true,
      });
      setDoc(result.document);
      setDraft(result.document.content);
      if (result.record) {
        setRecords((prev) => [result.record!, ...prev]);
      } else {
        const latest = await api.memory.listTaskRecords(trimmedPath, 100);
        setRecords(latest);
      }
      setEntryText('');
      setChangedFilesRaw('');
      const sectionLabel =
        SECTION_OPTIONS.find((opt) => opt.value === section)?.label ?? section;
      onSuccess(`已追加「${sectionLabel}」共享记忆条目`);
    } catch (err) {
      onError(`追加共享记忆失败：${getErrorMessage(err)}`);
    } finally {
      setIsAppending(false);
    }
  };

  const handleSaveDoc = async () => {
    const api = window.orchestrator;
    const trimmedPath = projectPath.trim();
    if (!api || !trimmedPath || isSavingDoc) return;

    setIsSavingDoc(true);
    try {
      const saved = await api.memory.writeSharedMemory(trimmedPath, draft);
      setDoc(saved);
      setDraft(saved.content);
      onSuccess('已保存 .orchestrator/SHARED_MEMORY.md');
    } catch (err) {
      onError(`保存共享记忆文档失败：${getErrorMessage(err)}`);
    } finally {
      setIsSavingDoc(false);
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    const api = window.orchestrator;
    if (!api || deletingRecordId) return;

    setDeletingRecordId(recordId);
    try {
      const removed = await api.memory.deleteTaskRecord(recordId);
      if (removed) {
        setRecords((prev) => prev.filter((r) => r.id !== recordId));
        onSuccess('已删除任务流转记录');
      }
    } catch (err) {
      onError(`删除记录失败：${getErrorMessage(err)}`);
    } finally {
      setDeletingRecordId((prev) => (prev === recordId ? null : prev));
    }
  };

  const handleCopyMcpJson = async () => {
    if (!mcpConfig?.configJson) return;
    try {
      await navigator.clipboard.writeText(mcpConfig.configJson);
      setCopiedJson(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedJson(false);
        copyTimerRef.current = null;
      }, 2000);
      onSuccess('已复制 MCP Server 配置 JSON 到剪贴板');
    } catch (err) {
      onError(`复制失败：${getErrorMessage(err)}`);
    }
  };

  if (!isOpen) return null;

  const isDirty = draft !== (doc?.content ?? '');
  const memoryPathDisplay =
    doc?.filePath ||
    (projectPath
      ? `${projectPath}/.orchestrator/SHARED_MEMORY.md`
      : '.orchestrator/SHARED_MEMORY.md');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px] p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="共享记忆与 MCP Server 配置"
        className="flex h-[86vh] max-h-[840px] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] bg-white px-5 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-[#059669]">
              <Database className="h-4 w-4" />
            </div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              共享记忆 &amp; MCP Server
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-[#059669]">
              <ShieldCheck className="h-3 w-3" />
              纯本地 · 与 CLI 登录账号解耦
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-[#E5E7EB] bg-[#F8FAFC] p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab('memory')}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium transition ${
                  activeTab === 'memory'
                    ? 'bg-emerald-50 text-[#047857]'
                    : 'text-[#94A3B8] hover:text-[#0F172A]'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                本地共享记忆
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('mcp')}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium transition ${
                  activeTab === 'mcp'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'text-[#94A3B8] hover:text-[#0F172A]'
                }`}
              >
                <Server className="h-3.5 w-3.5" />
                MCP Server 配置
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭弹窗"
              className="rounded-md p-1.5 text-[#94A3B8] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* No workspace selected hint */}
        {!projectPath.trim() ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <AlertTriangle className="mb-3 h-8 w-8 text-[#F59E0B]" />
            <p className="text-sm font-medium text-[#0F172A]">
              尚未选择工作仓库目录
            </p>
            <p className="mt-1 text-xs text-[#94A3B8]">
              请先在顶部工具栏选择项目目录，再查看或配置本地共享记忆与 MCP Server。
            </p>
          </div>
        ) : activeTab === 'memory' ? (
          /* Tab 1: 本地共享记忆 */
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {/* Path & Refresh bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] text-[#94A3B8]">
                  <span className="font-medium text-[#0F172A]">
                    共享记忆文件路径
                  </span>
                  {doc?.exists ? (
                    <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0 text-[10px] text-[#059669]">
                      已创建
                    </span>
                  ) : (
                    <span className="rounded border border-[#CBD5E1] bg-[#F3F5F8] px-1.5 py-0 text-[10px] text-[#94A3B8]">
                      尚未初始化
                    </span>
                  )}
                  {doc?.updatedAt && (
                    <span className="font-mono text-[10px] text-[#64748B]">
                      更新于 {formatDateTime(doc.updatedAt)}
                    </span>
                  )}
                </div>
                <div
                  className="mt-1 truncate font-mono text-[11px] text-[#2563EB]"
                  title={memoryPathDisplay}
                >
                  {memoryPathDisplay}
                </div>
              </div>

              <button
                type="button"
                disabled={isLoadingMemory}
                onClick={() => void loadMemoryData()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-3 py-1.5 text-xs font-medium text-[#334155] transition hover:border-[#CBD5E1] hover:text-[#0F172A] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    isLoadingMemory ? 'animate-spin text-[#3B82F6]' : ''
                  }`}
                />
                刷新
              </button>
            </div>

            {/* Collapsible Append Entry Form */}
            <div className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
              <button
                type="button"
                onClick={() => setShowAppendForm((prev) => !prev)}
                className="flex w-full items-center justify-between gap-2 bg-[#F3F5F8] px-4 py-2.5 text-left transition hover:bg-[#1B2434]"
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
                  <Plus className="h-3.5 w-3.5 text-[#10B981]" />
                  追加记忆条目
                </span>
                {showAppendForm ? (
                  <ChevronUp className="h-4 w-4 text-[#64748B]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#64748B]" />
                )}
              </button>

              {showAppendForm && (
                <form
                  onSubmit={(e) => void handleAppendSubmit(e)}
                  className="space-y-3 border-t border-[#E5E7EB] p-4"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="memory-section-select"
                        className="mb-1 block text-[11px] font-medium text-[#94A3B8]"
                      >
                        记忆分区
                      </label>
                      <select
                        id="memory-section-select"
                        value={section}
                        onChange={(e) =>
                          setSection(e.target.value as SharedMemorySection)
                        }
                        className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#3B82F6] focus:outline-none"
                      >
                        {SECTION_OPTIONS.map((opt) => (
                          <option
                            key={opt.value}
                            value={opt.value}
                            className="bg-white text-[#0F172A]"
                          >
                            {opt.label} ({opt.value})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="memory-agent-input"
                        className="mb-1 block text-[11px] font-medium text-[#94A3B8]"
                      >
                        记录来源 Agent
                      </label>
                      <input
                        id="memory-agent-input"
                        type="text"
                        value={agentName}
                        onChange={(e) => setAgentName(e.target.value)}
                        placeholder="developer"
                        className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] placeholder-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="memory-entry-textarea"
                      className="mb-1 block text-[11px] font-medium text-[#94A3B8]"
                    >
                      记忆内容
                    </label>
                    <textarea
                      id="memory-entry-textarea"
                      required
                      rows={2}
                      value={entryText}
                      onChange={(e) => setEntryText(e.target.value)}
                      placeholder={
                        SECTION_OPTIONS.find((opt) => opt.value === section)
                          ?.hint ?? '输入要写入共享记忆的关键结论…'
                      }
                      className="w-full resize-y rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2 text-xs leading-relaxed text-[#0F172A] placeholder-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <label
                        htmlFor="memory-files-input"
                        className="mb-1 block text-[11px] font-medium text-[#94A3B8]"
                      >
                        变更文件（可选，逗号分隔）
                      </label>
                      <input
                        id="memory-files-input"
                        type="text"
                        value={changedFilesRaw}
                        onChange={(e) => setChangedFilesRaw(e.target.value)}
                        placeholder="例如：src/App.tsx, electron/ipc/memory.ts"
                        className="w-full rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] placeholder-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isAppending || !entryText.trim()}
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#10B981] px-4 py-1.5 text-xs font-medium text-[#0B0E14] transition hover:bg-[#34D399] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {isAppending ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          写入中…
                        </>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" />
                          追加到共享记忆
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* SHARED_MEMORY.md Viewer / Raw Editor */}
            <div className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F3F5F8] px-4 py-2">
                <div className="flex items-center gap-2">
                  <FileText className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span className="font-mono text-xs font-semibold text-[#0F172A]">
                    SHARED_MEMORY.md
                  </span>
                  {isDirty && (
                    <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0 text-[10px] text-amber-700">
                      未保存更改
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-md border border-[#E5E7EB] bg-[#F8FAFC] p-0.5">
                    <button
                      type="button"
                      onClick={() => setViewMode('preview')}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                        viewMode === 'preview'
                          ? 'bg-[#EFF6FF] text-[#2563EB]'
                          : 'text-[#94A3B8] hover:text-[#0F172A]'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      预览
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('edit')}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                        viewMode === 'edit'
                          ? 'bg-[#EFF6FF] text-[#2563EB]'
                          : 'text-[#94A3B8] hover:text-[#0F172A]'
                      }`}
                    >
                      <Edit3 className="h-3 w-3" />
                      编辑
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isSavingDoc || !isDirty}
                    onClick={() => void handleSaveDoc()}
                    className="inline-flex items-center gap-1 rounded-md bg-[#3B82F6] px-3 py-1 text-[11px] font-medium text-white transition hover:bg-[#2563EB] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {isSavingDoc ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        保存中…
                      </>
                    ) : (
                      <>
                        <Save className="h-3 w-3" />
                        保存文档
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="min-h-[180px] max-h-[340px] overflow-y-auto bg-[#F8FAFC] p-4">
                {isLoadingMemory ? (
                  <div className="flex items-center gap-2 py-8 text-xs text-[#94A3B8]">
                    <Loader2 className="h-4 w-4 animate-spin text-[#3B82F6]" />
                    正在读取共享记忆文档…
                  </div>
                ) : viewMode === 'preview' ? (
                  draft.trim() ? (
                    <MarkdownContent content={draft} />
                  ) : (
                    <div className="py-8 text-center text-xs text-[#64748B]">
                      共享记忆文档当前为空，可使用上方「追加记忆条目」或切换到「编辑」模式录入 Markdown 内容。
                    </div>
                  )
                ) : (
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    rows={12}
                    placeholder="# Project Shared Memory..."
                    className="w-full resize-y rounded-md border border-[#E5E7EB] bg-white p-3 font-mono text-xs leading-relaxed text-[#0F172A] placeholder-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                  />
                )}
              </div>
            </div>

            {/* SQLite Task Handoff Records */}
            <div className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
              <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-[#F3F5F8] px-4 py-2">
                <div className="flex items-center gap-2">
                  <History className="h-3.5 w-3.5 text-[#8B5CF6]" />
                  <span className="text-xs font-semibold text-[#0F172A]">
                    SQLite 任务流转记录
                  </span>
                  <span className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-1.5 py-0 font-mono text-[10px] text-[#94A3B8]">
                    task_handoff_records · {records.length}
                  </span>
                </div>
              </div>

              {records.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[#64748B]">
                  暂无任务流转记录，执行手动接力或追加记忆条目后将自动写入本地 SQLite。
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="border-b border-[#E5E7EB] bg-[#F8FAFC] text-[11px] text-[#94A3B8]">
                      <tr>
                        <th className="whitespace-nowrap px-3.5 py-2 font-medium">
                          Agent
                        </th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">
                          角色 / 分区
                        </th>
                        <th className="px-3 py-2 font-medium">任务摘要</th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">
                          记录时间
                        </th>
                        <th className="w-12 px-3 py-2 text-right font-medium">
                          操作
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {records.map((rec) => (
                        <tr
                          key={rec.id}
                          className="transition hover:bg-[#F3F5F8]"
                        >
                          <td className="whitespace-nowrap px-3.5 py-2 font-mono text-[11px] font-medium text-[#0F172A]">
                            {rec.agent_name}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2">
                            <span className="rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 font-mono text-[10px] text-[#7C3AED]">
                              {rec.role || 'general'}
                            </span>
                          </td>
                          <td className="max-w-md px-3 py-2 text-[11px] leading-relaxed text-[#334155]">
                            <div className="line-clamp-2 break-words">
                              {rec.task_summary}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[10px] text-[#64748B]">
                            {formatDateTime(rec.created_at)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              disabled={deletingRecordId === rec.id}
                              onClick={() => void handleDeleteRecord(rec.id)}
                              title="删除此条记录"
                              aria-label={`删除 ${rec.agent_name} 的记录`}
                              className="inline-flex rounded p-1 text-[#64748B] transition hover:bg-rose-50 hover:text-rose-400 disabled:opacity-40"
                            >
                              {deletingRecordId === rec.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Tab 2: MCP Server 配置 */
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {isLoadingMcp ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-[#94A3B8]">
                <Loader2 className="h-4 w-4 animate-spin text-[#3B82F6]" />
                正在生成本地 MCP Server 配置…
              </div>
            ) : mcpError ? (
              <div className="flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <span>无法加载 MCP Server 配置：{mcpError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void loadMcpConfig()}
                  className="shrink-0 rounded border border-rose-400/40 px-2.5 py-1 text-[11px] hover:bg-rose-500/20"
                >
                  重试
                </button>
              </div>
            ) : mcpConfig ? (
              <>
                {/* Metadata Grid */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F3F5F8] p-3">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[#64748B]">
                      stdio Server 脚本路径
                    </div>
                    <div
                      className="mt-1 break-all font-mono text-[11px] text-[#2563EB]"
                      title={mcpConfig.serverScriptPath}
                    >
                      {mcpConfig.serverScriptPath}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F3F5F8] p-3">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[#64748B]">
                      SQLite 数据库路径
                    </div>
                    <div
                      className="mt-1 break-all font-mono text-[11px] text-[#059669]"
                      title={mcpConfig.dbPath}
                    >
                      {mcpConfig.dbPath}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F3F5F8] p-3">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-[#64748B]">
                      当前绑定项目路径
                    </div>
                    <div
                      className="mt-1 break-all font-mono text-[11px] text-[#0F172A]"
                      title={mcpConfig.projectPath}
                    >
                      {mcpConfig.projectPath}
                    </div>
                  </div>
                </div>

                {/* Exposed Tools */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-white px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F172A]">
                      <Wrench className="h-3.5 w-3.5 text-[#10B981]" />
                      暴露工具（{mcpConfig.serverName}）：
                    </span>
                    {mcpConfig.tools.map((toolName) => (
                      <span
                        key={toolName}
                        className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#059669]"
                      >
                        {toolName}
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadMcpConfig()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-[#F3F5F8] px-2.5 py-1 text-[11px] text-[#94A3B8] transition hover:text-[#0F172A]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    刷新配置
                  </button>
                </div>

                {/* JSON Block */}
                <div className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F3F5F8] px-4 py-2.5">
                    <span className="font-mono text-xs font-semibold text-[#0F172A]">
                      MCP JSON 配置片段
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyMcpJson()}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition ${
                        copiedJson
                          ? 'bg-[#10B981] text-[#0B0E14]'
                          : 'bg-[#2563EB] text-white hover:bg-[#2563EB]'
                      }`}
                    >
                      {copiedJson ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          已复制
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          一键复制 MCP 配置 JSON
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="max-h-72 overflow-auto bg-[#F8FAFC] p-4 font-mono text-xs leading-relaxed text-[#0F172A]">
                    <code>{mcpConfig.configJson}</code>
                  </pre>
                </div>

                {/* CLI Registration Hints */}
                <div className="rounded-lg border border-[#E5E7EB] bg-white p-4">
                  <h3 className="mb-3 text-xs font-semibold text-[#0F172A]">
                    各 CLI 工具接入说明
                  </h3>
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    <div className="rounded-md border border-[#E5E7EB] bg-[#F3F5F8] p-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-700">
                        <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                        Antigravity (agy)
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                        执行 <code className="rounded bg-[#F8FAFC] px-1 py-0.5 font-mono text-[10px] text-[#0F172A]">agy mcp add</code> 或将上方 JSON 合并至 Antigravity 的 MCP 配置文件（如 <code className="rounded bg-[#F8FAFC] px-1 py-0.5 font-mono text-[10px] text-[#334155]">mcp_config.json</code> 的 <code className="font-mono text-[#334155]">mcpServers</code> 字段）。
                      </p>
                    </div>

                    <div className="rounded-md border border-[#E5E7EB] bg-[#F3F5F8] p-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#059669]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
                        Codex
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                        在 Codex 的 <code className="rounded bg-[#F8FAFC] px-1 py-0.5 font-mono text-[10px] text-[#334155]">config.toml</code> 中注册 stdio MCP server，或使用 <code className="rounded bg-[#F8FAFC] px-1 py-0.5 font-mono text-[10px] text-[#0F172A]">codex mcp add {mcpConfig.serverName} -- {mcpConfig.command} ...</code> 指向同一脚本与参数。
                      </p>
                    </div>

                    <div className="rounded-md border border-[#E5E7EB] bg-[#F3F5F8] p-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]" />
                        Claude Code
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                        将上方 JSON 保存至项目根目录 <code className="rounded bg-[#F8FAFC] px-1 py-0.5 font-mono text-[10px] text-[#334155]">.mcp.json</code>，或运行 <code className="rounded bg-[#F8FAFC] px-1 py-0.5 font-mono text-[10px] text-[#0F172A]">claude mcp add</code> 挂载本地共享记忆服务。
                      </p>
                    </div>

                    <div className="rounded-md border border-[#E5E7EB] bg-[#F3F5F8] p-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#7C3AED]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#8B5CF6]" />
                        MainAgent（总控）
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                        在支持 MCP stdio 的总控客户端中直接粘贴上方 JSON，即可通过 <code className="font-mono text-[#334155]">read_shared_memory</code> 与 <code className="font-mono text-[#334155]">append_shared_memory</code> 实时读写本项目记忆。
                      </p>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="py-12 text-center text-xs text-[#64748B]">
                暂无可用 MCP 配置信息。
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default MemoryAndMcpModal;
