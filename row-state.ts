import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";

type Signal = Pick<
  PluginSidebarThread,
  | "status"
  | "runtimeStatus"
  | "indicator"
  | "hasPendingInteraction"
  | "isUnread"
  | "queuedWork"
  | "activity"
>;

// BB 0.52's status resolver deliberately ignores unread results on child threads.
export function rowState(thread: Signal, folded: readonly Signal[]) {
  let failed = false,
    waiting = false,
    done = false,
    running = false;
  function collect(t: Signal) {
    const question =
      t.hasPendingInteraction || t.indicator === "waiting-for-input";
    failed ||=
      t.indicator === "unread-error" ||
      (t.status === "error" && t.isUnread) ||
      t.queuedWork === "failed" ||
      t.indicator === "queued-failed";
    waiting ||= question;
    done ||=
      t.indicator === "unread-success" || (t.status === "idle" && t.isUnread);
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
  collect(thread);
  folded.forEach(collect);
  return {
    badge: failed ? "error" : waiting ? "question" : done ? "done" : null,
    running,
  } as const;
}
