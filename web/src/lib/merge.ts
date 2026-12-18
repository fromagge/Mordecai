export function upsertById<T extends { id: string }>(list: T[], row: T): T[] {
  const i = list.findIndex((value) => value.id === row.id);
  if (i < 0) return [...list, row];
  if (JSON.stringify(list[i]) === JSON.stringify(row)) return list;
  const next = list.slice();
  next[i] = row;
  return next;
}

export function pendingCount(
  row: { pending_permissions?: number | null },
  local: string[] | undefined,
): number {
  return local ? local.length : (row.pending_permissions ?? 0);
}
