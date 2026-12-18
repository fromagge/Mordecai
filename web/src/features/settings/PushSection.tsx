import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { api, type PushAgents } from "@/api/client";
import { currentPush, disablePush, enablePush, pushSupported } from "@/lib/push";
import { OnlineDot } from "@/components/ui/indicators";

/** Settings → Notifications: web push on this device, for Slack while Mordecai isn't on screen. */
export function PushSection() {
  const [on, setOn] = useState<boolean>();
  const [devices, setDevices] = useState(0);
  const [agents, setAgents] = useState<PushAgents>("all");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const supported = pushSupported();
  const reload = useCallback(() => {
    currentPush().then(
      (pushSubscription) => setOn(!!pushSubscription),
      () => setOn(false),
    );
    api.pushInfo().then(
      (data) => {
        setDevices(data.devices);
        setAgents(data.agents);
      },
      () => {},
    );
  }, []);
  useEffect(reload, [reload]);
  const run = (callback: () => Promise<unknown>) => {
    setBusy(true);
    setNote("");
    callback()
      .then(reload, (value) => setNote(String(value?.message ?? value)))
      .finally(() => setBusy(false));
  };
  const test = () =>
    run(async () => {
      const pushTestItem = await api.pushTest();
      setNote(
        pushTestItem.error
          ? `Sent to ${pushTestItem.sent}; ${pushTestItem.error}`
          : `Sent to ${pushTestItem.sent} device${pushTestItem.sent === 1 ? "" : "s"}.`,
      );
    });
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  return (
    <section className="space-y-2" aria-label="Notifications">
      <div>
        <h2 className="section-heading flex items-center gap-2">
          <Bell size={15} className="text-ink-3" />
          Notifications
        </h2>
        <p className="text-xs text-ink-3">
          Slack DMs, mentions, thread replies and keywords, and agents that need you or finish,
          reach this device even when Mordecai isn't open. Slack follows your Slack notification
          settings and do not disturb. Nothing is sent while a Mordecai page is on screen.
        </p>
      </div>
      <div className="card flex flex-wrap items-center gap-2 px-3 py-2.5 text-sm">
        {!supported ? (
          <span className="text-xs text-ink-3">
            {ios
              ? "On iPhone and iPad, add Mordecai to the Home Screen " +
                "(Share → Add to Home Screen) and open it from there to turn this on."
              : "This browser can't receive push notifications here."}
          </span>
        ) : (
          <>
            <OnlineDot online={!!on} />
            <span className="text-ink">
              {on === undefined ? "Checking…" : on ? "On for this device" : "Off for this device"}
            </span>
            <span className="text-xs text-ink-3">
              {devices} device{devices === 1 ? "" : "s"} subscribed
            </span>
            <span className="ml-auto flex gap-1.5">
              {on && (
                <button className="btn btn-sm" disabled={busy} onClick={test}>
                  Send a test
                </button>
              )}
              <button
                className="btn btn-sm"
                disabled={busy || on === undefined}
                onClick={() => run(on ? disablePush : enablePush)}
              >
                {on ? <BellOff size={12} /> : <Bell size={12} />}
                {on ? "Turn off" : "Turn on"}
              </button>
            </span>
          </>
        )}
        {supported && (
          <label
            className={
              "flex basis-full items-center gap-2 border-t border-white/[0.05] pt-2 " +
              "text-xs text-ink-3"
            }
          >
            Agents
            <select
              className="input w-auto"
              value={agents}
              onChange={(event) => {
                const valueItem = event.target.value as PushAgents;
                setAgents(valueItem);
                api.pushSettings(valueItem).catch((err) => setNote(String(err?.message ?? err)));
              }}
            >
              <option value="all">Needs you or finished a turn</option>
              <option value="attention">Only when they need you</option>
              <option value="off">Never</option>
            </select>
            <span className="max-sm:hidden">for every subscribed device</span>
          </label>
        )}
        {note && (
          <p role="status" className="basis-full text-xs text-ink-3">
            {note}
          </p>
        )}
      </div>
    </section>
  );
}
