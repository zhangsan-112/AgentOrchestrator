import { useEffect, useState } from 'react';
import { Check, Copy, FolderOpen, Loader2, Maximize2, X } from 'lucide-react';
import type { ChatImageAttachment } from '../../shared/types';

export interface ChatImageCardProps {
  attachment: ChatImageAttachment;
}

export function ChatImageCard({ attachment }: ChatImageCardProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const reader = window.orchestrator?.system.readBridgeImage;
    if (!reader) {
      setLoading(false);
      return;
    }
    void reader(attachment.fileName)
      .then((res) => {
        if (!cancelled) setDataUrl(res);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attachment.fileName]);

  useEffect(() => {
    if (!zoomed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomed]);

  const handleCopyImage = async () => {
    const ok = await window.orchestrator?.system
      .writeClipboardImage?.(attachment.fileName)
      .catch(() => false);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  const handleReveal = () => {
    void window.orchestrator?.system
      .revealBridgeImage?.(attachment.fileName)
      .catch(() => false);
  };

  if (loading) {
    return (
      <div className="flex h-28 w-44 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] text-[#94A3B8]">
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-[11px] text-[#64748B]">
        图片文件已移动或无法读取（{attachment.fileName}）
      </div>
    );
  }

  return (
    <>
      <div className="group inline-flex max-w-xs flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-xs">
        <button
          type="button"
          onClick={() => setZoomed(true)}
          className="relative overflow-hidden bg-[#F8FAFC] focus:outline-none"
          title="点击放大查看"
        >
          <img
            src={dataUrl}
            alt={attachment.label || '桥接图片'}
            className="max-h-60 w-auto max-w-xs object-contain transition group-hover:opacity-95"
          />
          <span className="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-md bg-white/85 text-[#334155] opacity-0 shadow-xs backdrop-blur-xs transition group-hover:opacity-100">
            <Maximize2 className="h-3.5 w-3.5" />
          </span>
        </button>
        <div className="flex items-center justify-between gap-2 border-t border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1 text-[10px] text-[#64748B]">
          <span className="truncate">
            {attachment.width && attachment.height
              ? `${attachment.width}×${attachment.height}`
              : attachment.label || '本地图片'}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void handleCopyImage()}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-medium text-[#475569] transition hover:bg-white hover:text-[#2563EB]"
              title="复制图片到剪贴板"
            >
              {copied ? (
                <Check className="h-3 w-3 text-[#10B981]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              onClick={handleReveal}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-medium text-[#475569] transition hover:bg-white hover:text-[#0F172A]"
              title="在文件夹中显示"
            >
              <FolderOpen className="h-3 w-3" />
              位置
            </button>
          </div>
        </div>
      </div>

      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="放大预览图片"
          onClick={() => setZoomed(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/75 p-6 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90vh] max-w-[90vw] flex-col overflow-hidden rounded-2xl border border-white/20 bg-white shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setZoomed(false)}
              aria-label="关闭预览"
              className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-[#0F172A] shadow-sm hover:bg-white"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={dataUrl}
              alt={attachment.label || '桥接图片大图'}
              className="max-h-[82vh] max-w-[86vw] object-contain bg-[#F8FAFC]"
            />
            <div className="flex items-center justify-between gap-3 border-t border-[#E5E7EB] bg-white px-4 py-2 text-xs text-[#475569]">
              <span>
                {attachment.label || attachment.fileName}
                {attachment.width && attachment.height
                  ? ` · ${attachment.width}×${attachment.height}`
                  : ''}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyImage()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1 font-medium text-[#334155] hover:border-[#BFDBFE] hover:bg-[#EFF6FF] hover:text-[#2563EB]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  {copied ? '已复制图片' : '复制图片'}
                </button>
                <button
                  type="button"
                  onClick={handleReveal}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1 font-medium text-[#334155] hover:bg-[#F3F5F8]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  打开所在位置
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
