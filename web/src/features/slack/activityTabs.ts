import { AtSign, Bell, Inbox, MessageSquare, MessageSquareText, Smile } from "lucide-react";
import { type ActivityItem } from "@/types/slackConversation";

export type ActivityTab = "all" | "dms" | ActivityItem["kind"];
export const ACTIVITY_TABS: { id: ActivityTab; label: string; icon: typeof Bell }[] = [
  { id: "all", label: "All", icon: Inbox },
  { id: "dms", label: "DMs", icon: MessageSquare },
  { id: "mention", label: "Mentions", icon: AtSign },
  { id: "thread", label: "Threads", icon: MessageSquareText },
  { id: "reaction", label: "Reactions", icon: Smile },
];
