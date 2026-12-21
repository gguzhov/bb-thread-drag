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
    branch = false,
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
    if (t.isUnread && t.status === "idle" && !question && !error) {
      if (foldedChild) branch = true;
      else done = true;
    }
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
    badge: failed
      ? "error"
      : waiting
        ? "question"
        : done
          ? "done"
          : branch
            ? "branch"
            : null,
    running,
  } as const;
}
