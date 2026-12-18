import { Unplug, RefreshCw } from "lucide-react";
import { Empty } from "@/components/ui/layout";

interface SlackDisconnectedProps {
  nodeName: string;
  onRetry: () => void;
}

export function SlackDisconnected({ nodeName, onRetry }: SlackDisconnectedProps) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <Empty icon={Unplug} title="Slack is disconnected" className="max-w-sm">
        <p className="text-sm text-ink-3">
          The Slack login on {nodeName} expired. Update <code>SLACK_TOKEN</code> and{" "}
          <code>SLACK_D_COOKIE</code> in its Slack env file, then try again.
        </p>
        <button className="btn btn-sm mt-3" onClick={onRetry}>
          <RefreshCw size={13} /> Try again
        </button>
      </Empty>
    </div>
  );
}
