export type Item = {
  id: string;
  projectId: string;
  parentThreadId: string | null;
  isPinned: boolean;
  createdAt: number;
};
export type Layout = {
  order: Record<string, string[]>;
  closed: string[];
  projects: string[];
};
export type Target = {
  id: string;
  zone: "before" | "after" | "child" | "project";
};
export const empty = (): Layout => ({
  order: {},
  closed: [],
  projects: [],
});
export const zoneAt = (ratio: number) =>
  ratio < 0.27 ? "before" : ratio > 0.73 ? "after" : "child";
export function sorted<T extends { id: string }>(items: T[], order: string[]) {
  const ranks = new Map(order.map((id, i) => [id, i]));
  return items.sort(
    (a, b) => (ranks.get(a.id) ?? -1) - (ranks.get(b.id) ?? -1),
  );
}

export function tree<T extends Item>(
  items: readonly T[],
  projects: string[],
  layout: Layout,
) {
  const byId = new Map(items.map((t) => [t.id, t]));
  const bucket = new Map<string, string>();
  const rows = new Map<string, T[]>();
  for (const t of items) {
    const group = t.isPinned
      ? "pinned"
      : t.parentThreadId && byId.has(t.parentThreadId)
        ? t.parentThreadId
        : t.projectId;
    bucket.set(t.id, group);
    if (!rows.has(group)) rows.set(group, []);
    rows.get(group)!.push(t);
  }
  for (const [key, list] of rows) {
    list.sort((a, b) => b.createdAt - a.createdAt);
    sorted(list, layout.order[key] ?? []);
  }
  function path(id: string) {
    const seen = new Set<string>();
    while (byId.has(id)) {
      if (seen.has(id)) throw new Error("Нельзя перенести тред в его потомка");
      seen.add(id);
      id = bucket.get(id)!;
    }
    return { seen, root: id };
  }
  function move(id: string, target: Target) {
    const source = byId.get(id),
      dest = byId.get(target.id);
    const { zone } = target;
    if (
      !source ||
      (zone === "project" ? !projects.includes(target.id) : !dest) ||
      id === target.id
    )
      throw new Error("Выберите другой тред или проект");
    const key =
      zone === "project" || zone === "child"
        ? target.id
        : bucket.get(target.id)!;
    if (source.isPinned !== (key === "pinned"))
      throw new Error("Сначала измените закрепление через меню треда");
    const parent = byId.has(key) ? key : null;
    const { seen, root } = path(key);
    const projectId = parent
      ? byId.get(parent)!.projectId
      : root === "pinned"
        ? source.projectId
        : root;
    if (root !== "pinned" && root !== projectId)
      throw new Error("Выберите заголовок целевого проекта.");
    let ancestor = parent;
    const visited = new Set();
    while (ancestor) {
      if (ancestor === id || visited.has(ancestor))
        throw new Error("Нельзя перенести тред в его потомка");
      visited.add(ancestor);
      ancestor = byId.get(ancestor)?.parentThreadId ?? null;
    }
    const next = {
      ...layout,
      order: { ...layout.order },
      closed: layout.closed.filter((k) => !seen.has(k) && k !== root),
    };
    const old = bucket.get(id)!;
    if (next.order[old])
      next.order[old] = next.order[old].filter((x) => x !== id);
    const siblings = (rows.get(key) ?? [])
      .map((t) => t.id)
      .filter((x) => x !== id);
    const pos =
      zone === "after" || zone === "before"
        ? siblings.indexOf(target.id) + Number(zone === "after")
        : 0;
    siblings.splice(pos, 0, id);
    next.order[key] = siblings;
    const parentThreadId =
      source.isPinned || (key === old && !byId.has(key) && zone !== "project")
        ? source.parentThreadId
        : parent;
    return { next, parentThreadId, projectId };
  }
  return { rows, byId, bucket, path, move };
}
