export function orderActivity<T extends { at: string }>(rows: T[], newest: boolean) {
  return [...rows].sort(
    (first, second) =>
      ((Date.parse(first.at) || 0) - (Date.parse(second.at) || 0)) * (newest ? -1 : 1),
  );
}
