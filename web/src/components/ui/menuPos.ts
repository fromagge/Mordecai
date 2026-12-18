export interface Size {
  w: number;
  h: number;
}
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function placeMenu(
  count: number,
  countItem: number,
  size: Size,
  vp: Size,
  margin = 6,
): { left: number; top: number } {
  let left = count + size.w + margin > vp.w ? count - size.w : count;
  let top = countItem + size.h + margin > vp.h ? countItem - size.h : countItem;
  left = Math.max(margin, Math.min(left, vp.w - size.w - margin));
  top = Math.max(margin, Math.min(top, vp.h - size.h - margin));
  return { left, top };
}

export function placeSubmenu(
  item: Rect,
  size: Size,
  vp: Size,
  margin = 6,
): { left: number; top: number } {
  const right = item.right - 2;
  const left = right + size.w + margin > vp.w ? item.left - size.w + 2 : right;
  const top = Math.max(margin, Math.min(item.top - 4, vp.h - size.h - margin));
  return { left: Math.max(margin, left), top };
}
