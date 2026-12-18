export function keyedStore<T>(empty: T) {
  const values: Record<string, T> = {};
  const listeners = new Map<string, Set<() => void>>();
  return {
    values,
    get: (id: string) => values[id] ?? empty,
    subscribe(id: string, fn: () => void) {
      let set = listeners.get(id);
      if (!set) {
        set = new Set();
        listeners.set(id, set);
      }
      set.add(fn);
      return () => {
        set!.delete(fn);
        if (!set!.size) listeners.delete(id);
      };
    },
    update(id: string, callback: (nonNullable: T) => T) {
      const prev = values[id] ?? empty,
        next = callback(prev);
      if (next === prev) return;
      values[id] = next;
      listeners.get(id)?.forEach((fn) => fn());
    },
    retain(ids: Set<string>) {
      for (const id of Object.keys(values))
        if (!ids.has(id)) {
          delete values[id];
          listeners.get(id)?.forEach((fn) => fn());
        }
    },
  };
}
