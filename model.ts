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

export function moveProject(
  visible: readonly string[],
  source: string,
  { id, zone }: Target,
): string[] | null {
  if (
    (zone !== "before" && zone !== "after") ||
    source === id ||
    !visible.includes(source) ||
    !visible.includes(id) ||
    new Set(visible).size !== visible.length
  )
    return null;
  const next = visible.filter((key) => key !== source);
  const position = next.indexOf(id) + Number(zone === "after");
  if (visible[position] === source) return null;
  next.splice(position, 0, source);
  return next;
}

export function projectSections(
  previous: readonly string[],
  ordered: readonly string[],
): string[] {
  const visible = new Set(ordered.map((id) => `project:${id}`));
  const projects = [...visible];
  const grouped = previous.includes("projects");
  const next: string[] = [];
  let used = 0;
  let insertAt = -1;
  for (const section of previous) {
    if (section === "projects") {
      if (insertAt === -1) insertAt = next.length;
    } else if (visible.has(section)) {
      if (!grouped && used < projects.length) next.push(projects[used++]);
    } else {
      next.push(section);
    }
    if (!grouped && section.startsWith("project:")) insertAt = next.length;
  }
  if (insertAt === -1) insertAt = next.indexOf("threads");
  next.splice(
    insertAt === -1 ? next.length : insertAt,
    0,
    ...projects.slice(used),
  );
  return next;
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
