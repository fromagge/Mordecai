import { Copy, KeyRound, RotateCcw, SquareTerminal } from "lucide-react";
import { toast } from "@/components/ui/Dialogs";
import { agentName } from "./traceUtil";
import { type SignIn } from "@/types/trace";

// Shown when the agent CLI's own login expired: the turn was stopped instead of
// failing over and over, and the person signs in on that machine and retries.
export function SignInBanner({
  signIn,
  onShell,
  onRetry,
}: {
  signIn: SignIn;
  onShell?: () => void;
  onRetry?: () => void;
}) {
  const name = agentName(signIn.agent);
  const where = signIn.host ? ` on ${signIn.host}` : "";
  return (
    <div
      role="alert"
      className="border-b border-warn/25 bg-warn/[0.08] px-4 py-2.5 text-xs text-warn"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <KeyRound size={15} className="shrink-0 text-warn" />
        <span className="font-medium">
          {name} needs you to sign in again{where}.
        </span>
        <span className="text-warn/70">Your message wasn't lost — sign in, then retry.</span>
        <span className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
          {onShell && (
            <button
              className="btn btn-sm"
              onClick={onShell}
              title={`Open a shell${where} to run the login command`}
            >
              <SquareTerminal size={13} />
              Open shell{where}
            </button>
          )}
          {onRetry && (
            <button
              className="btn btn-sm border-warn/40 bg-warn/15 text-warn hover:bg-warn/25"
              onClick={onRetry}
            >
              <RotateCcw size={13} />
              Retry last message
            </button>
          )}
        </span>
      </div>
      {signIn.login && (
        <div className="mt-2 flex items-center gap-2 pl-[1.6rem]">
          <span className="text-warn/70">Run{where}:</span>
          <code
            className={
              "rounded border border-warn/25 bg-black/30 px-1.5 py-0.5 font-mono " +
              "text-[0.7rem] text-warn"
            }
          >
            {signIn.login}
          </code>
          <button
            className="icon-btn h-6 w-6 text-warn hover:text-white"
            aria-label="Copy login command"
            title="Copy"
            onClick={() =>
              navigator.clipboard
                .writeText(signIn.login.replace(/\s*\(then type \/login\)$/, ""))
                .then(() => toast("Copied", "ok"))
            }
          >
            <Copy size={12} />
          </button>
        </div>
      )}
      {signIn.detail && (
        <div
          className="mt-1 truncate pl-[1.6rem] text-[0.65rem] text-warn/50"
          title={signIn.detail}
        >
          {signIn.detail}
        </div>
      )}
    </div>
  );
}
