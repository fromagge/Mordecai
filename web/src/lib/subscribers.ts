/** A set of change listeners: `subscribe` suits useSyncExternalStore, `notify` calls them all. */
export function createSubscribers() {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      listeners.forEach((listener) => listener());
    },
  };
}
