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
>;

// A successful child turn can advance the status timestamp without moving latestAttentionAt.
export function replyTime(t: Signal) {
  return t.isUnread && t.status === "idle"
    ? Math.max(t.latestAttentionAt, t.experimental_statusChangedAt)
    : 0;
}

const waitLabels = {
  pending: "Ожидает запуска",
  starting: "Запускается",
  provisioning: "Подготовка окружения",
  "waiting-for-host": "Ожидает подключения машины",
  stopping: "Останавливается",
};

export function waitLabel(t: Signal) {
  if (Object.hasOwn(waitLabels, t.runtimeStatus))
    return waitLabels[t.runtimeStatus as keyof typeof waitLabels];
  if (t.queuedWork === "waiting" || t.indicator === "queued-waiting")
    return "Сообщение в очереди";
  return null;
}

export function rowState(
  thread: Signal,
  folded: readonly Signal[],
  seenThrough = 0,
  active = false,
) {
  const cutoff = Math.max(thread.lastReadAt ?? 0, seenThrough);
  let failed = false,
    question = false,
    done = false;
  let running = false,
    waiting = false,
    childRunning = false;
  function collect(t: Signal, foldedChild: boolean) {
    const needsInput =
      t.hasPendingInteraction || t.indicator === "waiting-for-input";
    failed ||=
      (t.isUnread &&
        (t.status === "error" || t.indicator === "unread-error")) ||
      t.queuedWork === "failed" ||
      t.indicator === "queued-failed";
    question ||= needsInput;
    done ||=
      !active &&
      (foldedChild ? replyTime(t) > cutoff : t.isUnread && t.status === "idle");

    // A background shell can live long after its thread has finished.
    if (t.status === "active" && t.runtimeStatus === "active" && !needsInput) {
      if (foldedChild) childRunning = true;
      else running = true;
    } else {
      waiting ||= waitLabel(t) !== null;
    }
  }
  collect(thread, false);
  for (const child of folded) collect(child, true);

  if (failed) return { badge: "error", running } as const;
  if (question) return { badge: "question", running } as const;
  if (done) return { badge: "done", running } as const;
  if (!running && waiting) return { badge: "waiting", running } as const;
  if (!running && childRunning) return { badge: "child", running } as const;
  return { badge: null, running } as const;
}
