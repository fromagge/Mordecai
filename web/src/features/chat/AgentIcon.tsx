import type { ComponentType } from "react";
import { GitHubIcon } from "@/components/ui/BrandIcons";
import type { AgentInfo } from "@/types";

type IconProps = { size?: number; className?: string };

/** Claude's starburst, in Claude orange. */
export function ClaudeIcon({ size = 14, className }: IconProps) {
  const rays = Array.from({ length: 8 }, (_, index) => index * 22.5);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      {rays.map((angle) => (
        <rect
          key={angle}
          x="10.9"
          y="1.5"
          width="2.2"
          height="21"
          rx="1.1"
          fill="#D97757"
          transform={`rotate(${angle} 12 12)`}
        />
      ))}
    </svg>
  );
}

/** Codex runs in a terminal: a prompt in a rounded square. */
export function CodexIcon({ size = 14, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <rect x="2.5" y="3.5" width="19" height="17" rx="4" />
      <path d="m7.5 9.5 3 2.5-3 2.5" />
      <path d="M13 15h4" />
    </svg>
  );
}

const ICONS: Record<AgentInfo["kind"], ComponentType<IconProps>> = {
  claude: ClaudeIcon,
  codex: CodexIcon,
  copilot: GitHubIcon,
};

export function agentIconFor(kind: string | undefined): ComponentType<IconProps> {
  return ICONS[kind as AgentInfo["kind"]] ?? CodexIcon;
}

export function AgentIcon({ kind, ...props }: IconProps & { kind: string | undefined }) {
  const Icon = agentIconFor(kind);
  return <Icon {...props} />;
}
