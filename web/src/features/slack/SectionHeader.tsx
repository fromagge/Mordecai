import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/util";

interface SectionHeaderProps {
  title: string;
  collapsed: boolean;
  isSearching: boolean;
  onToggle: () => void;
}

export function SectionHeader({ title, collapsed, isSearching, onToggle }: SectionHeaderProps) {
  return (
    <button
      className={
        "flex h-7 w-full items-center gap-[5px] rounded-[4px] pl-2 text-left " +
        "text-[0.9375rem] font-medium text-[var(--sk-side-text)] " +
        "hover:bg-[var(--sk-side-hover)] max-md:min-h-11"
      }
      aria-expanded={!collapsed}
      onClick={onToggle}
    >
      <span className="flex w-5 shrink-0 justify-center">
        <ChevronDown
          size={16}
          className={cn("transition-transform", collapsed && !isSearching && "-rotate-90")}
        />
      </span>
      {title}
    </button>
  );
}
