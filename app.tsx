import {
  useState,
  useRef,
  useEffect,
  useMemo,
  type PointerEvent as ReactPointer,
} from "react";
import {
  definePluginApp,
  experimental_useSidebarThreads as useThreads,
  experimental_useThreadRequests as useRequests,
  experimental_ThreadStatusGlyph as Glyph,
  experimental_ThreadActionsMenu as Menu,
  experimental_ThreadActionsContextMenu as Context,
  experimental_Icon as Icon,
  experimental_ProviderIcon as Provider,
  experimental_useSidebarThreadSplit as useSplit,
  experimental_resolveThreadStatus as resolveStatus,
  ThreadTitle,
  useSdk,
  useRpc,
  useBbNavigate,
  useSidebarThreadRowStatus,
  useSidebarThreadDraftIds,
  type PluginSidebarThread as Thread,
  type PluginSidebarProject as Project,
  type PluginThreadListProps,
} from "@get-bb/plugin-sdk/app";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import type { contract } from "./server";
import { toast } from "sonner";
import { z } from "zod";
import {
  tree, sorted, empty, moveProject, projectSections,
  type Layout, type Target,
} from "./model.ts";
import { begin } from "./drag.ts";
import { replyTime, rowState, waitLabel } from "./row-state.ts";
import "./style.css";

const key = "thread-drag:layout-v1";
const seenKey = "thread-drag:seen-replies";
function readSeen(): Record<string, number> {
  try {
    return z
      .record(z.string(), z.number().nonnegative())
      .parse(JSON.parse(localStorage.getItem(seenKey) ?? "{}"));
  } catch {
    return {};
  }
}
const invalidParent = z.object({
  body: z.object({
    code: z.literal("parent_thread_invalid"),
    details: z.object({ reason: z.string() }),
  }),
});
const ids = z.array(z.string());
const layoutSchema = z.object({
  order: z.record(z.string(), ids),
  closed: ids,
  projects: ids,
});
const prefs = z.object({
  preferences: z.object({
    sectionOrder: ids,
    collapsedProjects: ids,
    collapsedThreads: ids,
  }),
});
const listPreferences = {
  pluginId: "thread-list",
  method: "listPreferences",
  input: null,
  outputSchema: prefs,
};
function projectIds(sections: string[]) {
  return sections.filter((s) => s.startsWith("project:")).map((s) => s.slice(8));
}
function read() {
  try {
    return layoutSchema.parse(JSON.parse(localStorage.getItem(key) ?? "null"));
  } catch {
    return null;
  }
}
function GlyphButton({
  closed,
  toggle,
}: {
  closed: boolean;
  toggle: () => void;
}) {
  return (
    <button
      className="td-fold"
      aria-label={closed ? "Развернуть" : "Свернуть"}
      aria-expanded={!closed}
      data-sidebar-rename-anchor=""
      onClick={toggle}
    >
      <Icon name={closed ? "ChevronRight" : "ChevronDown"} />
    </button>
  );
}
const badgeLabels = {
  error: "Ошибка",
  question: "Требуется ответ",
  done: "Новый ответ",
  child: "Работает дочерний тред",
};

function Line({
  t,
  hidden,
  active,
  seenThrough,
  toggle,
  start,
  open,
  drafts,
  origin,
}: {
  t: Thread;
  hidden: Thread[];
  active: boolean;
  seenThrough: number;
  toggle?: () => void;
  start: (e: ReactPointer) => void;
  open: () => void;
  drafts: ReadonlySet<string>;
  origin?: string;
}) {
  const status = resolveStatus({
    thread: t,
    hiddenThreads: hidden,
    hasUnsubmittedDraft:
      drafts.has(t.id) || hidden.some((c) => drafts.has(c.id)),
    rowStatus: useSidebarThreadRowStatus(t.id),
  });
  const { badge, running } = rowState(t, hidden, seenThrough, active);
  const badgeLabel =
    badge === "waiting"
      ? (waitLabel(t) ?? "Дочерний тред ожидает")
      : badge && badgeLabels[badge];
  const label = [badgeLabel, running && "В работе"].filter(Boolean).join(" · ");
  const indicator =
    status.indicator === "working-draft" ? "draft" : status.indicator;
  const nativeStatus =
    status.rowStatus?.tone === "running" ? null : status.rowStatus;
  const showNative =
    nativeStatus || indicator === "draft" || indicator === "plan-mode";
  const { splitProps } = useSplit(t.id);
  const requests = useRequests();
  return (
    <Context thread={t}>
      <div className="td-row" data-td-target={t.id} data-active={active}>
        {toggle ? (
          <GlyphButton closed={hidden.length > 0} toggle={toggle} />
        ) : (
          <span className="td-space" />
        )}
        <a
          href={t.href}
          aria-current={active ? "page" : undefined}
          data-sidebar-thread-id={t.id}
          data-sidebar-thread-shortcut-target=""
          title={
            t.displayTitle + (origin ? " · Рабочий проект: " + origin : "")
          }
          draggable={false}
          onPointerDown={(e) => {
            splitProps.onPointerDown?.(e);
            start(e);
          }}
          onClick={(e) => {
            if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              open();
            }
          }}
        >
          <span className="td-handle">
            <Provider
              providerKind="agent"
              provider={{ id: t.providerId }}
              className="td-provider"
            />
          </span>
          <span className="td-name">
            <ThreadTitle threadId={t.id} />
          </span>
          {origin && (
            <span className="td-origin" title={"Рабочий проект: " + origin}>
              ↗ {origin}
            </span>
          )}
          {label ? (
            <span
              className="td-status"
              role="img"
              title={label}
              aria-label={label}
              data-status={badge ?? "working"}
            >
              {running && (
                <svg
                  className="td-loader"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <circle cx="10" cy="10" r="8" opacity=".3" />
                  <path d="M10 2a8 8 0 0 1 8 8" strokeLinecap="round" />
                </svg>
              )}
              {badge === "waiting" && (
                <svg
                  className="td-clock"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="10" cy="10" r="8" />
                  <path d="M10 5.5V10l3 2" />
                </svg>
              )}
              {badge && badge !== "waiting" && (
                <span className="td-badge">
                  {badge === "error" ? "!" : badge === "question" ? "?" : null}
                </span>
              )}
            </span>
          ) : showNative ? (
            <span className="td-status" title={status.label ?? undefined}>
              <Glyph indicator={indicator} rowStatus={nativeStatus} />
            </span>
          ) : null}
        </a>
        <button
          className="td-archive"
          aria-label="В архив"
          title="В архив"
          onClick={() => void requests.requestArchive([t.id])}
        >
          <Icon name="Archive" />
        </button>
        <Menu
          thread={t}
          trigger={(props) => (
            <button
              {...props}
              className="td-more"
              aria-label="Действия с тредом"
            >
              <Icon name="MoreHorizontal" fallback="Ellipsis" />
            </button>
          )}
        />
      </div>
    </Context>
  );
}
function ProjectMenu({ project, onRename, onNavigate }: {
  project: Project;
  onRename: () => void;
  onNavigate: () => void;
}) {
  const rename = useRef(false);
  const [open, setOpen] = useState(false);
  const preview = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const previous = useRef<HTMLElement | null>(null);
  const cancelTimer = () => window.clearTimeout(timer.current);
  useEffect(() => cancelTimer, []);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // Colour and Icon are portals from other React roots. Track the DOM boundary.
  useEffect(() => {
    if (!open || !preview.current) return;
    function track(event: PointerEvent) {
      if (!preview.current) return;
      const next = event.target;
      cancelTimer();
      if (next instanceof Node &&
          (trigger.current?.contains(next) || menu.current?.contains(next))) return;
      timer.current = window.setTimeout(() => setOpen(false), 200);
    }
    function pin(event: PointerEvent) {
      if (event.target instanceof Node && menu.current?.contains(event.target)) keepOpen();
    }
    document.addEventListener("pointerover", track, true);
    document.addEventListener("pointerdown", pin, true);
    return () => {
      document.removeEventListener("pointerover", track, true);
      document.removeEventListener("pointerdown", pin, true);
    };
  }, [open]);
  function keepOpen() {
    cancelTimer();
    preview.current = false;
  }
  return (
    <Dropdown.Root modal={false} open={open} onOpenChange={(value) => {
      keepOpen();
      setOpen(value);
    }}>
      <Dropdown.Trigger
        ref={trigger}
        className="td-project-actions"
        aria-label={`Действия с проектом «${project.name}»`}
        onPointerEnter={(event) => {
          cancelTimer();
          if (open || event.pointerType !== "mouse" || event.buttons) return;
          timer.current = window.setTimeout(() => {
            if (document.querySelector('[role="menu"][data-state="open"]')) return;
            previous.current = document.activeElement as HTMLElement | null;
            preview.current = true;
            setOpen(true);
          }, 260);
        }}
        onPointerLeave={open ? undefined : cancelTimer}
        onPointerDown={(event) => {
          if (preview.current && event.button === 0) event.preventDefault();
          keepOpen();
        }}
      >
        <Icon name="MoreHorizontal" fallback="Ellipsis" />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          className="td-project-menu"
          aria-label={project.name}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          ref={menu}
          onKeyDownCapture={keepOpen}
          onCloseAutoFocus={(event) => {
            if (rename.current) {
              event.preventDefault();
              rename.current = false;
              onRename();
            } else if (preview.current) {
              event.preventDefault();
              preview.current = false;
              previous.current?.focus({ preventScroll: true });
            }
          }}
        >
          <Dropdown.Item className="td-project-action" onSelect={() => { rename.current = true; }}>
            <Icon name="Edit" fallback="Pencil" />Rename
          </Dropdown.Item>
          {/* Both BB appearance plugins insert their items before this exact menu label. */}
          <Dropdown.Item asChild>
            <a className="td-project-action" href={project.settingsHref}
              onClick={(event) => {
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
                  onNavigate();
              }}
            >
              <Icon name="Settings" />Project settings
            </a>
          </Dropdown.Item>
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

function ProjectRename({ project, close }: { project: Project; close: () => void }) {
  const sdk = useSdk();
  const finished = useRef(false);
  async function finish(value: string) {
    if (finished.current) return;
    finished.current = true;
    const name = value.trim();
    if (name && name !== project.name) {
      try {
        await sdk.projects.update({ projectId: project.id, name });
      } catch {
        toast.error("Не удалось переименовать проект");
      }
    }
    close();
  }
  return (
    <input
      className="td-rename"
      aria-label="Название проекта"
      autoFocus
      defaultValue={project.name}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => void finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          finished.current = true;
          close();
        }
        if (event.key === "Enter") void finish(event.currentTarget.value);
      }}
    />
  );
}

export function List({
  activeThreadId,
  experimental_scrollElement: scroll,
  onNavigate,
  isCompactViewport,
}: PluginThreadListProps) {
  const rpc = useRpc<typeof contract>();
  const sdk = useSdk(),
    nav = useBbNavigate();
  const { threads, projects, status } = useThreads();
  const drafts = useSidebarThreadDraftIds();
  const [layout, set] = useState<Layout | null>(read);
  const [seen, setSeen] = useState(readSeen);
  const [editing, setEditing] = useState<string | null>(null);
  const saving = useRef(false),
    cancel = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === key) set(read());
      if (e.key === seenKey) setSeen(readSeen());
    };
    window.addEventListener("storage", sync);
    return () => {
      cancel.current?.();
      window.removeEventListener("storage", sync);
    };
  }, []);
  useEffect(() => {
    let alive = true;
    sdk.plugins
      .callRpc(listPreferences)
      .then(({ preferences: p }) => {
        if (alive && !saving.current)
          set((local) => ({
            ...(local ?? empty()),
            projects: projectIds(p.sectionOrder),
            closed: local?.closed ?? [...p.collapsedProjects, ...p.collapsedThreads],
          }));
      })
      .catch(() => {
        if (alive) set((local) => local ?? empty());
      });
    return () => {
      alive = false;
    };
  }, [sdk]);
  const model = useMemo(
    () =>
      tree(
        threads.filter((t) => !t.isArchived && !t.isHidden),
        projects.map((p) => p.id),
        layout ?? empty(),
      ),
    [threads, projects, layout],
  );
  function descendants(id: string): Thread[] {
    return (model.rows.get(id) ?? []).flatMap((t) => [t, ...descendants(t.id)]);
  }
  const lastReply = activeThreadId
    ? descendants(activeThreadId).reduce(
        (latest, child) => Math.max(latest, replyTime(child)),
        0,
      )
    : 0;
  useEffect(() => {
    if (!activeThreadId || lastReply <= (seen[activeThreadId] ?? 0)) return;
    const next = { ...seen, [activeThreadId]: lastReply };
    setSeen(next);
    try {
      localStorage.setItem(seenKey, JSON.stringify(next));
    } catch {
      // Keep acknowledgement in memory if this window disallows storage.
    }
  }, [activeThreadId, lastReply, seen]);

  if (status === "error")
    return <div role="alert">Не удалось загрузить треды</div>;
  if (!layout || status === "loading")
    return <div role="status">Загрузка тредов…</div>;
  const state = layout;
  function save(next: Layout) {
    localStorage.setItem(key, JSON.stringify(next));
    set(next);
  }
  function toggle(id: string) {
    if (saving.current) return;
    try {
      save({
        ...state,
        closed: state.closed.includes(id)
          ? state.closed.filter((x) => x !== id)
          : [...state.closed, id],
      });
    } catch {
      toast.error("Не удалось сохранить состояние списка");
    }
  }
  const ordered = sorted([...projects], state.projects);
  async function dropProject(id: string, target: Target) {
    if (saving.current) return;
    const visible = ordered.map((p) => p.id);
    const next = moveProject(visible, id, target);
    if (!next) return;
    saving.current = true;
    try {
      const { preferences } = await sdk.plugins.callRpc(listPreferences);
      const sections = preferences.sectionOrder;
      const current = sorted([...projects], projectIds(sections));
      if (current.some((p, i) => p.id !== visible[i])) {
        set({ ...state, projects: projectIds(sections) });
        toast.error("Список проектов изменился. Повторите перенос.");
        return;
      }
      const result = await sdk.plugins.callRpc({
        pluginId: "thread-list",
        method: "setPreference",
        input: { key: "sectionOrder", value: projectSections(sections, next) },
        outputSchema: z.object({ key: z.literal("sectionOrder"), value: ids }),
      });
      const updated = { ...(read() ?? state), projects: projectIds(result.value) };
      set(updated);
      try {
        localStorage.setItem(key, JSON.stringify(updated));
      } catch {
        // BB has already persisted the order. The local layout is a cache.
      }
    } catch {
      toast.error("Не удалось сохранить порядок проектов в BB.");
    } finally {
      saving.current = false;
    }
  }
  async function drop(t: Thread, target: Target) {
    if (t.id === target.id || saving.current) return;
    saving.current = true;
    try {
      const { next, parentThreadId, projectId } = model.move(t.id, target);
      if (projectId !== t.projectId) {
        const { token, count } = await rpc.call("prepareMove", {
          threadId: t.id,
          from: t.projectId,
          to: projectId,
          previousParent: t.parentThreadId,
          parent: parentThreadId,
        });
        const name = projects.find((p) => p.id === projectId)?.name;
        const confirmed = await new Promise<boolean>((resolve) => {
          toast("Перенести в «" + name + "»?", {
            description:
              "Тредов в ветке: " +
              count +
              ". Рабочей станет папка проекта. Плагин изменит базу BB напрямую и сохранит исходные привязки.",
            duration: 30000,
            action: { label: "Перенести", onClick: () => resolve(true) },
            cancel: { label: "Отмена", onClick: () => resolve(false) },
            onDismiss: () => resolve(false),
            onAutoClose: () => resolve(false),
          });
        });
        if (!confirmed) return;
        const result = await rpc.call("applyMove", { token });
        toast.success(
          result.refreshed
            ? "Проект и рабочая папка изменены."
            : "Тред перенесён. Обновите окно BB.",
        );
      } else if (parentThreadId !== t.parentThreadId) {
        const updated = await sdk.threads.update({
          threadId: t.id,
          parentThreadId,
        });
        if (updated.parentThreadId !== parentThreadId)
          throw new Error("BB не подтвердил смену родителя");
      }
      save(next);
    } catch (err) {
      const reason = invalidParent.safeParse(err).data?.body.details.reason;
      if (reason === "too_deep") {
        toast.error(
          "Ветка не помещается в четыре уровня. Выберите родителя выше.",
        );
      } else if (reason === "cycle" || reason === "self") {
        toast.error("Нельзя вложить тред в себя или своего потомка.");
      } else if (reason) {
        toast.error("Родительский тред недоступен. Выберите другой.");
      } else {
        toast.error(
          err instanceof Error ? err.message : "Не удалось переместить тред",
        );
      }
    } finally {
      saving.current = false;
    }
  }
  function branch(id: string, depth: number, root: string): React.ReactNode {
    return model.rows.get(id)?.map((t) => {
      const closed = state.closed.includes(t.id);
      const origin =
        t.projectId === root || root === "pinned"
          ? undefined
          : projects.find((p) => p.id === t.projectId)?.name;
      return (
        <div
          key={t.id}
          style={{ paddingInlineStart: depth > 0 && depth <= 5 ? 12 : 0 }}
        >
          <Line
            t={t}
            drafts={drafts}
            origin={origin}
            active={activeThreadId === t.id}
            seenThrough={seen[t.id] ?? 0}
            hidden={closed ? descendants(t.id) : []}
            toggle={model.rows.has(t.id) ? () => toggle(t.id) : undefined}
            start={(e) => {
              cancel.current?.();
              cancel.current = begin(
                e.nativeEvent,
                scroll,
                (target) => void drop(t, target),
              );
            }}
            open={() => {
              nav.toThread(t.id);
              onNavigate();
            }}
          />
          {!closed && branch(t.id, depth + 1, root)}
        </div>
      );
    });
  }
  return (
    <div className="td-list" data-compact={isCompactViewport}>
      {model.rows.has("pinned") && (
        <>
          <div className="td-label">Закреплённые</div>
          {branch("pinned", 0, "pinned")}
        </>
      )}
      {ordered.map((p) => {
        const closed = state.closed.includes(p.id);
        const hidden = closed ? descendants(p.id) : [];
        const badge = resolveStatus({
          thread: null,
          hiddenThreads: hidden,
          rowStatus: null,
          hasUnsubmittedDraft: hidden.some((c) => drafts.has(c.id)),
        });
        return (
          <section key={p.id} data-sidebar-project-id={p.id}>
            <div data-sidebar-rename-row="">
              <div
                className="td-head"
                data-td-target={p.id}
                data-td-project="true"
              >
                {editing === p.id ? (
                  <ProjectRename project={p} close={() => setEditing((id) => id === p.id ? null : id)} />
                ) : (
                  <button
                    type="button"
                    title={p.name}
                    className="td-name"
                    aria-expanded={!closed}
                    onPointerDown={(e) => {
                      if (saving.current || !e.isPrimary) return;
                      cancel.current?.();
                      cancel.current = begin(
                        e.nativeEvent,
                        scroll,
                        (target) => void dropProject(p.id, target),
                        p,
                      );
                    }}
                    onClick={() => toggle(p.id)}
                  >
                    {p.name}
                  </button>
                )}
                <GlyphButton closed={closed} toggle={() => toggle(p.id)} />
                {closed && <Glyph indicator={badge.indicator} />}
                <ProjectMenu project={p} onRename={() => setEditing(p.id)} onNavigate={onNavigate} />
                <button
                  title="Новый тред"
                  aria-label="Новый тред"
                  onClick={() => {
                    nav.toCompose({ projectId: p.id, focusPrompt: true });
                    onNavigate();
                  }}
                >
                  <Icon name="Plus" />
                </button>
              </div>
            </div>
            {!closed &&
              (branch(p.id, 0, p.id) ?? (
                <div className="td-empty">Нет тредов</div>
              ))}
          </section>
        );
      })}
    </div>
  );
}
export default definePluginApp((app) =>
  app.slots.experimental_threadList({
    id: "list",
    title: "Треды по местам",
    description: "Порядок, группировка по проектам и дочерние треды",
    component: List,
  }),
);
