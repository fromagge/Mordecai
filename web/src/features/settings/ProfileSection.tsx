import { useEffect, useRef, useState } from "react";
import { AppWindow, Camera, Download, Loader2 } from "lucide-react";
import { api } from "@/api/client";
import { toast } from "@/components/ui/Dialogs";
import { setMe, useMe } from "@/lib/me";
import { install, installed, useCanInstall } from "@/lib/pwa";
import { OnlineDot } from "@/components/ui/indicators";
import { UserAvatar } from "@/components/ui/avatars";

export function ProfileSection() {
  const me = useMe();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => setName(me?.display_name ?? ""), [me?.display_name]);
  const loginName = me?.name || me?.email || "";
  const saveName = async () => {
    if (name.trim() === (me?.display_name ?? "")) return;
    try {
      setMe(await api.updateMe({ display_name: name.trim() }));
      toast("Name saved", "ok");
    } catch (error: any) {
      toast(error?.message ?? String(error), "error");
    }
  };
  const upload = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      setMe(await api.uploadAvatar(file));
    } catch (error: any) {
      toast(error?.message ?? String(error), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section id="profile" className="space-y-2">
      <h2 className="section-heading">Profile</h2>
      <div className="card flex items-center gap-4 p-4 max-md:flex-col max-md:items-start">
        <button
          type="button"
          className="group relative shrink-0 rounded-full"
          title="Change picture"
          aria-label="Change picture"
          onClick={() => picker.current?.click()}
        >
          <UserAvatar me={me} size={64} />
          <span
            className={
              "absolute inset-0 flex items-center justify-center rounded-full " +
              "bg-black/50 text-white opacity-0 transition-opacity " +
              "group-hover:opacity-100"
            }
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
          </span>
        </button>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          hidden
          onChange={(event) => {
            upload(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <div className="min-w-0 flex-1 space-y-1.5 max-md:w-full">
          <label className="label" htmlFor="profile-name">
            Display name
          </label>
          <input
            id="profile-name"
            className="input"
            value={name}
            placeholder={loginName || "Your name"}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            onBlur={saveName}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              )
                (event.target as HTMLInputElement).blur();
            }}
          />
          <div className="flex flex-wrap items-center gap-2 text-2xs text-ink-3">
            <span>
              Signed in{loginName ? ` as ${loginName}` : ""}
              {me?.method ? ` · ${me.method === "oidc" ? "Authentik" : me.method}` : ""}
            </span>
            <span className="flex-1" />
            <button type="button" className="btn btn-sm" onClick={() => picker.current?.click()}>
              Change picture
            </button>
            {me?.avatar && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    setMe(await api.removeAvatar());
                  } catch (error: any) {
                    toast(error?.message ?? String(error), "error");
                  }
                }}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
/** Settings → App: Mordecai installed as its own app (its own window, icon badge, push on iOS). */
export function AppSection() {
  const canInstall = useCanInstall();
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  const [done, setDone] = useState(installed());
  return (
    <section className="space-y-2" aria-label="App">
      <div>
        <h2 className="section-heading flex items-center gap-2">
          <AppWindow size={15} className="text-ink-3" />
          App
        </h2>
        <p className="text-xs text-ink-3">
          Install Mordecai to get its own window and icon, a count of what's waiting on the icon,
          and it opens even while the hub is unreachable.
        </p>
      </div>
      <div className="card flex flex-wrap items-center gap-2 px-3 py-2.5 text-sm">
        <OnlineDot online={done} />
        <span className="text-ink">
          {done
            ? "Running as the installed app"
            : canInstall
              ? "Ready to install on this device"
              : "Not installed here"}
        </span>
        {!done && canInstall && (
          <button className="btn btn-sm ml-auto" onClick={() => install().then(setDone)}>
            <Download size={12} />
            Install
          </button>
        )}
        {!done && !canInstall && (
          <span className="basis-full text-xs text-ink-3">
            {ios
              ? "On iPhone and iPad: Share → Add to Home Screen."
              : "Use the browser's menu (Install Mordecai, or Add to Home Screen) " +
                "if it's offered; it may already be installed."}
          </span>
        )}
      </div>
    </section>
  );
}
