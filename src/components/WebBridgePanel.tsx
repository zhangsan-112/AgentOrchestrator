import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardCopy,
  ClipboardPaste,
  ExternalLink,
  Loader2,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';

type ReloadableWebview = HTMLWebViewElement & { reload?: () => void };

type WebviewFailLoadEvent = Event & {
  errorCode?: number;
  errorDescription?: string;
  isMainFrame?: boolean;
};

export type WebBridgeProvider = 'gemini' | 'chatgpt';

export const WEB_BRIDGE_URLS: Readonly<Record<WebBridgeProvider, { label: string; url: string }>> = {
  gemini: {
    label: 'Gemini',
    url: 'https://gemini.google.com',
  },
  chatgpt: {
    label: 'ChatGPT',
    url: 'https://chatgpt.com',
  },
};

export interface WebBridgePanelProps {
  activeProvider: WebBridgeProvider;
  onProviderChange: (provider: WebBridgeProvider) => void;
  clipboardWatchEnabled: boolean;
  onToggleClipboardWatch: (enabled: boolean) => void;
  isBusy: boolean;
  onCopyDispatchContext: (goalHint?: string) => Promise<boolean>;
  onPasteClipboardAndParse: (sourceLabel: string, goalHint?: string) => Promise<boolean>;
  onSubmitManualText: (replyText: string, sourceLabel: string, goalHint?: string) => Promise<void>;
  onOpenExternal: (url: string) => void;
}

export function WebBridgePanel({
  activeProvider,
  onProviderChange,
  clipboardWatchEnabled,
  onToggleClipboardWatch,
  isBusy,
  onCopyDispatchContext,
  onPasteClipboardAndParse,
  onSubmitManualText,
  onOpenExternal,
}: WebBridgePanelProps) {
  const webviewRefs = useRef<Partial<Record<WebBridgeProvider, ReloadableWebview | null>>>({});
  const [embeddedProviders, setEmbeddedProviders] = useState<
    Partial<Record<WebBridgeProvider, boolean>>
  >({});
  const [visitedProviders, setVisitedProviders] = useState<WebBridgeProvider[]>([]);
  const [loadingMap, setLoadingMap] = useState<Partial<Record<WebBridgeProvider, boolean>>>({});
  const [errorMap, setErrorMap] = useState<Partial<Record<WebBridgeProvider, string | null>>>({});
  const [goalDraft, setGoalDraft] = useState('');
  const [copiedOk, setCopiedOk] = useState(false);
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [manualText, setManualText] = useState('');

  const shouldEmbedCurrent = Boolean(embeddedProviders[activeProvider]);

  useEffect(() => {
    if (!shouldEmbedCurrent) return;
    setVisitedProviders((prev) =>
      prev.includes(activeProvider) ? prev : [...prev, activeProvider],
    );
  }, [activeProvider, shouldEmbedCurrent]);

  useEffect(() => {
    const cleanups: Array<() => void> = [];
    for (const provider of visitedProviders) {
      const el = webviewRefs.current[provider];
      if (!el) continue;

      const onStartLoading = () => {
        setLoadingMap((prev) => ({ ...prev, [provider]: true }));
        setErrorMap((prev) => ({ ...prev, [provider]: null }));
      };
      const onStopLoading = () => {
        setLoadingMap((prev) => ({ ...prev, [provider]: false }));
      };
      const onFailLoad = (event: Event) => {
        const failEvent = event as WebviewFailLoadEvent;
        // Ignore ERR_ABORTED (-3) triggered by redirects or manual reloads.
        if (failEvent.isMainFrame === false || failEvent.errorCode === -3) {
          return;
        }
        setLoadingMap((prev) => ({ ...prev, [provider]: false }));
        const reason = failEvent.errorDescription || `错误码 ${failEvent.errorCode ?? '未知'}`;
        setErrorMap((prev) => ({ ...prev, [provider]: reason }));
      };

      el.addEventListener('did-start-loading', onStartLoading);
      el.addEventListener('did-stop-loading', onStopLoading);
      el.addEventListener('did-fail-load', onFailLoad);

      cleanups.push(() => {
        el.removeEventListener('did-start-loading', onStartLoading);
        el.removeEventListener('did-stop-loading', onStopLoading);
        el.removeEventListener('did-fail-load', onFailLoad);
      });
    }
    return () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  }, [visitedProviders]);

  const current = WEB_BRIDGE_URLS[activeProvider];
  const sourceLabel = `${current.label} 网页桥接`;
  const isCurrentLoading = Boolean(loadingMap[activeProvider]);
  const currentError = errorMap[activeProvider] ?? null;

  const handleReload = () => {
    try {
      setErrorMap((prev) => ({ ...prev, [activeProvider]: null }));
      webviewRefs.current[activeProvider]?.reload?.();
    } catch {
      // Ignore if webview isn't attached yet
    }
  };

  const handleCopyContext = async () => {
    const ok = await onCopyDispatchContext(goalDraft.trim() || undefined);
    if (ok) {
      setCopiedOk(true);
      window.setTimeout(() => setCopiedOk(false), 1800);
    }
  };

  const handlePasteFromClipboard = async () => {
    const ok = await onPasteClipboardAndParse(
      sourceLabel,
      goalDraft.trim() || undefined,
    );
    if (!ok) {
      setShowManualFallback(true);
    }
  };

  const handleSubmitFallback = async () => {
    const trimmed = manualText.trim();
    if (!trimmed) return;
    await onSubmitManualText(trimmed, sourceLabel, goalDraft.trim() || undefined);
    setManualText('');
    setShowManualFallback(false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
      {/* Sub-tabs: Gemini / ChatGPT */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2">
        <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-white p-0.5">
          {(['gemini', 'chatgpt'] as const).map((provider) => {
            const active = activeProvider === provider;
            return (
              <button
                key={provider}
                type="button"
                onClick={() => onProviderChange(provider)}
                className={`rounded-md px-3 py-1 text-[11px] font-medium transition ${
                  active
                    ? 'bg-[#E0ECFF] text-[#2563EB]'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {WEB_BRIDGE_URLS[provider].label}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleReload}
            title="刷新当前网页视图"
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[10px] font-medium text-[#475569] transition hover:bg-[#F3F5F8] hover:text-[#0F172A]"
          >
            <RefreshCw className={`h-3 w-3 ${isCurrentLoading ? 'animate-spin text-[#2563EB]' : ''}`} />
            刷新
          </button>
          <button
            type="button"
            onClick={() => onOpenExternal(current.url)}
            title="在系统 Chrome / Edge 浏览器中打开（推荐应对登录或验证拦截）"
            className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-1 text-[10px] font-medium text-[#2563EB] transition hover:bg-[#DBEAFE]"
          >
            <ExternalLink className="h-3 w-3" />
            在系统浏览器打开
          </button>
        </div>
      </div>

      {/* Zero-script Anti-ban Safety Strip */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-emerald-200/80 bg-emerald-50/75 px-3 py-1.5 text-[11px] text-emerald-800">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
        <span className="truncate font-medium">
          纯手工零脚本 · 防封号保护中
        </span>
        <span className="ml-auto shrink-0 text-[10px] text-emerald-700/80">
          {shouldEmbedCurrent ? '独立分区隔离' : '系统浏览器模式'}
        </span>
      </div>

      {/* 3 Core Clipboard Bridge Controls */}
      <div className="shrink-0 space-y-2 border-b border-[#E5E7EB] bg-white px-3 py-2.5">
        <input
          value={goalDraft}
          onChange={(e) => setGoalDraft(e.target.value)}
          placeholder="可选：输入本次需求（留空则自动附带共享记忆与工具列表）…"
          className="w-full rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 text-[11px] text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#60A5FA] focus:bg-white focus:outline-none"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleCopyContext()}
            className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            {copiedOk ? (
              <Check className="h-3 w-3" />
            ) : (
              <ClipboardCopy className="h-3 w-3" />
            )}
            {copiedOk ? '已复制，去 Ctrl+V' : '一键复制提问/上下文'}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handlePasteFromClipboard()}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1.5 text-[11px] font-medium text-[#334155] transition hover:border-[#BFDBFE] hover:bg-[#EFF6FF] hover:text-[#2563EB] disabled:opacity-50"
          >
            {isBusy ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <ClipboardPaste className="h-3 w-3" />
            )}
            粘贴回复 / 图片
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={clipboardWatchEnabled}
            onClick={() => onToggleClipboardWatch(!clipboardWatchEnabled)}
            title="开启后低频检测剪贴板变化；点击网页端自带「复制」按钮后自动回流到中间指挥室（默认关闭）"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[10px] font-medium transition ${
              clipboardWatchEnabled
                ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]'
                : 'border-[#E5E7EB] bg-white text-[#64748B] hover:bg-[#F3F5F8]'
            }`}
          >
            <Radio
              className={`h-3 w-3 ${clipboardWatchEnabled ? 'animate-pulse text-[#2563EB]' : ''}`}
            />
            <span>剪贴板自动回流</span>
            <span
              className={`inline-flex h-3 w-5 items-center rounded-full p-0.5 transition ${
                clipboardWatchEnabled
                  ? 'justify-end bg-[#2563EB]'
                  : 'justify-start bg-[#CBD5E1]'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-white" />
            </span>
          </button>
        </div>

        {showManualFallback && (
          <div className="space-y-1.5 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-2">
            <textarea
              rows={3}
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder='粘贴 Gemini / ChatGPT 官方回复（含 ```json { "planSummary": "...", "dispatch": [...] } ```）…'
              className="w-full resize-none rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#60A5FA] focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowManualFallback(false)}
                className="text-[10px] text-[#64748B] hover:text-[#0F172A]"
              >
                收起
              </button>
              <button
                type="button"
                disabled={isBusy || !manualText.trim()}
                onClick={() => void handleSubmitFallback()}
                className="inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-45"
              >
                <Send className="h-3 w-3" />
                解析并发送至指挥室
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Pure Isolated Manual Webviews (ZERO preload / inject / automation scripts) */}
      <div className="relative flex min-h-0 flex-1 flex-col bg-[#F8FAFC]">
        {!shouldEmbedCurrent && (
          <div className="flex flex-1 flex-col items-center justify-center px-5 py-6 text-center">
            <div className="w-full max-w-[300px] space-y-4 rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-xs">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB]">
                <ExternalLink className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-[13px] font-semibold text-[#0F172A]">
                  {current.label} 系统浏览器协作模式
                </h3>
                <p className="text-[11px] leading-relaxed text-[#64748B]">
                  直接在 Chrome / Edge 登录并对话，登录态与历史记录长期保存，零验证拦截、零封号风险。
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenExternal(current.url)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#2563EB] px-3 py-2 text-[12px] font-medium text-white transition hover:bg-[#1D4ED8]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                在系统浏览器打开 {current.label}
              </button>
              <ol className="space-y-1.5 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2.5 text-left text-[11px] text-[#475569]">
                <li>1. 对话框输入 <code>@{activeProvider} 内容</code> 自动复制（生图不塞派单 JSON）</li>
                <li>2. 在浏览器 <code>Ctrl+V</code> 发送，完事点「复制回复」或右键「复制图片」</li>
                <li>3. 切回软件窗口自动弹出【一键插回对话】，文本/图片均本地持久化</li>
              </ol>
              <button
                type="button"
                onClick={() =>
                  setEmbeddedProviders((prev) => ({
                    ...prev,
                    [activeProvider]: true,
                  }))
                }
                className="text-[10px] text-[#94A3B8] underline underline-offset-2 transition hover:text-[#475569]"
              >
                仍尝试内置视图
              </button>
            </div>
          </div>
        )}
        {shouldEmbedCurrent && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#F8FAFC] px-3 py-1 text-[10px] text-[#64748B]">
            <span>当前为内置 {current.label} 视图</span>
            <button
              type="button"
              onClick={() =>
                setEmbeddedProviders((prev) => ({
                  ...prev,
                  [activeProvider]: false,
                }))
              }
              className="font-medium text-[#2563EB] hover:underline"
            >
              切回系统浏览器协作卡片
            </button>
          </div>
        )}
        {shouldEmbedCurrent && currentError && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
            <div className="flex min-w-0 items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span className="truncate">
                页面加载受阻（{currentError}），若持续验证请切到系统浏览器
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenExternal(current.url)}
              className="shrink-0 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-100"
            >
              系统浏览器打开
            </button>
          </div>
        )}
        {visitedProviders.map((provider) => {
          const isActive = shouldEmbedCurrent && provider === activeProvider;
          return (
            <webview
              key={provider}
              ref={(el) => {
                webviewRefs.current[provider] = el as ReloadableWebview | null;
              }}
              src={WEB_BRIDGE_URLS[provider].url}
              partition="persist:web-bridge"
              allowpopups={false}
              className={
                isActive ? 'h-full w-full flex-1 bg-white' : 'hidden'
              }
            />
          );
        })}
        <div className="shrink-0 border-t border-[#E5E7EB] bg-[#F8FAFC] px-3 py-1 text-[10px] text-[#64748B]">
          支持文本与图片双向复制粘贴；切回软件窗口会自动提示插回对话，并已本地持久化。
        </div>
      </div>
    </div>
  );
}
