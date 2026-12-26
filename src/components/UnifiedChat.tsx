import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowUp,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileCode2,
  Folder,
  FolderPlus,
  GitBranch,
  Hand,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageSquareText,
  Mic,
  Paperclip,
  PanelLeft,
  Plus,
  Radio,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  TerminalSquare,
  Trash2,
  User,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AgentRegistrySnapshot,
  ApproveDispatchInput,
  ChatImageAttachment,
  ChatMessage,
  ChatSessionState,
  ClipboardSnapshot,
  DetectedTool,
  EditedDispatchTask,
  ManualBridgePacket,
  PlannerSource,
  RoutingMode,
  SendChatMessageInput,
  SubmitManualBridgeReplyInput,
  WorkerAgentConfig,
  WorkerRunStatus,
} from '../../shared/types';
import { findDetectedTool } from './AgentStatusSidebar';
import { AgentBrandIcon } from './AgentBrandIcon';
import { ChatImageCard } from './ChatImageCard';
import { EmbeddedPtyTerminal } from './EmbeddedPtyTerminal';
import { MarkdownContent } from './MarkdownContent';
import { VoiceRecorderSession } from '../utils/audioRecorder';

function extractCleanWorkerReply(
  lines?: string[],
  userPrompt?: string,
): string {
  if (!lines || lines.length === 0) return '';
  const cleaned = lines
    .map((l) => l.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').trimEnd())
    .filter((l) => {
      const t = l.trim();
      if (!t) return true;
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(t)) return false;
      if (/^(ERROR|WARN|INFO|DEBUG):?\s/i.test(t)) return false;
      if (/^(OpenAI Codex v|--------+|\s*workdir:|\s*model:|\s*provider:|\s*approval:|\s*sandbox:|\s*reasoning effort:|\s*reasoning summaries:|\s*session id:|\s*mcp startup:)/i.test(t)) return false;
      if (/^(To disable approval prompts|-\s*To disable approval prompts|warning:\s*Falling back)/i.test(t)) return false;
      return true;
    });

  // If Codex marker exists, prefer text after the last standalone "codex" line up to "tokens used"
  let codexIdx = -1;
  for (let i = cleaned.length - 1; i >= 0; i--) {
    if (cleaned[i].trim().toLowerCase() === 'codex') {
      codexIdx = i;
      break;
    }
  }
  let slice = codexIdx >= 0 ? cleaned.slice(codexIdx + 1) : cleaned;

  // Trim trailing "tokens used" and token count
  const tokIdx = slice.findIndex((l) => l.trim().toLowerCase() === 'tokens used');
  if (tokIdx >= 0) {
    slice = slice.slice(0, tokIdx);
  }

  // Strip standalone "user" / "codex" markers & echoed prompt at top
  const normPrompt = (userPrompt ?? '').trim();
  const finalLines = slice.filter((l) => {
    const t = l.trim();
    if (t.toLowerCase() === 'user' || t.toLowerCase() === 'codex') return false;
    if (normPrompt && t === normPrompt) return false;
    if (codexIdx >= 0 && tokIdx >= 0 && /^[\d,]+$/.test(t)) return false;
    return true;
  });

  // Collapse excessive consecutive blank lines while preserving Markdown structure
  return finalLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function formatElapsed(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function renderWithMentionChips(text: string) {
  const parts = text.split(/(@Claude Code|@[a-zA-Z0-9_-]+)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[#0F172A]">
      {parts.map((part, i) => {
        if (/^@/.test(part)) {
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center rounded-md bg-blue-50 px-1.5 py-0.5 font-mono text-[12px] font-medium text-blue-600"
            >
              {part}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </p>
  );
}

export interface UnifiedChatProps {
  registry: AgentRegistrySnapshot | null;
  detectedTools: Record<string, DetectedTool>;
  chatState: ChatSessionState;
  defaultCwd: string;
  onSetActivePersonAgent: (id: string) => void;
  onSetRoutingMode: (mode: RoutingMode) => void;
  onSendMessage: (input: SendChatMessageInput) => Promise<void>;
  onSendWorkerInput: (messageId: string, data: string) => Promise<void>;
  onCancelRun: () => Promise<void>;
  onClearSession: () => Promise<void>;
  onOpenInFullTerminal: (sessionId: string) => void;
  onInspectWorktree?: (worktreePath: string) => void;
  onRequestHandoff?: (opts: {
    sourceMessage?: ChatMessage;
    targetWorkerId?: string;
  }) => void;
  onApproveDispatch?: (input: ApproveDispatchInput) => Promise<void>;
  onRejectDispatch?: (messageId: string, reason?: string) => Promise<void>;
  onBuildManualBridgePacket?: (
    goal: string,
    cwd?: string,
  ) => Promise<ManualBridgePacket | null>;
  onSubmitManualBridgeReply?: (
    input: SubmitManualBridgeReplyInput,
  ) => Promise<void>;
  onOpenPersonAgentConfig?: () => void;
  clipboardWatchEnabled?: boolean;
  onToggleClipboardWatch?: (enabled: boolean) => void;
  onCopyBridgeContext?: (goalHint?: string) => Promise<boolean>;
  onPasteBridgeClipboard?: () => Promise<boolean>;
  onRecordOutboundClipboard?: (text: string) => void;
  onOpenWebBridgeTab?: (provider?: 'gemini' | 'chatgpt') => void;
  activeBridgeProvider?: 'gemini' | 'chatgpt';
  clipboardSuggestion?: ClipboardSnapshot | null;
  onAcceptClipboardSuggestion?: (provider: 'gemini' | 'chatgpt') => Promise<void>;
  onDismissClipboardSuggestion?: () => void;
  onAttachClipboardSuggestionToComposer?: () => Promise<void>;
  onCreateConversation?: (pickFolderFirst?: boolean) => Promise<void>;
  onSwitchConversation?: (conversationId: string) => Promise<void>;
  onRenameConversation?: (conversationId: string, title: string) => Promise<void>;
  onDeleteConversation?: (conversationId: string) => Promise<void>;
  onPickConversationWorkspace?: (conversationId: string) => Promise<void>;
}

interface MentionOption {
  worker: WorkerAgentConfig;
  handle: string;
  available: boolean;
}

interface WorkerPalette {
  border: string;
  bg: string;
  avatarBg: string;
  avatarText: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  dot: string;
}

const WORKER_PALETTES: Record<string, WorkerPalette> = {
  codex: {
    border: 'border-emerald-200',
    bg: 'bg-[#10B981]/[0.04]',
    avatarBg: 'bg-[#10B981]/18 border-emerald-200',
    avatarText: 'text-[#059669]',
    badgeBg: 'bg-emerald-50',
    badgeBorder: 'border-emerald-200',
    badgeText: 'text-[#059669]',
    dot: 'bg-[#10B981]',
  },
  antigravity: {
    border: 'border-cyan-500/30',
    bg: 'bg-cyan-500/[0.04]',
    avatarBg: 'bg-cyan-500/18 border-cyan-500/40',
    avatarText: 'text-sky-700',
    badgeBg: 'bg-cyan-500/12',
    badgeBorder: 'border-cyan-500/35',
    badgeText: 'text-sky-700',
    dot: 'bg-cyan-400',
  },
  claude: {
    border: 'border-[#F59E0B]/30',
    bg: 'bg-[#F59E0B]/[0.04]',
    avatarBg: 'bg-[#F59E0B]/18 border-amber-200',
    avatarText: 'text-amber-700',
    badgeBg: 'bg-amber-50',
    badgeBorder: 'border-amber-200',
    badgeText: 'text-amber-700',
    dot: 'bg-[#F59E0B]',
  },
  custom: {
    border: 'border-indigo-500/30',
    bg: 'bg-indigo-500/[0.04]',
    avatarBg: 'bg-indigo-500/18 border-indigo-500/40',
    avatarText: 'text-indigo-300',
    badgeBg: 'bg-indigo-500/12',
    badgeBorder: 'border-indigo-500/35',
    badgeText: 'text-indigo-300',
    dot: 'bg-indigo-400',
  },
};

function getCommandBasename(command: string): string {
  const base = command.replace(/^.*[/\\]/, '').toLowerCase();
  return base.replace(/\.(cmd|bat|exe|ps1)$/i, '');
}

function getWorkerHandle(worker: WorkerAgentConfig): string {
  const idLower = worker.id.toLowerCase();
  const cmdBase = getCommandBasename(worker.command);
  if (idLower === 'antigravity' || idLower === 'agy' || cmdBase === 'agy') {
    return 'agy';
  }
  if (idLower === 'codex' || cmdBase === 'codex') {
    return 'codex';
  }
  if (idLower === 'claude' || cmdBase === 'claude') {
    return 'claude';
  }
  return idLower || cmdBase;
}

function getWorkerPaletteKey(workerId?: string): keyof typeof WORKER_PALETTES {
  const key = (workerId ?? '').toLowerCase();
  if (key.includes('codex')) return 'codex';
  if (key.includes('antigravity') || key.includes('agy')) return 'antigravity';
  if (key.includes('claude')) return 'claude';
  return 'custom';
}

function getWorkerPalette(workerId?: string): WorkerPalette {
  return WORKER_PALETTES[getWorkerPaletteKey(workerId)];
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

function getPlannerSourceLabel(source?: PlannerSource): string {
  switch (source) {
    case 'cli':
      return '官方 CLI';
    case 'official-api':
      return '官方 API';
    case 'role-heuristic':
      return '角色路由回退';
    default:
      return '总控调度';
  }
}

function getStatusMeta(status?: WorkerRunStatus, awaiting?: boolean) {
  if (awaiting || status === 'awaiting-confirmation') {
    return {
      label: '等待人工确认',
      badgeClass:
        'border-[#F59E0B]/55 bg-[#F59E0B]/18 text-amber-700 animate-pulse',
      icon: <AlertTriangle className="h-3 w-3 text-[#F59E0B]" />,
    };
  }
  switch (status) {
    case 'running':
      return {
        label: '运行中',
        badgeClass: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]',
        icon: <Loader2 className="h-3 w-3 animate-spin text-[#2563EB]" />,
      };
    case 'completed':
      return {
        label: '已完成',
        badgeClass: 'border-emerald-200 bg-emerald-50 text-[#059669]',
        icon: <CheckCircle2 className="h-3 w-3 text-[#10B981]" />,
      };
    case 'failed':
      return {
        label: '失败',
        badgeClass: 'border-rose-200 bg-rose-50 text-rose-600',
        icon: <XCircle className="h-3 w-3 text-rose-400" />,
      };
    case 'cancelled':
      return {
        label: '已取消',
        badgeClass: 'border-[#475569]/50 bg-[#334155]/40 text-[#334155]',
        icon: <Square className="h-2.5 w-2.5 text-[#94A3B8]" />,
      };
    case 'queued':
    default:
      return {
        label: '排队中',
        badgeClass: 'border-[#CBD5E1] bg-[#F3F5F8] text-[#94A3B8]',
        icon: <Clock className="h-3 w-3 text-[#64748B]" />,
      };
  }
}

interface ActiveMentionQuery {
  start: number;
  end: number;
  query: string;
}

function detectMentionQuery(
  text: string,
  caretPos: number,
): ActiveMentionQuery | null {
  const before = text.slice(0, caretPos);
  const match = /(^|\s)@([a-zA-Z0-9_-]*)$/.exec(before);
  if (!match) return null;
  const query = match[2] ?? '';
  const start = caretPos - query.length - 1;
  return { start, end: caretPos, query };
}

const QUICK_PROMPTS = [
  '梳理当前项目的目录结构与核心入口模块，并给出下一步改进建议',
  '@codex 检查 TypeScript 类型定义与边界异常处理',
  '@agy 审查当前前端界面配色与交互体验，给出优化清单',
  '先分析当前仓库改动，再由最合适的 Worker 输出重构方案',
];

export function UnifiedChat({
  registry,
  detectedTools,
  chatState,
  defaultCwd,
  onSetActivePersonAgent,
  onSetRoutingMode,
  onSendMessage,
  onSendWorkerInput,
  onCancelRun,
  onClearSession,
  onOpenInFullTerminal,
  onInspectWorktree,
  onRequestHandoff,
  onApproveDispatch,
  onRejectDispatch,
  onBuildManualBridgePacket,
  onSubmitManualBridgeReply,
  onOpenPersonAgentConfig,
  clipboardWatchEnabled = false,
  onToggleClipboardWatch,
  onCopyBridgeContext,
  onPasteBridgeClipboard,
  onRecordOutboundClipboard,
  onOpenWebBridgeTab,
  activeBridgeProvider = 'gemini',
  clipboardSuggestion = null,
  onAcceptClipboardSuggestion,
  onDismissClipboardSuggestion,
  onAttachClipboardSuggestionToComposer,
  onCreateConversation,
  onSwitchConversation,
  onRenameConversation,
  onDeleteConversation,
  onPickConversationWorkspace,
}: UnifiedChatProps) {
  const [composerText, setComposerText] = useState('');
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editingConvTitle, setEditingConvTitle] = useState('');
  const [showSessionDir, setShowSessionDir] = useState(true);
  const [sessionSearch, setSessionSearch] = useState('');
  const [composerImages, setComposerImages] = useState<
    Array<{ attachment: ChatImageAttachment; previewUrl: string }>
  >([]);
  const [privateMainChat, setPrivateMainChat] = useState(false);
  const [sessionStartMs] = useState(() => Date.now());
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - sessionStartMs) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionStartMs]);
  const [manualExpanded, setManualExpanded] = useState<Record<string, boolean>>(
    {},
  );
  const [handoffExpanded, setHandoffExpanded] = useState<Record<string, boolean>>(
    {},
  );
  const [isSending, setIsSending] = useState(false);

  // Dispatch approval editor state
  const [editingApprovalId, setEditingApprovalId] = useState<string | null>(
    null,
  );
  const [editedTasksDraft, setEditedTasksDraft] = useState<
    EditedDispatchTask[]
  >([]);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);

  // Manual bridge quick area state
  const [bridgeCopied, setBridgeCopied] = useState(false);
  const [bridgePacketPreview, setBridgePacketPreview] =
    useState<ManualBridgePacket | null>(null);
  const [showBridgePaste, setShowBridgePaste] = useState(false);
  const [bridgeReplyDraft, setBridgeReplyDraft] = useState('');
  const [isBridgeBusy, setIsBridgeBusy] = useState(false);
  const [copiedAcceptanceId, setCopiedAcceptanceId] = useState<string | null>(
    null,
  );

  // @ autocomplete state
  const [mentionQuery, setMentionQuery] = useState<ActiveMentionQuery | null>(
    null,
  );
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [activeMentionIdx, setActiveMentionIdx] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const forceScrollRef = useRef(false);

  // Voice input state (records 16kHz WAV -> official ASR API, with Win+H offline fallback hint)
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [voiceSec, setVoiceSec] = useState(0);
  const [voiceNotice, setVoiceNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const recorderRef = useRef<VoiceRecorderSession | null>(null);
  const voiceTimerRef = useRef<number | null>(null);

  const stopVoiceTimer = useCallback(() => {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
  }, []);

  const handleStopVoiceAndTranscribe = useCallback(async () => {
    const rec = recorderRef.current;
    if (!rec) return;
    recorderRef.current = null;
    stopVoiceTimer();
    setVoiceState('transcribing');
    setVoiceNotice(null);
    try {
      const recorded = rec.stop();
      const transcribe = window.orchestrator?.system.transcribeAudio;
      if (!transcribe) {
        setVoiceNotice({
          kind: 'info',
          text: '当前环境未挂载语音转写接口，可直接按 Win + H 使用 Windows 离线语音输入',
        });
        return;
      }
      const res = await transcribe({
        audioBase64: recorded.audioBase64,
        mimeType: recorded.mimeType,
        format: recorded.format,
      });
      if (res.ok && res.text) {
        setComposerText((prev) =>
          prev.trim() ? `${prev.trimEnd()} ${res.text!}` : res.text!,
        );
        setVoiceNotice({
          kind: 'info',
          text: `已转写${res.model ? `（${res.model}）` : ''}，确认无误后发送`,
        });
        window.requestAnimationFrame(() => textareaRef.current?.focus());
      } else {
        setVoiceNotice({
          kind: 'error',
          text: res.suggestWindowsDictation
            ? `${res.error || '语音转写暂不可用'}。可直接按 Win + H 使用 Windows 系统语音输入（离线免费）`
            : res.error || '语音转写失败',
        });
      }
    } catch (err) {
      setVoiceNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '录音处理失败，可按 Win + H 使用系统语音输入',
      });
    } finally {
      setVoiceState('idle');
      setVoiceSec(0);
    }
  }, [stopVoiceTimer]);

  const handleStartVoice = useCallback(async () => {
    if (voiceState !== 'idle') return;
    setVoiceNotice(null);
    const rec = new VoiceRecorderSession();
    try {
      await rec.start(() => {
        void handleStopVoiceAndTranscribe();
      });
      recorderRef.current = rec;
      setVoiceState('recording');
      setVoiceSec(0);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSec((s) => s + 1);
      }, 1000);
    } catch (err) {
      rec.cancel();
      setVoiceState('idle');
      setVoiceNotice({
        kind: 'error',
        text: `${err instanceof Error ? err.message : '无法开启麦克风'}（也可以按 Win + H 使用 Windows 系统语音输入）`,
      });
    }
  }, [voiceState, handleStopVoiceAndTranscribe]);

  const handleCancelVoice = useCallback(() => {
    stopVoiceTimer();
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setVoiceState('idle');
    setVoiceSec(0);
  }, [stopVoiceTimer]);

  useEffect(() => {
    return () => {
      stopVoiceTimer();
      recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, [stopVoiceTimer]);

  const enabledWorkers = useMemo(
    () => (registry?.workerAgents ?? []).filter((w) => w.enabled),
    [registry],
  );

  const activePersonAgent = useMemo(() => {
    if (!registry) return null;
    return (
      registry.personAgents.find(
        (a) => a.id === registry.activePersonAgentId,
      ) ?? null
    );
  }, [registry]);

  const activePersonAvailability = useMemo(() => {
    if (!activePersonAgent) return { available: false, isApi: false, isBridge: false };
    if (activePersonAgent.providerType === 'manual-bridge') {
      return { available: true, isApi: false, isBridge: true };
    }
    if (activePersonAgent.providerType === 'official-api') {
      return { available: true, isApi: true, isBridge: false };
    }
    const tool = findDetectedTool(activePersonAgent, detectedTools);
    return { available: Boolean(tool?.available), isApi: false, isBridge: false };
  }, [activePersonAgent, detectedTools]);

  const mentionOptions = useMemo<MentionOption[]>(() => {
    return enabledWorkers.map((worker) => ({
      worker,
      handle: getWorkerHandle(worker),
      available: Boolean(findDetectedTool(worker, detectedTools)?.available),
    }));
  }, [enabledWorkers, detectedTools]);

  const filteredMentions = useMemo(() => {
    if (!mentionQuery || mentionDismissed) return [];
    const q = mentionQuery.query.trim().toLowerCase();
    if (!q) return mentionOptions;
    return mentionOptions.filter((opt) => {
      if (opt.handle.toLowerCase().includes(q)) return true;
      if (opt.worker.id.toLowerCase().includes(q)) return true;
      if (opt.worker.name.toLowerCase().includes(q)) return true;
      if (opt.worker.command.toLowerCase().includes(q)) return true;
      return opt.worker.roles.some((r) => r.toLowerCase().includes(q));
    });
  }, [mentionOptions, mentionQuery, mentionDismissed]);

  const showMentionPopover = Boolean(
    mentionQuery && !mentionDismissed && filteredMentions.length > 0,
  );

  useEffect(() => {
    if (activeMentionIdx >= filteredMentions.length) {
      setActiveMentionIdx(0);
    }
  }, [activeMentionIdx, filteredMentions.length]);

  // Auto-resize composer textarea up to 160px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [composerText]);

  // Smart auto-scroll when messages arrive/update
  const lastMessage = chatState.messages[chatState.messages.length - 1];
  const scrollSignal = `${chatState.messages.length}:${lastMessage?.id ?? ''}:${lastMessage?.updatedAt ?? ''}:${lastMessage?.awaitingConfirmation ? 1 : 0}`;

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (isNearBottomRef.current || forceScrollRef.current) {
      el.scrollTo({
        top: el.scrollHeight,
        behavior: forceScrollRef.current ? 'smooth' : 'auto',
      });
      forceScrollRef.current = false;
    }
  }, [scrollSignal]);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distance <= 120;
  }, []);

  const syncMentionState = useCallback((value: string, caret: number | null) => {
    if (caret === null) {
      setMentionQuery(null);
      return;
    }
    const detected = detectMentionQuery(value, caret);
    setMentionQuery(detected);
    if (detected) {
      setMentionDismissed(false);
      setActiveMentionIdx(0);
    }
  }, []);

  const insertMentionAtCaret = useCallback(
    (handle: string, replaceRange?: { start: number; end: number }) => {
      const el = textareaRef.current;
      const insertion = `@${handle} `;
      let nextText: string;
      let nextCaret: number;

      if (replaceRange) {
        nextText =
          composerText.slice(0, replaceRange.start) +
          insertion +
          composerText.slice(replaceRange.end);
        nextCaret = replaceRange.start + insertion.length;
      } else {
        const start = el?.selectionStart ?? composerText.length;
        const end = el?.selectionEnd ?? composerText.length;
        const needsLeadingSpace =
          start > 0 && !/\s/.test(composerText[start - 1] ?? '');
        const prefix = needsLeadingSpace ? ' ' : '';
        nextText =
          composerText.slice(0, start) +
          prefix +
          insertion +
          composerText.slice(end);
        nextCaret = start + prefix.length + insertion.length;
      }

      setComposerText(nextText);
      setMentionQuery(null);
      setMentionDismissed(false);

      window.requestAnimationFrame(() => {
        const target = textareaRef.current;
        if (!target) return;
        target.focus();
        target.setSelectionRange(nextCaret, nextCaret);
      });
    },
    [composerText],
  );

  const resolveTargetWorkerId = useCallback(
    (content: string): string | undefined => {
      const match = /^@([a-zA-Z0-9_-]+)(?=\s|$)/.exec(content.trim());
      if (!match) return undefined;
      const token = match[1].toLowerCase();
      const found = mentionOptions.find(
        (opt) =>
          opt.handle.toLowerCase() === token ||
          opt.worker.id.toLowerCase() === token ||
          getCommandBasename(opt.worker.command) === token,
      );
      return found?.worker.id;
    },
    [mentionOptions],
  );

  const handleSubmit = useCallback(async () => {
    const trimmed = composerText.trim();
    const attachedImages = composerImages.map((i) => i.attachment);
    if ((!trimmed && attachedImages.length === 0) || chatState.isBusy || isSending) {
      return;
    }

    const targetWorkerId = privateMainChat
      ? undefined
      : resolveTargetWorkerId(trimmed);
    const savedDraftImages = composerImages;
    setIsSending(true);
    setMentionQuery(null);
    setComposerText('');
    setComposerImages([]);
    forceScrollRef.current = true;

    try {
      await onSendMessage({
        content: trimmed,
        mode: privateMainChat ? 'auto' : chatState.routingMode,
        targetWorkerId,
        cwd: defaultCwd || undefined,
        ...(privateMainChat ? { privateMainChat: true } : {}),
        ...(attachedImages.length > 0 ? { images: attachedImages } : {}),
      });
    } catch {
      // Restore draft if IPC rejected before turn accepted
      setComposerText((prev) => prev || trimmed);
      setComposerImages((prev) => (prev.length > 0 ? prev : savedDraftImages));
    } finally {
      setIsSending(false);
    }
  }, [
    composerText,
    composerImages,
    privateMainChat,
    chatState.isBusy,
    chatState.routingMode,
    isSending,
    resolveTargetWorkerId,
    onSendMessage,
    defaultCwd,
  ]);

  const handleComposerPaste = useCallback(
    async (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const items = Array.from(e.clipboardData?.items ?? []);
      const imageItem = items.find((it) => it.type.startsWith('image/'));
      if (!imageItem) return;
      const saver = window.orchestrator?.system.saveBridgeImageDataUrl;
      if (!saver) return;
      const file = imageItem.getAsFile();
      if (!file) return;
      e.preventDefault();
      const dataUrl = await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });
      if (!dataUrl) return;
      try {
        const attachment = await saver(dataUrl, '粘贴图片');
        setComposerImages((prev) => [...prev, { attachment, previewUrl: dataUrl }]);
      } catch {
        // Ignore invalid/oversized image
      }
    },
    [],
  );

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;

    if (showMentionPopover) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveMentionIdx((prev) => (prev + 1) % filteredMentions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveMentionIdx(
          (prev) =>
            (prev - 1 + filteredMentions.length) % filteredMentions.length,
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const picked = filteredMentions[activeMentionIdx];
        if (picked && mentionQuery) {
          e.preventDefault();
          insertMentionAtCaret(picked.handle, mentionQuery);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionDismissed(true);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const toggleTerminalExpanded = (messageId: string, currentValue: boolean) => {
    setManualExpanded((prev) => ({
      ...prev,
      [messageId]: !currentValue,
    }));
  };

  const toggleHandoffExpanded = (messageId: string) => {
    setHandoffExpanded((prev) => ({
      ...prev,
      [messageId]: !prev[messageId],
    }));
  };

  const renderMessage = (msg: ChatMessage) => {
    const timeLabel = formatTime(msg.createdAt);

    if (msg.kind === 'system') {
      return (
        <div key={msg.id} className="flex justify-center py-1">
          <div className="inline-flex max-w-[85%] items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-3 py-1 text-[11px] text-[#94A3B8]">
            <Sparkles className="h-3 w-3 shrink-0 text-[#64748B]" />
            <span className="break-words">{msg.content}</span>
            {timeLabel && (
              <span className="shrink-0 font-mono text-[10px] text-[#64748B]">
                {timeLabel}
              </span>
            )}
          </div>
        </div>
      );
    }

    if (msg.kind === 'user') {
      return (
        <div key={msg.id} className="flex items-start gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F8FAFC] text-[#334155]">
            <User className="h-4 w-4" />
          </div>
          <div className="min-w-0 max-w-[85%]">
            <div className="mb-1 flex items-center gap-2 text-[12px]">
              <span className="font-semibold text-[#0F172A]">你</span>
              <span className="font-mono text-[11px] text-[#94A3B8]">
                {timeLabel}
              </span>
            </div>
            <div className="inline-block space-y-2 rounded-2xl bg-[#F3F5F8] px-3.5 py-2.5 text-[#0F172A]">
              {msg.content.includes('```') || msg.content.includes('\n- ')
                ? <MarkdownContent content={msg.content} />
                : renderWithMentionChips(msg.content)}
              {msg.images && msg.images.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {msg.images.map((img) => (
                    <ChatImageCard key={img.id} attachment={img} />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (msg.kind === 'coordinator-plan') {
      const isPendingApproval = msg.approvalStatus === 'pending';
      const isEditingThis = editingApprovalId === msg.id;
      const isBusyThis = approvalBusyId === msg.id;

      const handleStartEdit = () => {
        setEditingApprovalId(msg.id);
        setEditedTasksDraft(
          (msg.plannedTasks ?? []).map((t) => ({
            taskId: t.taskId,
            workerId: t.workerId,
            role: t.role,
            instruction: t.instruction,
            rationale: t.rationale,
          })),
        );
      };

      const handleApprove = async () => {
        if (!onApproveDispatch) return;
        setApprovalBusyId(msg.id);
        try {
          await onApproveDispatch({
            messageId: msg.id,
            tasks: isEditingThis ? editedTasksDraft : undefined,
          });
          if (isEditingThis) {
            setEditingApprovalId(null);
            setEditedTasksDraft([]);
          }
        } finally {
          setApprovalBusyId(null);
        }
      };

      const handleReject = async () => {
        if (!onRejectDispatch) return;
        setApprovalBusyId(msg.id);
        try {
          await onRejectDispatch(msg.id);
          if (isEditingThis) {
            setEditingApprovalId(null);
            setEditedTasksDraft([]);
          }
        } finally {
          setApprovalBusyId(null);
        }
      };

      return (
        <div key={msg.id} className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F8FAFC]">
            <AgentBrandIcon id={msg.senderId} name={msg.senderName} size={26} />
          </div>
          <div
            className={`min-w-0 flex-1 rounded-2xl border px-3.5 py-2.5 ${
              isPendingApproval
                ? 'border-amber-200 bg-amber-50/70'
                : 'border-[#E5E7EB] bg-[#F3F5F8]'
            }`}
          >
            <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-[13px] font-semibold text-[#0F172A]">
                {msg.senderName}
              </span>
              <span className="rounded-md bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-medium text-[#2563EB]">
                主控
              </span>
              <span className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0 font-mono text-[10px] text-[#64748B]">
                {getPlannerSourceLabel(msg.plannerSource)}
              </span>
              {msg.relayRound !== undefined && msg.maxRelayRounds !== undefined && (
                <span className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0 font-mono text-[10px] text-[#64748B]">
                  轮次 {msg.relayRound}/{msg.maxRelayRounds}
                </span>
              )}
              {msg.approvalStatus === 'pending' && (
                <span className="rounded-md border border-amber-200 bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                  待批准派发
                </span>
              )}
              {msg.approvalStatus === 'approved' && (
                <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0 text-[10px] font-medium text-[#059669]">
                  已批准执行
                </span>
              )}
              {msg.approvalStatus === 'rejected' && (
                <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0 text-[10px] font-medium text-rose-700">
                  已拒绝
                </span>
              )}
              {timeLabel && (
                <span className="ml-auto font-mono text-[10px] text-[#64748B]">
                  {timeLabel}
                </span>
              )}
            </div>

            {msg.fallbackReason && (
              <div className="mb-2 flex items-start gap-1.5 rounded-md border border-[#F59E0B]/30 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-700">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-[#F59E0B]" />
                <span className="break-words">{msg.fallbackReason}</span>
              </div>
            )}

            <MarkdownContent content={msg.content} />

            {/* Manual bridge copy packet shortcut inside card */}
            {msg.manualBridgePacket && (() => {
              const targetProvider: 'gemini' | 'chatgpt' =
                msg.senderId.toLowerCase().includes('gemini') ? 'gemini' : 'chatgpt';
              const targetLabel = targetProvider === 'gemini' ? 'Gemini' : 'ChatGPT';
              return (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[#E5E7EB] pt-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                    <Check className="h-3 w-3 text-[#10B981]" />
                    {msg.manualBridgePacket.mode === 'direct'
                      ? '精简直发 · 已自动复制'
                      : '派单协议 · 已自动复制'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      onRecordOutboundClipboard?.(
                        msg.manualBridgePacket!.promptText,
                      );
                      await navigator.clipboard.writeText(
                        msg.manualBridgePacket!.promptText,
                      );
                      setBridgeCopied(true);
                      setBridgePacketPreview(msg.manualBridgePacket!);
                      window.setTimeout(() => setBridgeCopied(false), 2000);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-medium text-[#6D28D9] hover:bg-violet-100"
                  >
                    {bridgeCopied ? (
                      <Check className="h-3 w-3 text-[#059669]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {bridgeCopied ? '已重新复制' : '重新复制'}
                  </button>
                  {onOpenWebBridgeTab && (
                    <button
                      type="button"
                      onClick={() => onOpenWebBridgeTab(targetProvider)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-medium text-[#2563EB] hover:bg-[#DBEAFE]"
                    >
                      <ExternalLink className="h-3 w-3" />
                      打开 {targetLabel}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (onPasteBridgeClipboard) {
                        void onPasteBridgeClipboard();
                      } else {
                        setShowBridgePaste(true);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] text-[#334155] hover:border-[#3B82F6]"
                  >
                    <Link2 className="h-3 w-3" />
                    粘贴回复 / 图片
                  </button>
                </div>
              );
            })()}

            {msg.plannedTasks && msg.plannedTasks.length > 0 && !isEditingThis && (
              <div className="mt-2.5 space-y-1.5 border-t border-[#8B5CF6]/20 pt-2">
                {msg.plannedTasks.map((task) => {
                  const p = getWorkerPalette(task.workerId);
                  return (
                    <div
                      key={task.taskId}
                      className="rounded-xl border border-[#E5E7EB] bg-white px-2.5 py-2 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        {task.step !== undefined && (
                          <span className="rounded-md bg-[#E0ECFF] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#2563EB]">
                            步骤 {task.step}
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0 text-[10px] ${p.badgeBorder} ${p.badgeBg} ${p.badgeText}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${p.dot}`} />
                          <span className="font-medium">{task.workerName}</span>
                          <span className="opacity-60">·</span>
                          <span className="font-mono">{task.role}</span>
                        </span>
                        <span className="font-medium text-[#0F172A]">
                          {task.title || task.rationale}
                        </span>
                      </div>
                      {isPendingApproval && (
                        <p className="mt-1.5 whitespace-pre-wrap text-[11px] leading-relaxed text-[#475569]">
                          {task.instruction}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Editable tasks form when user clicks 修改 */}
            {isPendingApproval && isEditingThis && (
              <div className="mt-2.5 space-y-2 border-t border-[#F59E0B]/25 pt-2.5">
                {editedTasksDraft.map((draft, idx) => (
                  <div
                    key={draft.taskId ?? idx}
                    className="space-y-1.5 rounded-md border border-[#E5E7EB] bg-[#F8FAFC] p-2.5"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={draft.workerId}
                        onChange={(e) => {
                          const next = editedTasksDraft.slice();
                          next[idx] = { ...draft, workerId: e.target.value };
                          setEditedTasksDraft(next);
                        }}
                        className="rounded border border-[#E5E7EB] bg-[#F3F5F8] px-2 py-1 text-[11px] text-[#0F172A]"
                      >
                        {enabledWorkers.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} ({w.id})
                          </option>
                        ))}
                      </select>
                      <input
                        value={draft.role}
                        onChange={(e) => {
                          const next = editedTasksDraft.slice();
                          next[idx] = { ...draft, role: e.target.value };
                          setEditedTasksDraft(next);
                        }}
                        placeholder="角色"
                        className="rounded border border-[#E5E7EB] bg-[#F3F5F8] px-2 py-1 font-mono text-[11px] text-[#0F172A]"
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={draft.instruction}
                      onChange={(e) => {
                        const next = editedTasksDraft.slice();
                        next[idx] = { ...draft, instruction: e.target.value };
                        setEditedTasksDraft(next);
                      }}
                      className="w-full rounded border border-[#E5E7EB] bg-[#F3F5F8] px-2 py-1 text-[11px] text-[#0F172A]"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Approval action bar */}
            {isPendingApproval && (onApproveDispatch || onRejectDispatch) && (
              <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-[#F59E0B]/25 pt-2.5">
                {onRejectDispatch && (
                  <button
                    type="button"
                    disabled={isBusyThis || chatState.isBusy}
                    onClick={handleReject}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-500/22 disabled:opacity-50"
                  >
                    <X className="h-3 w-3" />
                    拒绝
                  </button>
                )}
                {!isEditingThis ? (
                  <button
                    type="button"
                    disabled={isBusyThis || chatState.isBusy}
                    onClick={handleStartEdit}
                    className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-[#F3F5F8] px-2.5 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[#3B82F6] hover:text-[#0F172A] disabled:opacity-50"
                  >
                    <Edit3 className="h-3 w-3" />
                    修改
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingApprovalId(null);
                      setEditedTasksDraft([]);
                    }}
                    className="rounded-md border border-[#CBD5E1] px-2.5 py-1 text-[11px] text-[#94A3B8] hover:text-[#0F172A]"
                  >
                    取消修改
                  </button>
                )}
                {onApproveDispatch && (
                  <button
                    type="button"
                    disabled={isBusyThis || chatState.isBusy}
                    onClick={handleApprove}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#10B981] px-3 py-1 text-[11px] font-semibold text-[#062118] transition hover:bg-[#34D399] disabled:opacity-50"
                  >
                    {isBusyThis ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-3 w-3" />
                    )}
                    批准派发
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (msg.kind === 'coordinator-summary') {
      return (
        <div key={msg.id} className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F8FAFC]">
            <AgentBrandIcon id={msg.senderId} name={msg.senderName} size={26} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-[12px]">
              <span className="font-semibold text-[#0F172A]">
                {msg.senderName}
              </span>
              <span className="rounded-md bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-medium text-[#2563EB]">
                主控
              </span>
              {timeLabel && (
                <span className="font-mono text-[11px] text-[#94A3B8]">
                  {timeLabel}
                </span>
              )}
            </div>
            <div className="space-y-2 rounded-2xl bg-[#F3F5F8] px-3.5 py-2.5">
              <MarkdownContent content={msg.content} />
              {msg.images && msg.images.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {msg.images.map((img) => (
                    <ChatImageCard key={img.id} attachment={img} />
                  ))}
                </div>
              )}
              {msg.acceptancePacket && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[#E5E7EB] pt-2">
                  <button
                    type="button"
                    onClick={async () => {
                      onRecordOutboundClipboard?.(msg.acceptancePacket!);
                      await navigator.clipboard.writeText(msg.acceptancePacket!);
                      setCopiedAcceptanceId(msg.id);
                      window.setTimeout(
                        () => setCopiedAcceptanceId(null),
                        1800,
                      );
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-white px-2.5 py-1 text-[11px] font-medium text-[#2563EB] transition hover:bg-[#EFF6FF]"
                  >
                    {copiedAcceptanceId === msg.id ? (
                      <Check className="h-3 w-3 text-[#10B981]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedAcceptanceId === msg.id
                      ? '已复制验收摘要'
                      : '复制验收摘要回传网页端'}
                  </button>
                  {onOpenWebBridgeTab && (
                    <button
                      type="button"
                      onClick={() => onOpenWebBridgeTab()}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[#64748B] transition hover:bg-white hover:text-[#0F172A]"
                    >
                      <ExternalLink className="h-3 w-3" />
                      打开网页桥接
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    // worker-execution pure dialog bubble (no embedded terminal)
    const isAwaiting = Boolean(msg.awaitingConfirmation);
    const isHandoffOpen = Boolean(handoffExpanded[msg.id]);
    const isRunning = msg.status === 'running' || msg.status === 'queued';
    const isFailed = msg.status === 'failed';
    const isCancelled = msg.status === 'cancelled';
    const cleanReply = extractCleanWorkerReply(
      msg.outputSummaryLines,
      msg.content,
    );
    const taskPreview =
      msg.content.replace(/^@[a-zA-Z0-9_-]+\s+/, '').trim() || '处理当前任务';

    return (
      <div key={msg.id} className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F8FAFC]">
          <AgentBrandIcon
            id={msg.workerId || msg.senderId}
            name={msg.senderName}
            size={26}
          />
        </div>

        <div className="min-w-0 max-w-[85%] flex-1">
          {/* Minimalist Sender Header */}
          <div className="mb-1 flex flex-wrap items-center gap-2 text-[12px]">
            <span className="font-semibold text-[#0F172A]">
              {msg.senderName}
            </span>
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isFailed
                  ? 'bg-rose-500'
                  : isRunning
                    ? 'animate-pulse bg-[#2563EB]'
                    : 'bg-[#10B981]'
              }`}
            />
            {timeLabel && (
              <span className="font-mono text-[11px] text-[#94A3B8]">
                {timeLabel}
              </span>
            )}
            {isFailed && (
              <span className="rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-600">
                执行失败
              </span>
            )}
            {isCancelled && (
              <span className="rounded-md bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-medium text-[#64748B]">
                已取消
              </span>
            )}
            {msg.worktreePath && onInspectWorktree && (
              <button
                type="button"
                onClick={() => onInspectWorktree(msg.worktreePath!)}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-[#059669] transition hover:bg-emerald-100"
              >
                <GitBranch className="h-2.5 w-2.5" />
                审核 Diff
              </button>
            )}
          </div>

          {/* Automatic Cross-Agent Handoff Banner (only when present) */}
          {msg.handoffFrom && (
            <div className="mb-2 overflow-hidden rounded-xl border border-[#DBEAFE] bg-[#F8FAFC]">
              <button
                type="button"
                onClick={() => toggleHandoffExpanded(msg.id)}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] text-[#2563EB] transition hover:bg-[#EFF6FF]"
              >
                <span className="truncate">
                  已接力来自 <strong>{msg.handoffFrom.fromAgentName}</strong>
                </span>
                {isHandoffOpen ? (
                  <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                )}
              </button>
              {isHandoffOpen && msg.handoffFrom.recentLines.length > 0 && (
                <pre className="max-h-32 overflow-auto border-t border-[#E5E7EB] px-3 py-2 font-mono text-[10px] text-[#475569]">
                  {msg.handoffFrom.recentLines.join('\n')}
                </pre>
              )}
            </div>
          )}

          {/* Clean Dialog Content Bubble */}
          {isRunning ? (
            <div className="space-y-2">
              {cleanReply && (
                <div className="inline-block max-w-full rounded-2xl bg-[#F3F5F8] px-3.5 py-2.5">
                  <MarkdownContent content={cleanReply} />
                </div>
              )}
              <div className="inline-flex max-w-full items-center gap-2 rounded-2xl bg-[#EEF2F7] px-3.5 py-2 text-[12px] text-[#334155]">
                <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#2563EB]" />
                <span className="truncate">
                  {cleanReply ? '正在生成回复…' : `正在执行任务：${taskPreview}`}
                </span>
              </div>

              {isAwaiting && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span className="flex-1">
                    {msg.confirmationHint || 'CLI 正在等待人工确认'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void onSendWorkerInput(msg.id, 'y\r')}
                    className="rounded-lg bg-[#2563EB] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#1D4ED8]"
                  >
                    批准 (y)
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSendWorkerInput(msg.id, 'n\r')}
                    className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] text-[#475569] hover:bg-[#F3F5F8]"
                  >
                    拒绝 (n)
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="inline-block max-w-full rounded-2xl bg-[#F3F5F8] px-3.5 py-2.5">
              {cleanReply ? (
                <MarkdownContent content={cleanReply} />
              ) : (
                <p className="text-[13px] text-[#64748B]">
                  {isFailed
                    ? '执行未成功，请检查网络或目录权限后重试。'
                    : isCancelled
                      ? '任务已取消。'
                      : '已完成。'}
                </p>
              )}

              {msg.changedFiles && msg.changedFiles.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-[#E5E7EB] pt-2">
                  <span className="mr-1 text-[10px] text-[#64748B]">
                    变更文件:
                  </span>
                  {msg.changedFiles.map((file) => (
                    <span
                      key={file}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#334155]"
                    >
                      <FileCode2 className="h-2.5 w-2.5 text-[#10B981]" />
                      {file}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <section className="flex h-full min-w-0 flex-1 overflow-hidden bg-white">
      {/* Collapsible Persistent Session Directory */}
      {showSessionDir &&
        chatState.conversations &&
        chatState.conversations.length > 0 && (() => {
          const allConvs = chatState.conversations;
          const kw = sessionSearch.trim().toLowerCase();
          const visibleConvs = kw
            ? allConvs.filter(
                (c) =>
                  c.title.toLowerCase().includes(kw) ||
                  c.workspacePath.toLowerCase().includes(kw),
              )
            : allConvs;

          const commitRename = (convId: string, originalTitle: string) => {
            const next = editingConvTitle.trim();
            setEditingConvId(null);
            if (next && next !== originalTitle) {
              void onRenameConversation?.(convId, next);
            }
          };

          return (
            <aside className="flex h-full w-[184px] shrink-0 flex-col border-r border-[#E5E7EB] bg-[#F8FAFC] xl:w-[208px]">
              {/* Directory Header */}
              <div className="flex h-11 shrink-0 items-center justify-between gap-1.5 border-b border-[#E5E7EB] bg-white px-3">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[12px] font-semibold text-[#0F172A]">
                    会话目录
                  </span>
                  <span className="rounded-full bg-[#EEF2F7] px-1.5 py-0 font-mono text-[10px] font-medium text-[#64748B]">
                    {allConvs.length}
                  </span>
                </div>
                {onCreateConversation && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={chatState.isBusy}
                      onClick={() => void onCreateConversation(false)}
                      title="新建会话（继承当前文件夹）"
                      aria-label="新建会话"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[#E5E7EB] bg-white text-[#475569] transition hover:border-[#60A5FA] hover:bg-[#EFF6FF] hover:text-[#2563EB] disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={chatState.isBusy}
                      onClick={() => void onCreateConversation(true)}
                      title="选择项目文件夹并新建独立会话"
                      aria-label="选目录新建会话"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[#E5E7EB] bg-white text-[#475569] transition hover:border-[#60A5FA] hover:bg-[#EFF6FF] hover:text-[#2563EB] disabled:opacity-40"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Search (shown when 4+ sessions exist) */}
              {allConvs.length >= 4 && (
                <div className="shrink-0 border-b border-[#E5E7EB] px-2.5 py-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#94A3B8]" />
                    <input
                      value={sessionSearch}
                      onChange={(e) => setSessionSearch(e.target.value)}
                      placeholder="搜索会话或目录…"
                      className="w-full rounded-lg border border-[#E5E7EB] bg-white py-1 pl-6 pr-2 text-[11px] text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#60A5FA] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Session List */}
              <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
                {visibleConvs.map((conv) => {
                  const active = conv.id === chatState.activeConversationId;
                  const folderName = conv.workspacePath
                    ? conv.workspacePath.split(/[\\/]/).filter(Boolean).pop() ||
                      conv.workspacePath
                    : '未指定目录';
                  const isRenaming = editingConvId === conv.id;

                  return (
                    <div
                      key={conv.id}
                      onClick={() => {
                        if (!isRenaming && !active) {
                          void onSwitchConversation?.(conv.id);
                        }
                      }}
                      onDoubleClick={() => {
                        if (onRenameConversation) {
                          setEditingConvId(conv.id);
                          setEditingConvTitle(conv.title);
                        }
                      }}
                      title={`${conv.title}\n目录：${conv.workspacePath || '未指定'}\n双击或点击铅笔图标可重命名`}
                      className={`group rounded-xl border p-2 transition ${
                        active
                          ? 'border-[#BFDBFE] bg-white shadow-2xs'
                          : 'cursor-pointer border-transparent bg-transparent hover:border-[#E5E7EB] hover:bg-white/85'
                      }`}
                    >
                      {isRenaming ? (
                        <input
                          autoFocus
                          value={editingConvTitle}
                          onChange={(e) => setEditingConvTitle(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={() => commitRename(conv.id, conv.title)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              commitRename(conv.id, conv.title);
                            } else if (e.key === 'Escape') {
                              setEditingConvId(null);
                            }
                          }}
                          className="w-full rounded-md border border-[#60A5FA] bg-white px-1.5 py-0.5 text-[12px] font-medium text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/20"
                        />
                      ) : (
                        <div className="flex items-start justify-between gap-1">
                          <span
                            className={`min-w-0 flex-1 truncate text-[12px] leading-snug ${
                              active
                                ? 'font-semibold text-[#2563EB]'
                                : 'font-medium text-[#0F172A]'
                            }`}
                          >
                            {conv.title}
                          </span>
                          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                            {onRenameConversation && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingConvId(conv.id);
                                  setEditingConvTitle(conv.title);
                                }}
                                title="重命名会话"
                                aria-label={`重命名会话 ${conv.title}`}
                                className="rounded p-0.5 text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#2563EB]"
                              >
                                <Edit3 className="h-3 w-3" />
                              </button>
                            )}
                            {allConvs.length > 1 && (
                              <button
                                type="button"
                                disabled={chatState.isBusy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void onDeleteConversation?.(conv.id);
                                }}
                                title="删除此会话"
                                aria-label={`删除会话 ${conv.title}`}
                                className="rounded p-0.5 text-[#94A3B8] hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="mt-1.5 flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          disabled={chatState.isBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onPickConversationWorkspace?.(conv.id);
                          }}
                          title={`点击自定义此会话文件夹\n当前：${conv.workspacePath}`}
                          className={`inline-flex min-w-0 max-w-[138px] items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10px] transition ${
                            active
                              ? 'bg-[#EFF6FF] text-[#2563EB] hover:bg-[#DBEAFE]'
                              : 'bg-[#EEF2F7] text-[#64748B] hover:bg-[#E2E8F0] hover:text-[#0F172A]'
                          } disabled:opacity-40`}
                        >
                          <Folder className="h-2.5 w-2.5 shrink-0" />
                          <span className="truncate">{folderName}</span>
                        </button>
                        <span className="shrink-0 font-mono text-[10px] text-[#94A3B8]">
                          {conv.messageCount} 条
                        </span>
                      </div>
                    </div>
                  );
                })}
                {visibleConvs.length === 0 && (
                  <div className="px-2 py-6 text-center text-[11px] text-[#94A3B8]">
                    无匹配会话
                  </div>
                )}
              </div>

              <div className="shrink-0 border-t border-[#E5E7EB] bg-white px-3 py-1.5 text-[10px] text-[#94A3B8]">
                消息与目录独立本地保存
              </div>
            </aside>
          );
        })()}

      {/* Main Conversation Column */}
      <div className="flex h-full min-w-0 flex-1 flex-col bg-white">
        {/* Top 44px Minimalist Toolbar */}
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-[#E5E7EB] bg-white px-3">
          {/* Left: Session Dir Toggle + Segmented Mode Switch */}
          <div className="flex min-w-0 shrink-0 items-center gap-1.5">
            {chatState.conversations && chatState.conversations.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSessionDir((prev) => !prev)}
                title={showSessionDir ? '收起会话目录' : '展开会话目录'}
                aria-label={showSessionDir ? '收起会话目录' : '展开会话目录'}
                className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-medium transition ${
                  showSessionDir
                    ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]'
                    : 'border-[#E5E7EB] bg-white text-[#475569] hover:bg-[#F3F5F8]'
                }`}
              >
                <PanelLeft className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden 2xl:inline">会话目录</span>
              </button>
            )}
            <div className="inline-flex shrink-0 items-center rounded-full bg-[#F3F5F8] p-0.5">
            <button
              type="button"
              onClick={() => {
                setPrivateMainChat(false);
                onSetRoutingMode('auto');
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium transition xl:text-[12px] ${
                !privateMainChat && chatState.routingMode === 'auto'
                  ? 'bg-[#E0ECFF] text-[#2563EB]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <span
                className={`inline-flex h-3.5 w-6 shrink-0 items-center rounded-full p-0.5 transition ${
                  !privateMainChat && chatState.routingMode === 'auto'
                    ? 'justify-end bg-[#2563EB]'
                    : 'justify-start bg-[#CBD5E1]'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white" />
              </span>
              自动调度
            </button>
            <button
              type="button"
              onClick={() => {
                setPrivateMainChat(true);
                onSetRoutingMode('auto');
              }}
              title="直接私聊 MainAgent 讨论需求；需要改代码时自动拆单派发给编程工具并回传验收"
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium transition xl:text-[12px] ${
                privateMainChat
                  ? 'bg-[#E0ECFF] text-[#2563EB]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Bot className="h-3.5 w-3.5 shrink-0" />
              私聊总控
            </button>
            <button
              type="button"
              onClick={() => {
                setPrivateMainChat(false);
                onSetRoutingMode('manual');
              }}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium transition xl:text-[12px] ${
                !privateMainChat && chatState.routingMode === 'manual'
                  ? 'bg-[#E0ECFF] text-[#2563EB]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Hand className="h-3.5 w-3.5 shrink-0" />
              手动点名
            </button>
          </div>
        </div>

        {/* Right: Runtime Clock + Subtle Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-mono text-[11px] text-[#475569] xl:text-[12px]">
            <Clock className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
            <span className="hidden font-sans text-[11px] text-[#64748B] 2xl:inline">运行时长</span>
            <span className="tabular-nums text-[#0F172A]">
              {formatElapsed(elapsedSec)}
            </span>
          </div>

          <span className="h-3.5 w-px shrink-0 bg-[#E5E7EB]" />

          <button
            type="button"
            disabled={chatState.isBusy}
            onClick={() => onRequestHandoff?.({})}
            title="将当前会话与共享记忆手动接力移交给指定 Worker"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#64748B] transition hover:bg-[#F3F5F8] hover:text-[#0F172A] disabled:opacity-35"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
          </button>

          {chatState.isBusy && (
            <button
              type="button"
              onClick={() => void onCancelRun()}
              title="停止当前任务"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-rose-50 px-2 text-[11px] font-medium text-rose-600 transition hover:bg-rose-100"
            >
              <Square className="h-3 w-3 shrink-0" />
              停止
            </button>
          )}

          <button
            type="button"
            disabled={chatState.isBusy || chatState.messages.length === 0}
            onClick={() => void onClearSession()}
            title="清空当前群聊会话"
            aria-label="清空会话"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#64748B] transition hover:bg-[#F3F5F8] hover:text-rose-600 disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Center Unified Timeline Stream */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 py-4"
      >
        {chatState.messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center py-8 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-[#EFF6FF]">
              <MessageSquareText className="h-6 w-6 text-[#2563EB]" />
            </div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              多 Agent 群聊指挥室
            </h2>
            <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-[#64748B]">
              在一个统一时间轴内调度本地官方 CLI Agent，支持
              <span className="mx-1 whitespace-nowrap font-medium text-[#2563EB]">自动调度</span>
              （总控拆解并顺序路由）与
              <span className="mx-1 whitespace-nowrap font-medium text-[#2563EB]">手动点名</span>
              （使用 <code className="rounded bg-[#EFF6FF] px-1 py-0.5 font-mono text-[11px] text-[#2563EB]">@agent</code>{' '}
              直接派发）。跨 Agent 接力时将自动附带上游摘要与变更文件。
            </p>

            {/* Quick mention chips */}
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {(mentionOptions.length > 0
                ? mentionOptions.map((o) => ({
                    handle: o.handle,
                    label: `${o.worker.name}`,
                    available: o.available,
                    workerId: o.worker.id,
                  }))
                : [
                    {
                      handle: 'agy',
                      label: 'Antigravity',
                      available: false,
                      workerId: 'antigravity',
                    },
                    {
                      handle: 'codex',
                      label: 'Codex',
                      available: false,
                      workerId: 'codex',
                    },
                    {
                      handle: 'claude',
                      label: 'Claude Code',
                      available: false,
                      workerId: 'claude',
                    },
                  ]
              ).map((chip) => {
                return (
                  <button
                    key={chip.handle}
                    type="button"
                    onClick={() => insertMentionAtCaret(chip.handle)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#334155] transition hover:border-[#BFDBFE] hover:bg-[#EFF6FF] hover:text-[#2563EB]"
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        chip.available ? 'bg-[#10B981]' : 'bg-[#CBD5E1]'
                      }`}
                    />
                    <span className="font-mono">@{chip.handle}</span>
                    <span className="opacity-75">· {chip.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Quick prompt suggestions */}
            <div className="mt-6 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    setComposerText(prompt);
                    window.requestAnimationFrame(() =>
                      textareaRef.current?.focus(),
                    );
                  }}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5 text-left text-xs leading-relaxed text-[#334155] transition hover:border-[#BFDBFE] hover:bg-[#F3F5F8] hover:text-[#0F172A]"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-4">
            {chatState.messages.map(renderMessage)}
          </div>
        )}
      </div>

      {/* Manual Bridge Quick Bar (only when active MainAgent uses manual-bridge) */}
      {activePersonAvailability.isBridge && (
        <div className="shrink-0 border-t border-[#DBEAFE] bg-[#EFF6FF]/60 px-4 py-2">
          <div className="mx-auto max-w-4xl space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 text-[#1D4ED8]">
                <Link2 className="h-3.5 w-3.5 text-[#2563EB]" />
                <span className="font-medium">
                  网页桥接模式（{activePersonAgent?.name} · 纯手工零脚本）
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={isBridgeBusy || (!onCopyBridgeContext && !onBuildManualBridgePacket)}
                  onClick={async () => {
                    setIsBridgeBusy(true);
                    try {
                      if (onCopyBridgeContext) {
                        const ok = await onCopyBridgeContext(
                          composerText.trim() || undefined,
                        );
                        if (ok) {
                          setBridgeCopied(true);
                          window.setTimeout(() => setBridgeCopied(false), 2000);
                        }
                        return;
                      }
                      if (!onBuildManualBridgePacket) return;
                      const pkt = await onBuildManualBridgePacket(
                        composerText.trim() ||
                          '请根据当前项目上下文拆解下一步执行计划并输出标准派单 JSON。',
                        defaultCwd || undefined,
                      );
                      if (pkt) {
                        setBridgePacketPreview(pkt);
                        onRecordOutboundClipboard?.(pkt.promptText);
                        await navigator.clipboard.writeText(pkt.promptText);
                        setBridgeCopied(true);
                        window.setTimeout(() => setBridgeCopied(false), 2000);
                      }
                    } finally {
                      setIsBridgeBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  {bridgeCopied ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {bridgeCopied ? '已复制上下文' : '一键复制派单上下文'}
                </button>
                {onToggleClipboardWatch && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={clipboardWatchEnabled}
                    onClick={() =>
                      onToggleClipboardWatch(!clipboardWatchEnabled)
                    }
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium transition ${
                      clipboardWatchEnabled
                        ? 'border-[#BFDBFE] bg-white text-[#2563EB]'
                        : 'border-[#E5E7EB] bg-white/80 text-[#64748B]'
                    }`}
                  >
                    <Radio
                      className={`h-3 w-3 ${clipboardWatchEnabled ? 'animate-pulse text-[#2563EB]' : ''}`}
                    />
                    剪贴板自动回流
                  </button>
                )}
                <button
                  type="button"
                  disabled={isBridgeBusy}
                  onClick={async () => {
                    if (onPasteBridgeClipboard) {
                      const ok = await onPasteBridgeClipboard();
                      if (!ok) setShowBridgePaste(true);
                    } else {
                      setShowBridgePaste((v) => !v);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[#BFDBFE] hover:text-[#2563EB]"
                >
                  <Link2 className="h-3 w-3" />
                  手动粘贴回复并解析
                </button>
                {onOpenWebBridgeTab && (
                  <button
                    type="button"
                    onClick={() => onOpenWebBridgeTab()}
                    className="rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[10px] text-[#64748B] hover:text-[#0F172A]"
                  >
                    打开网页
                  </button>
                )}
                {onOpenPersonAgentConfig && (
                  <button
                    type="button"
                    onClick={onOpenPersonAgentConfig}
                    className="rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[10px] text-[#64748B] hover:text-[#0F172A]"
                  >
                    切换模式
                  </button>
                )}
              </div>
            </div>

            {showBridgePaste && (
              <div className="space-y-1.5 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-2.5">
                {bridgePacketPreview && (
                  <div className="text-[10px] text-[#94A3B8]">
                    最近请求包已生成（{bridgePacketPreview.promptText.length} 字符），粘贴官方回复后后端将自动解析{' '}
                    <code className="font-mono text-[#7C3AED]">
                      {'{ "dispatch": [...] }'}
                    </code>{' '}
                    生成待批准派单卡片。
                  </div>
                )}
                <textarea
                  rows={3}
                  value={bridgeReplyDraft}
                  onChange={(e) => setBridgeReplyDraft(e.target.value)}
                  placeholder='在此粘贴 Muse / GrokBot 官方回复（含 ```json { "dispatch": [...] } ```）...'
                  className="w-full rounded border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] placeholder-[#64748B] focus:border-[#8B5CF6] focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowBridgePaste(false);
                      setBridgeReplyDraft('');
                    }}
                    className="rounded px-2.5 py-1 text-[11px] text-[#94A3B8] hover:text-[#0F172A]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={
                      isBridgeBusy ||
                      !bridgeReplyDraft.trim() ||
                      !onSubmitManualBridgeReply
                    }
                    onClick={async () => {
                      if (!onSubmitManualBridgeReply) return;
                      setIsBridgeBusy(true);
                      try {
                        await onSubmitManualBridgeReply({
                          replyText: bridgeReplyDraft,
                          cwd: defaultCwd || undefined,
                          goalHint: composerText.trim() || undefined,
                        });
                        setBridgeReplyDraft('');
                        setShowBridgePaste(false);
                      } finally {
                        setIsBridgeBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded bg-[#8B5CF6] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#7C3AED] disabled:opacity-50"
                  >
                    {isBridgeBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    解析并生成待批准派单
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom Unified Input Composer */}
      <div className="shrink-0 border-t border-[#E5E7EB] bg-white px-4 py-3">
        <div className="relative mx-auto max-w-4xl">
          {/* @ Autocomplete Popover */}
          {showMentionPopover && (
            <div
              role="listbox"
              aria-label="选择 Worker Agent"
              className="absolute bottom-full left-0 z-20 mb-2 w-80 max-w-full overflow-hidden rounded-lg border border-[#2D3B55] bg-[#F3F5F8] shadow-xl"
            >
              <div className="border-b border-[#E5E7EB] bg-white px-3 py-1 text-[10px] font-medium text-[#94A3B8]">
                选择要 @ 点名的 Worker（↑↓ 切换，Enter/Tab 插入）
              </div>
              <div className="max-h-56 overflow-y-auto py-1">
                {filteredMentions.map((opt, idx) => {
                  const isHighlighted = idx === activeMentionIdx;
                  const p = getWorkerPalette(opt.worker.id);
                  return (
                    <button
                      key={opt.worker.id}
                      type="button"
                      role="option"
                      aria-selected={isHighlighted}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        if (mentionQuery) {
                          insertMentionAtCaret(opt.handle, mentionQuery);
                        }
                      }}
                      onMouseEnter={() => setActiveMentionIdx(idx)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition ${
                        isHighlighted
                          ? 'bg-[#EFF6FF] text-white'
                          : 'text-[#334155] hover:bg-[#1F2937]/70'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            opt.available ? 'bg-[#10B981]' : 'bg-[#64748B]'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`font-mono text-xs font-semibold ${p.badgeText}`}>
                              @{opt.handle}
                            </span>
                            <span className="truncate text-xs font-medium text-[#0F172A]">
                              {opt.worker.name}
                            </span>
                          </div>
                          {opt.worker.roles.length > 0 && (
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              {opt.worker.roles.slice(0, 4).map((role) => (
                                <span
                                  key={role}
                                  className="rounded border border-[#E5E7EB] bg-[#F8FAFC] px-1 py-0 font-mono text-[9px] text-[#94A3B8]"
                                >
                                  {role}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-[10px] ${
                          opt.available ? 'text-[#059669]' : 'text-[#64748B]'
                        }`}
                      >
                        {opt.available ? '就绪' : '未检出'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Smart Window-Focus Clipboard Reflow Banner (Text & Image) */}
          {clipboardSuggestion && onAcceptClipboardSuggestion && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-[11px] text-[#1E3A8A]">
              <div className="flex min-w-0 items-center gap-2">
                {clipboardSuggestion.kind === 'image' && clipboardSuggestion.imageDataUrl ? (
                  <img
                    src={clipboardSuggestion.imageDataUrl}
                    alt="剪贴板图片预览"
                    className="h-9 w-9 shrink-0 rounded-lg border border-[#BFDBFE] bg-white object-cover"
                  />
                ) : (
                  <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#2563EB]" />
                )}
                <div className="min-w-0">
                  <div className="font-medium text-[#1E40AF]">
                    {clipboardSuggestion.kind === 'image'
                      ? `检测到剪贴板新图片${clipboardSuggestion.width && clipboardSuggestion.height ? ` (${clipboardSuggestion.width}×${clipboardSuggestion.height})` : ''}`
                      : '检测到剪贴板新文本回复'}
                  </div>
                  {clipboardSuggestion.kind === 'text' && clipboardSuggestion.text && (
                    <div className="max-w-md truncate text-[10px] text-[#3B82F6]">
                      {clipboardSuggestion.text.slice(0, 90)}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {(activeBridgeProvider === 'gemini'
                  ? (['gemini', 'chatgpt'] as const)
                  : (['chatgpt', 'gemini'] as const)
                ).map((p) => {
                    const isPrimary = p === activeBridgeProvider;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => void onAcceptClipboardSuggestion(p)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                          isPrimary
                            ? 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                            : 'border border-[#BFDBFE] bg-white text-[#2563EB] hover:bg-[#DBEAFE]'
                        }`}
                      >
                        插回 {p === 'gemini' ? 'Gemini' : 'ChatGPT'}
                      </button>
                    );
                  })}
                {onAttachClipboardSuggestionToComposer && (
                  <button
                    type="button"
                    onClick={() => void onAttachClipboardSuggestionToComposer()}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] text-[#334155] hover:bg-[#F8FAFC]"
                  >
                    放入输入框
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDismissClipboardSuggestion?.()}
                  className="rounded-lg p-1 text-[#64748B] hover:bg-white hover:text-[#0F172A]"
                  title="忽略本次提示"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Voice Input Status / Fallback Tip */}
          {voiceNotice && (
            <div
              className={`mb-2 flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11px] ${
                voiceNotice.kind === 'error'
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              <span className="truncate">{voiceNotice.text}</span>
              <button
                type="button"
                onClick={() => setVoiceNotice(null)}
                aria-label="关闭语音提示"
                className="shrink-0 rounded p-0.5 hover:bg-black/5"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {/* Pasted Image Attachments Preview in Composer */}
          {composerImages.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {composerImages.map((item) => (
                <div
                  key={item.attachment.id}
                  className="relative inline-flex items-center rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-1"
                >
                  <img
                    src={item.previewUrl}
                    alt={item.attachment.label || '待发送图片'}
                    className="h-14 w-14 rounded-lg object-cover"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setComposerImages((prev) =>
                        prev.filter((x) => x.attachment.id !== item.attachment.id),
                      )
                    }
                    title="移除图片"
                    className="absolute -right-1.5 -top-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#0F172A] text-white hover:bg-rose-600"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 rounded-2xl border border-[#E5E7EB] bg-white px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition focus-within:border-[#60A5FA] focus-within:ring-2 focus-within:ring-[#3B82F6]/20">
            <button
              type="button"
              onClick={() => {
                if (!composerText.endsWith('@')) {
                  insertMentionAtCaret(mentionOptions[0]?.handle || 'codex');
                }
              }}
              title="快速插入 @ Agent 引用"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#64748B] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
            >
              <Paperclip className="h-4 w-4" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={composerText}
              onChange={(e) => {
                const value = e.target.value;
                setComposerText(value);
                syncMentionState(value, e.target.selectionStart);
              }}
              onClick={(e) => {
                syncMentionState(
                  e.currentTarget.value,
                  e.currentTarget.selectionStart,
                );
              }}
              onKeyUp={(e) => {
                if (
                  e.key === 'ArrowUp' ||
                  e.key === 'ArrowDown' ||
                  e.key === 'Enter' ||
                  e.key === 'Tab' ||
                  e.key === 'Escape'
                ) {
                  return;
                }
                syncMentionState(
                  e.currentTarget.value,
                  e.currentTarget.selectionStart,
                );
              }}
              onPaste={(e) => void handleComposerPaste(e)}
              onKeyDown={handleComposerKeyDown}
              placeholder={
                privateMainChat
                  ? `私聊 ${activePersonAgent?.name ?? 'MainAgent'}：聊方案或提需求，需要写代码时自动拆单派给编程工具并回传验收...`
                  : '输入指令或 @codex / @agy，也可 Ctrl+V 粘贴图片...'
              }
              className="max-h-[140px] min-h-[24px] flex-1 resize-none bg-transparent px-1 py-1 text-[13px] leading-relaxed text-[#0F172A] placeholder-[#94A3B8] focus:outline-none"
            />

            <span className="hidden shrink-0 items-center rounded-md border border-[#E5E7EB] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[10px] text-[#64748B] sm:inline-flex">
              ⌘↵
            </span>

            {voiceState === 'recording' ? (
              <div className="flex shrink-0 items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700">
                <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                <span className="font-mono tabular-nums">
                  {String(Math.floor(voiceSec / 60)).padStart(2, '0')}:
                  {String(voiceSec % 60).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  onClick={() => void handleStopVoiceAndTranscribe()}
                  title="结束录音并转写为文字"
                  aria-label="结束录音并转写"
                  className="ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-rose-600 text-white hover:bg-rose-700"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                </button>
                <button
                  type="button"
                  onClick={handleCancelVoice}
                  title="取消录音"
                  aria-label="取消录音"
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-rose-500 hover:bg-rose-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={voiceState === 'transcribing'}
                onClick={() => void handleStartVoice()}
                title="语音输入（点击录音自动转文字；也可按 Win + H 使用 Windows 离线语音）"
                aria-label="语音输入"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F8FAFC] text-[#475569] transition hover:border-[#BFDBFE] hover:bg-[#EFF6FF] hover:text-[#2563EB] disabled:opacity-60"
              >
                {voiceState === 'transcribing' ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#2563EB]" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>
            )}

            <button
              type="button"
              disabled={
                (!composerText.trim() && composerImages.length === 0) ||
                chatState.isBusy ||
                isSending
              }
              onClick={() => void handleSubmit()}
              title="发送指令"
              aria-label="发送指令"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2563EB] text-white transition hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {chatState.isBusy || isSending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4 stroke-[2.2]" />
              )}
            </button>
          </div>
        </div>
      </div>
      </div>
    </section>
  );
}

export default UnifiedChat;
