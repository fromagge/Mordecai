import { useEffect, useSyncExternalStore } from "react";
import { api } from "@/api/client";
import type { Me } from "@/types";
import { createSubscribers } from "./subscribers";

let current: Me | null = null;
let loading: Promise<void> | null = null;
const meSubscribers = createSubscribers();

export function setMe(me: Me | null) {
  current = me;
  meSubscribers.notify();
}

export function loadMe() {
  loading ??= api
    .me()
    .then(setMe)
    .catch(() => setMe(null))
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function useMe(): Me | null {
  const me = useSyncExternalStore(meSubscribers.subscribe, () => current);
  useEffect(() => {
    if (!current) void loadMe();
  }, []);
  return me;
}

export const displayName = (me: Me | null, fallback = "Me") =>
  me?.display_name || me?.name || me?.email || fallback;
