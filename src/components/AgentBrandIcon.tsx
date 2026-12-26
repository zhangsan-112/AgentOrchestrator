interface BrandIconProps {
  id?: string;
  name?: string;
  size?: number;
  className?: string;
}

export function OrchestratorLogo({ size = 24 }: { size?: number }) {
  return (
    <img
      src="./icon.png"
      alt="Agent Orchestrator"
      width={size}
      height={size}
      className="shrink-0 rounded-md object-cover shadow-[0_1px_2px_rgba(37,99,235,0.18)]"
      draggable={false}
    />
  );
}

export function AgentBrandIcon({
  id = '',
  name = '',
  size = 24,
  className = '',
}: BrandIconProps) {
  const key = `${id} ${name}`.toLowerCase();

  // Claude Code — coral-orange starburst
  if (key.includes('claude') || key.includes('anthropic')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <g stroke="#E06C4A" strokeWidth="2.3" strokeLinecap="round">
          <line x1="14" y1="3.5" x2="14" y2="24.5" />
          <line x1="4.9" y1="8.8" x2="23.1" y2="19.2" />
          <line x1="23.1" y1="8.8" x2="4.9" y2="19.2" />
          <line x1="8.8" y1="4.9" x2="19.2" y2="23.1" />
          <line x1="19.2" y1="4.9" x2="8.8" y2="23.1" />
          <line x1="3.5" y1="14" x2="24.5" y2="14" />
        </g>
        <circle cx="14" cy="14" r="3.2" fill="#FFFFFF" />
      </svg>
    );
  }

  // Codex / OpenAI / ChatGPT — crisp geometric hexagonal knot
  if (key.includes('codex') || key.includes('openai') || key.includes('chatgpt')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <g stroke="#0F172A" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 5.5c2.9 0 5.3 2 5.9 4.7a5.9 5.9 0 0 1 2.4 7.7 5.9 5.9 0 0 1-5.4 5.1 5.9 5.9 0 0 1-8.2-.7 5.9 5.9 0 0 1-2.5-7.6A5.9 5.9 0 0 1 11.4 9" />
          <path d="M14 9.5l3.9 2.2v4.6L14 18.5l-3.9-2.2v-4.6L14 9.5Z" />
          <path d="M14 5.5v4M19.9 10.2l-2 1.5M22.3 17.9l-4.4-1.6M16.9 23l-2.9-4.5M8.7 22.3l1.4-6M6.2 14.7l3.9-3" />
        </g>
      </svg>
    );
  }

  // Antigravity — solid dark rounded triangle with crisp white A cutout
  if (key.includes('antigravity') || key === 'agy' || key.includes('agy')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <path
          d="M11.6 4.7a2.8 2.8 0 0 1 4.8 0l8.2 14.5a2.8 2.8 0 0 1-2.4 4.2H5.8a2.8 2.8 0 0 1-2.4-4.2l8.2-14.5Z"
          fill="#0F172A"
        />
        <path
          d="M14 9.3L18.7 19h-2.5l-.9-2h-2.6l-.9 2H9.3L14 9.3Zm0 3.7l-.8 2h1.6l-.8-2Z"
          fill="#FFFFFF"
        />
      </svg>
    );
  }

  // Muse — bold geometric M badge
  if (key.includes('muse')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <path
          d="M5 9.2L10 6.5l4 3 4-3 5 2.7v9.6l-5 2.7-4-2.5-4 2.5-5-2.7V9.2Z"
          fill="#0F172A"
        />
        <path
          d="M9.5 18V10.8l4.5 3.6 4.5-3.6V18"
          stroke="#FFFFFF"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // GrokBot / xAI — sleek slashed ring
  if (key.includes('grok') || key.includes('xai')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <circle cx="14" cy="14" r="9.5" stroke="#0F172A" strokeWidth="2.2" />
        <line
          x1="8"
          y1="20"
          x2="20"
          y2="8"
          stroke="#0F172A"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  // Gemini / Google
  if (key.includes('gemini')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <path
          d="M14 3.5c.8 5.8 4.7 9.7 10.5 10.5-5.8.8-9.7 4.7-10.5 10.5-.8-5.8-4.7-9.7-10.5-10.5C9.3 13.2 13.2 9.3 14 3.5Z"
          fill="#2563EB"
        />
      </svg>
    );
  }

  // DeepSeek / Custom / Fallback
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect x="4" y="4" width="20" height="20" rx="6" fill="#EFF6FF" stroke="#BFDBFE" strokeWidth="1.5" />
      <path
        d="M14 8.5l1.6 3.9 3.9 1.6-3.9 1.6L14 19.5l-1.6-3.9L8.5 14l3.9-1.6L14 8.5Z"
        fill="#2563EB"
      />
    </svg>
  );
}
