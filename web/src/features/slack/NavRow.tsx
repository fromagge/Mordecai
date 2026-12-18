import type { ReactNode } from "react";
import {
  Bell,
  MessageSquareText,
  MessagesSquare,
  AtSign,
  ListChecks,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/util";

interface NavRowProps {
  label: string;
  Icon: typeof Bell;
  isActive: boolean;
  onClick: () => void;
  badge?: number;
  extra?: ReactNode;
}

export function NavRow({ label, Icon, isActive, onClick, badge, extra }: NavRowProps) {
  return (
    <button
      className="sk-row w-full !gap-[5px] !pl-2 max-md:min-h-11"
      data-active={isActive}
      onClick={onClick}
    >
      <span className="flex w-5 shrink-0 justify-center">
        <Icon size={16} className="opacity-80" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!badge && <span className="sk-badge">{badge}</span>}
      {extra}
    </button>
  );
}
