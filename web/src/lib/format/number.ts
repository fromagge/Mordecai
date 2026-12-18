/** Dollars with cents: "$1.50". */
export const formatMoney = (count: number) => `$${count.toFixed(2)}`;

/** A count in the viewer's locale, compact from ten thousand up: "1,234", "12K". */
export const formatCount = (count: number) =>
  count.toLocaleString(undefined, {
    maximumFractionDigits: 1,
    ...(Math.abs(count) >= 10000 ? { notation: "compact" as const } : {}),
  });

/** Money that may be tiny or negative: "$0.04", "<$0.01" for a sliver, "-$0.20". */
export const formatSmallMoney = (count: number) =>
  count < 0
    ? `-${formatMoney(-count)}`
    : count > 0 && count < 0.005
      ? "<$0.01"
      : formatMoney(count);

/** A price per unit with the digits it needs: "$0.006", "$0.10". */
export const formatPrice = (count: number) =>
  `$${count < 0.01 ? count.toFixed(3) : count.toFixed(2)}`;
