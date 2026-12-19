export interface Crumb {
  readonly name: string;
  readonly path: string;
}

export type PickerKey = "ArrowDown" | "ArrowUp" | "Home" | "End";

export function breadcrumbSegments(path: string): readonly Crumb[] {
  const parts = path.split("/").filter((part) => part.length > 0);
  const crumbs: Crumb[] = [{ name: "/", path: "/" }];
  let walked = "";
  for (const part of parts) {
    walked = `${walked}/${part}`;
    crumbs.push({ name: part, path: walked });
  }
  return crumbs;
}

export function parentPath(path: string): string | null {
  const crumbs = breadcrumbSegments(path);
  return crumbs.length < 2 ? null : (crumbs[crumbs.length - 2]?.path ?? null);
}

export function startFolder(lastAddedPath: string | null): string {
  return lastAddedPath ? (parentPath(lastAddedPath) ?? "/") : "/";
}

export function moveFocus(key: PickerKey, index: number, count: number): number {
  if (count <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return Math.min(index + 1, count - 1);
  return Math.max(index - 1, 0);
}

export function isPickerKey(key: string): key is PickerKey {
  return key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End";
}

export function canAddFolder(path: string): boolean {
  return path !== "/";
}

export function pickTarget(selected: string | null, current: string): string {
  return selected ?? current;
}

export function folderName(path: string): string {
  return breadcrumbSegments(path).at(-1)?.name ?? path;
}
