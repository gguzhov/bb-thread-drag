import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";

type Signal = Pick<
  PluginSidebarThread,
  | "status"
  | "runtimeStatus"
  | "indicator"
  | "hasPendingInteraction"
  | "isUnread"
  | "lastReadAt"
  | "latestAttentionAt"
  | "experimental_statusChangedAt"
  | "queuedWork"
  | "activity"
>;

// A successful child turn can advance the status timestamp without moving latestAttentionAt.
export function replyTime(t: Signal) {
  return t.isUnread && t.status === "idle"
    ? Math.max(t.latestAttentionAt, t.experimental_statusChangedAt)
    : 0;
}

export function rowState(
  thread: Signal,
  folded: readonly Signal[],
  seenThrough = 0,
  active = false,
) {
  const cutoff = Math.max(thread.lastReadAt ?? 0, seenThrough);
  let failed = false,
    waiting = false,
    done = false,
    running = false;
  function collect(t: Signal, foldedChild: boolean) {
    const question =
      t.hasPendingInteraction || t.indicator === "waiting-for-input";
    const error =
      (t.isUnread &&
        (t.status === "error" || t.indicator === "unread-error")) ||
      t.queuedWork === "failed" ||
      t.indicator === "queued-failed";
    failed ||= error;
    waiting ||= question;
    done ||=
      !active &&
      (foldedChild ? replyTime(t) > cutoff : t.isUnread && t.status === "idle");
    running ||=
      (!question &&
        (t.runtimeStatus === "starting" ||
          t.runtimeStatus === "active" ||
          t.runtimeStatus === "provisioning" ||
          t.runtimeStatus === "stopping" ||
          t.indicator === "runtime")) ||
      t.activity.backgroundAgents > 0 ||
      t.activity.backgroundCommands > 0 ||
      t.activity.workflows > 0;
  }
  collect(thread, false);
  for (const child of folded) collect(child, true);
  return {
    badge: failed ? "error" : waiting ? "question" : done ? "done" : null,
    running,
  } as const;
}
