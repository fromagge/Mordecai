import { useEffect, useState } from "react";
import { Logo } from "@/components/ui/Logo";
import { ArrowRight, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { api } from "@/api/client";
import type { AuthConfig } from "@/types";

const nextPath = () => {
  const text = location.pathname + location.search;
  return text.startsWith("/") && !text.startsWith("//") ? text : "/";
};

export default function Login({ onDone }: { onDone: () => void }) {
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState(
    () => new URLSearchParams(location.search).get("auth_error") ?? "",
  );
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.authConfig().then(setCfg);
  }, []);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api.login(pw);
      onDone();
    } catch (error: any) {
      setErr(
        error.status === 401
          ? "Wrong password"
          : error.status === 403
            ? "Password sign-in is disabled"
            : (error.message ?? "Login failed"),
      );
    } finally {
      setBusy(false);
    }
  };
  const oidc = cfg?.oidc;
  const password = cfg ? cfg.password : true;
  return (
    <div
      className={
        "relative flex h-full items-center justify-center overflow-hidden " + "bg-canvas px-4"
      }
    >
      <div
        className={
          "pointer-events-none absolute inset-0 " +
          "bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,rgba(162,119,255,0.16),transparent_70%),radial-gradient(ellipse_40%_40%_at_80%_100%,rgba(97,255,202,0.06),transparent_70%)]"
        }
      />
      <div
        className={
          "pointer-events-none absolute inset-0 opacity-[0.35] " +
          "[background-image:linear-gradient(rgba(255,255,255,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.03)_1px,transparent_1px)] " +
          "[background-size:44px_44px] " +
          "[mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]"
        }
      />
      <div className="relative w-[23.75rem] max-w-full animate-slide-up">
        <div className="mb-6 flex flex-col items-center text-center">
          <Logo size={48} glow motion="loop" className="mb-4" />
          <h1 className="font-hoves text-[1.75rem] font-light tracking-tight text-ink">Mordecai</h1>
        </div>
        <div
          className={
            "rounded-2xl border border-white/[0.08] bg-panel/80 p-6 shadow-pop " + "backdrop-blur"
          }
        >
          {!cfg && (
            <div className="flex justify-center py-6">
              <Loader2 size={18} className="animate-spin text-ink-4" />
            </div>
          )}
          {cfg && oidc && (
            <a
              href={`/api/auth/oidc/login?next=${encodeURIComponent(nextPath())}`}
              className={
                "group flex h-10 w-full items-center justify-center gap-2 rounded-lg " +
                "bg-ink text-sm font-medium text-canvas transition-colors " +
                "hover:bg-white"
              }
            >
              <ShieldCheck size={16} className="text-accent" />
              {oidc.label || "Sign in with Authentik"}
              <ArrowRight
                size={14}
                className="text-ink-3 transition-transform group-hover:translate-x-0.5"
              />
            </a>
          )}
          {cfg && oidc && password && (
            <div
              className={
                "my-5 flex items-center gap-3 text-2xs uppercase tracking-[0.12em] " + "text-ink-4"
              }
            >
              <span className="h-px flex-1 bg-white/[0.07]" />
              Or
              <span className="h-px flex-1 bg-white/[0.07]" />
            </div>
          )}
          {cfg && password && (
            <form onSubmit={submit} className="space-y-3">
              <div>
                <label className="label" htmlFor="pw">
                  Password
                </label>
                <div className="relative">
                  <KeyRound
                    size={14}
                    className={
                      "pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 " + "text-ink-4"
                    }
                  />
                  <input
                    id="pw"
                    autoFocus={!oidc}
                    type="password"
                    autoComplete="current-password"
                    className="input h-10 pl-9"
                    value={pw}
                    onChange={(event) => setPw(event.target.value)}
                    placeholder={oidc ? "Break-glass password" : "Password"}
                  />
                </div>
              </div>
              <button
                className={oidc ? "btn h-10 w-full" : "btn btn-primary h-10 w-full"}
                disabled={busy || !pw}
              >
                {busy && <Loader2 size={14} className="animate-spin" />}Sign in
              </button>
            </form>
          )}
          {cfg && !password && !oidc && (
            <div className="text-center text-sm text-ink-3">
              No sign-in method is configured on this hub.
            </div>
          )}
          {err && (
            <div
              role="alert"
              className={
                "mt-3 rounded-lg border border-err/20 bg-err/[0.07] px-3 py-2 " +
                "text-center text-sm text-err"
              }
            >
              {err}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
