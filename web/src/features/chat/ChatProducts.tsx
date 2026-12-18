import { useMemo } from "react";
import { AlertTriangle, ShoppingBag } from "lucide-react";
import type { Session } from "@/types";
import { Block } from "./AnalysisView";
import { useSessionCache } from "@/store/storeContext";
import {
  flagged,
  https,
  parseProducts,
  priceText,
  productName,
  Thumb,
  type Product,
} from "@/components/ui/ProductCards";

const block = /```products[^\n]*\n([\s\S]*?)```/g;

// Every product this chat showed (```products blocks in its answers), newest
// first, one row per listing.
export function ChatProducts({ session }: { session: Session }) {
  const cache = useSessionCache(session.id);
  const products = useMemo(() => {
    const byURL = new Map<string, Product>();
    const events = [...cache.events.values()].sort((a, b) => b.seq - a.seq);
    for (const { event } of events) {
      if (event?.type !== "assistant") continue;
      for (const part of event.message?.content ?? []) {
        if (part?.type !== "text" || !part.text?.includes("```products")) continue;
        for (const match of String(part.text).matchAll(block)) {
          for (const product of parseProducts(match[1]) ?? []) {
            const key = https(product.url) ?? productName(product);
            if (!byURL.has(key)) byURL.set(key, product);
          }
        }
      }
    }
    return [...byURL.values()];
  }, [cache.events]);
  if (products.length === 0) return null;
  return (
    <Block title="Products" count={products.length}>
      <ul className="-mt-0.5 px-1.5 pb-2">
        {products.map((product, i) => {
          const bad = flagged(product);
          return (
            <li key={`${product.url ?? ""}-${i}`}>
              <a
                href={https(product.url)}
                target="_blank"
                rel="noreferrer noopener"
                title={product.title}
                className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-white/[0.04]"
              >
                <Thumb product={product} size={28} />
                <span className="min-w-0 flex-1">
                  <span
                    className={
                      "flex items-center gap-1 truncate text-sm " +
                      (bad ? "text-ink-3" : "text-ink")
                    }
                  >
                    {bad && <AlertTriangle size={11} className="shrink-0 text-warn" />}
                    <span className="truncate">{productName(product)}</span>
                  </span>
                  {(product.specs?.length || product.seller) && (
                    <span className="block truncate text-xs text-ink-3">
                      {product.specs?.length ? product.specs.join(", ") : product.seller}
                    </span>
                  )}
                </span>
                <span
                  className={
                    "shrink-0 font-mono text-3xs tabular-nums " +
                    (bad ? "text-ink-4 line-through" : "text-ink-2")
                  }
                >
                  {priceText(product)}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </Block>
  );
}
