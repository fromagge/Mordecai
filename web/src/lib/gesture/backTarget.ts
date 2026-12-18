// Pages register what a right swipe means for them, so the shell can decide before the drag
// starts whether it opens the nav drawer, drags a pane away, or closes something in place.
export type BackTarget = {
  commit: () => void;
  // When both are given the swipe drags `pane` right, revealing `under` with parallax.
  pane?: () => HTMLElement | null;
  under?: () => HTMLElement | null;
};

type Provider = () => BackTarget | undefined;
const providers: Provider[] = [];

export function registerBackTarget(provider: Provider): () => void {
  providers.push(provider);
  return () => {
    const at = providers.indexOf(provider);
    if (at >= 0) providers.splice(at, 1);
  };
}

export function getBackTarget(): BackTarget | undefined {
  for (let i = providers.length - 1; i >= 0; i--) {
    const target = providers[i]();
    if (target) return target;
  }
  return undefined;
}
