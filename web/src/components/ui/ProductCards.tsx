import { AlertTriangle, Star } from "lucide-react";
import { cn } from "@/lib/util";

// Products from a fenced ```products block (a JSON array the agent writes from
// market_search / market_item), shown as flat rows in the chat's own list
// vocabulary. Anything that doesn't parse falls back to the plain code block.
export interface Product {
  title: string;
  name?: string; // short model name; title is the listing's own words
  specs?: string[];
  price?: string | number;
  was?: string;
  currency?: string;
  url?: string;
  image?: string;
  rating?: string | number;
  reviews?: string | number;
  seller?: string;
  shipping?: string;
  badge?: string;
  note?: string;
  warnings?: string[];
}

export const https = (url?: string) => (url && /^https:\/\//i.test(url) ? url : undefined);

export function parseProducts(text: string): Product[] | null {
  try {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : data?.products;
    if (!Array.isArray(list) || list.length === 0 || list.length > 24) return null;
    if (!list.every((p) => p && typeof p.title === "string" && p.title.trim())) return null;
    return list as Product[];
  } catch {
    return null;
  }
}

export const productName = (product: Product) => product.name || product.title;
export const flagged = (product: Product) => (product.warnings ?? []).length > 0;

export function priceText(product: Product) {
  if (product.price === undefined || product.price === "") return "";
  return `$${
    typeof product.price === "number" ? product.price.toLocaleString("es-CO") : product.price
  }`;
}

export function Thumb({ product, size }: { product: Product; size: number }) {
  const image = https(product.image);
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-white"
      style={{ width: size, height: size }}
    >
      {image && (
        <img
          src={image}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className={cn(
            "max-h-[88%] max-w-[88%] object-contain mix-blend-multiply",
            flagged(product) && "opacity-40 grayscale",
          )}
        />
      )}
    </span>
  );
}

function Row({ product, top }: { product: Product; top: boolean }) {
  const url = https(product.url);
  const bad = flagged(product);
  const verdict = [product.badge, product.note].filter(Boolean).join(": ");
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      className={
        "flex gap-3 px-2.5 py-2 font-sans no-underline hover:bg-white/[0.04] " +
        "focus-visible:bg-white/[0.06] focus-visible:outline-none"
      }
    >
      <Thumb product={product} size={48} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <span
            className={cn("min-w-0 flex-1 truncate text-sm", bad ? "text-ink-3" : "text-ink")}
            title={product.title}
          >
            {productName(product)}
          </span>
          <span
            className={cn(
              "shrink-0 text-sm font-medium tabular-nums",
              bad ? "text-ink-3" : "text-ink",
            )}
          >
            {priceText(product)}
            {product.currency && (
              <span className="ml-1 text-2xs font-normal text-ink-4">{product.currency}</span>
            )}
          </span>
        </div>
        {product.specs && product.specs.length > 0 && (
          <div className="truncate text-xs leading-5 text-ink-3">{product.specs.join(", ")}</div>
        )}
        <div className="flex min-w-0 items-center gap-2.5 text-xs leading-5 text-ink-3">
          {product.rating && (
            <span className="flex shrink-0 items-center gap-1 tabular-nums">
              <Star size={10} className="fill-ink-3 text-ink-3" />
              {product.rating}
              {product.reviews ? <span className="text-ink-4">({product.reviews})</span> : null}
            </span>
          )}
          {product.seller && <span className="min-w-0 truncate">{product.seller}</span>}
          {product.shipping && !bad && (
            <span className="shrink-0 text-ok/80">{product.shipping}</span>
          )}
          {product.was && (
            <span className="shrink-0 tabular-nums text-ink-4 line-through">${product.was}</span>
          )}
        </div>
        {bad ? (
          <div className="flex items-start gap-1.5 text-xs leading-5 text-warn">
            <AlertTriangle size={11} className="mt-[5px] shrink-0" />
            <span className="line-clamp-2">{product.warnings!.join("; ")}</span>
          </div>
        ) : (
          verdict && (
            <div
              className={cn(
                "line-clamp-2 text-xs leading-5",
                top ? "text-accent-hover" : "text-ink-2",
              )}
            >
              {verdict}
            </div>
          )
        )}
      </div>
    </a>
  );
}

export default function ProductCards({ products }: { products: Product[] }) {
  // Only the first recommendation gets the accent, so the accent means "the pick".
  const top = products.findIndex((p) => p.badge && !flagged(p));
  return (
    <div
      className={
        "not-prose my-2 divide-y divide-white/[0.05] overflow-hidden rounded-lg border " +
        "border-line bg-white/[0.015]"
      }
    >
      {products.map((product, i) => (
        <Row key={`${product.url ?? ""}-${i}`} product={product} top={i === top} />
      ))}
    </div>
  );
}
