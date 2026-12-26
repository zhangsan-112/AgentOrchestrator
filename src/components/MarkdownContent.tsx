import { isValidElement, useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy, ExternalLink } from 'lucide-react';

export interface MarkdownContentProps {
  content: string;
  className?: string;
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractNodeText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

function CodeBlock({
  language,
  code,
}: {
  language: string | null;
  code: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1500);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  }, [code]);

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F8FAFC]">
      <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-[#F1F5F9] px-3 py-1.5">
        <span className="rounded border border-[#E2E8F0] bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide text-[#64748B]">
          {language || 'text'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2 py-0.5 text-[10px] font-medium text-[#475569] transition hover:border-[#2563EB]/40 hover:text-[#2563EB]"
          title="复制代码"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[#10B981]" />
              <span className="text-emerald-600">已复制</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto px-3.5 py-2.5 font-mono text-[12px] leading-relaxed text-[#0F172A]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function isSafeExternalUrl(href: string | undefined): href is string {
  if (!href) return false;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mb-2 mt-3 text-base font-semibold tracking-tight text-[#0F172A] first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-1.5 mt-3 text-sm font-semibold tracking-tight text-[#0F172A] first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-1.5 mt-2.5 text-[13px] font-semibold text-[#1E293B] first:mt-0">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mb-1 mt-2 text-xs font-semibold uppercase tracking-wide text-[#475569] first:mt-0">
      {children}
    </h4>
  ),
  p: ({ children }) => (
    <p className="mb-2 whitespace-pre-wrap break-words leading-relaxed text-[#1E293B] last:mb-0">
      {children}
    </p>
  ),
  ul: ({ children }) => (
    <ul className="mb-2 ml-4 list-disc space-y-1 text-[#1E293B] marker:text-[#94A3B8] last:mb-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-2 ml-4 list-decimal space-y-1 text-[#1E293B] marker:text-[#94A3B8] last:mb-0">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 rounded-r-lg border-l-2 border-[#2563EB]/60 bg-[#EFF6FF]/60 px-3 py-1.5 text-[#334155]">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-[#E5E7EB]" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border border-[#E5E7EB]">
      <table className="w-full border-collapse text-left text-xs">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-[#F8FAFC] text-[#334155]">{children}</thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-[#E5E7EB] bg-white">
      {children}
    </tbody>
  ),
  tr: ({ children }) => <tr className="hover:bg-[#F8FAFC]">{children}</tr>,
  th: ({ children }) => (
    <th className="border-b border-[#E5E7EB] px-3 py-1.5 font-semibold text-[#0F172A]">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-1.5 text-[#334155]">{children}</td>
  ),
  a: ({ href, children }) => {
    const safe = isSafeExternalUrl(href);
    return (
      <a
        href={safe ? href : '#'}
        onClick={(e) => {
          e.preventDefault();
          if (safe) {
            void window.orchestrator?.system
              .openExternal(href)
              .catch(() => {});
          }
        }}
        title={safe ? href : undefined}
        className="inline-flex items-center gap-0.5 text-[#2563EB] underline decoration-[#2563EB]/30 underline-offset-2 transition hover:text-[#1D4ED8] hover:decoration-[#1D4ED8]"
      >
        <span>{children}</span>
        {safe && <ExternalLink className="h-3 w-3 shrink-0 opacity-75" />}
      </a>
    );
  },
  pre: ({ children }) => {
    if (
      isValidElement<{ className?: string; children?: ReactNode }>(children)
    ) {
      const className = children.props.className ?? '';
      const langMatch = /language-([^\s]+)/.exec(className);
      const language = langMatch ? langMatch[1] : null;
      const code = extractNodeText(children.props.children).replace(/\n$/, '');
      return <CodeBlock language={language} code={code} />;
    }
    return <CodeBlock language={null} code={extractNodeText(children)} />;
  },
  code: ({ className, children }) => {
    return (
      <code
        className={`rounded border border-[#E2E8F0] bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[0.88em] text-[#2563EB] ${className ?? ''}`}
      >
        {children}
      </code>
    );
  },
};

export function MarkdownContent({ content, className }: MarkdownContentProps) {
  return (
    <div
      className={`min-w-0 break-words text-[13px] leading-relaxed text-[#1E293B] ${className ?? ''}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={MARKDOWN_COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default MarkdownContent;
