import { lazy, Suspense } from "react";

// three.js stays out of the main bundle: it loads when a model is first shown.
const ModelCanvas = lazy(() => import("./ModelCanvas"));

export function ModelView({ src, interactive = false }: { src: string; interactive?: boolean }) {
  return (
    <Suspense
      fallback={
        <div className="flex h-full w-full items-center justify-center text-xs text-ink-3">
          Loading 3D model...
        </div>
      }
    >
      <ModelCanvas src={src} interactive={interactive} />
    </Suspense>
  );
}
