import {
  Bot,
  BookOpen,
  FileText,
  Globe,
  ListChecks,
  Pencil,
  Plug,
  Search,
  Sparkles,
  Terminal as TermIcon,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/util";
import { GitHubIcon, JiraIcon, SlackIcon } from "./BrandIcons";

const serviceIcons: Record<string, LucideIcon> = {
  shell: TermIcon,
  file: FileText,
  edit: Pencil,
  search: Search,
  web: Globe,
  agent: Bot,
  plan: ListChecks,
  switchboard: Sparkles,
  mcp: Plug,
  memory: BookOpen,
};
export function ServiceIcon({
  service,
  size = 13,
  className,
}: {
  service?: string;
  size?: number;
  className?: string;
}) {
  if (service === "jira") return <JiraIcon size={size} className={className} />;
  if (service === "slack") return <SlackIcon size={size} className={className} />;
  if (service === "github")
    return <GitHubIcon size={size} className={cn("text-ink-2", className)} />;
  const Icon = (service && serviceIcons[service]) || Wrench;
  return <Icon size={size} className={cn("text-ink-2", className)} />;
}
