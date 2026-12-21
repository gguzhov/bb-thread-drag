import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { existsSync, lstatSync } from "node:fs";
import { inspect, commitMove, Refusal, type Request } from "./transfer.ts";

const thread = z
  .string()
  .regex(/^thr_[a-z0-9_-]+$/i)
  .max(100);
const project = z
  .string()
  .regex(/^proj_[a-z0-9_-]+$/i)
  .max(100);
const request = z.strictObject({
  threadId: thread,
  from: project,
  to: project,
  parent: thread.nullable(),
  previousParent: thread.nullable(),
});
export const contract = defineRpcContract({
  prepareMove: {
    input: request,
    output: z.object({ token: z.string(), count: z.number() }),
  },
  applyMove: {
    input: z.object({ token: z.uuid() }),
    output: z.object({ refreshed: z.boolean() }),
  },
});

export default function plugin(bb: BbPluginApi) {
  type Plan = ReturnType<typeof inspect>;
  const pending = new Map<
    string,
    { input: Request; plan: Plan; user: string; expires: number }
  >();
  const dir = bb.server.experimental_dataDir;
  function database<T>(
    action: (db: ReturnType<typeof bb.storage.database>) => T,
  ) {
    const db = bb.storage.database();
    const path = join(dir, "bb.db");
    const auto = join(dir, "plugins", "automations", "data.db");
    if (!lstatSync(path).isFile()) throw new Refusal("Нет локальной базы BB.");
    db.prepare("ATTACH DATABASE ? AS core").run(path);
    try {
      const hasAuto = existsSync(auto);
      if (hasAuto) db.prepare("ATTACH DATABASE ? AS jobs").run(auto);
      try {
        return action(db);
      } finally {
        if (hasAuto) db.exec("DETACH DATABASE jobs");
      }
    } finally {
      db.exec("DETACH DATABASE core");
    }
  }
  async function checkVersion() {
    if ((await bb.sdk.system.version()).currentVersion !== "0.52.0")
      throw new Refusal("Смена проекта проверена только на BB 0.52.0.");
  }
  function guard<T>(fn: () => Promise<T>) {
    return fn().catch((err) => {
      if (err instanceof Refusal) throw err;
      throw new Error(
        "Не удалось проверить окружение или сохранить перенос. Проверьте проект и состояние треда.",
      );
    });
  }
  bb.rpc.register(contract, {
    prepareMove: (input, ctx) =>
      guard(async () => {
        if (ctx.experimental_caller.kind !== "client")
          throw new Refusal("Откройте список тредов в BB.");
        await checkVersion();
        const user = ctx.experimental_user.id;
        const plan = database((db) => inspect(db, dir, user, input));
        const token = randomUUID();
        for (const [id, p] of pending)
          if (p.expires < Date.now() || p.user === user) pending.delete(id);
        pending.set(token, { input, plan, user, expires: Date.now() + 60000 });
        return { token, count: plan.branch.length };
      }),
    applyMove: ({ token }, ctx) =>
      guard(async () => {
        const job = pending.get(token);
        if (
          !job ||
          ctx.experimental_caller.kind !== "client" ||
          job.user !== ctx.experimental_user.id ||
          job.expires < Date.now()
        )
          throw new Refusal("Повторите перенос для подтверждения.");
        pending.delete(token);
        const { plan, user, input } = job;
        for (const row of plan.branch) {
          const t = await bb.sdk.threads.get({ threadId: row.id });
          if (
            !["idle", "error"].includes(t.status) ||
            t.activeBackgroundAgentCount !== 0 ||
            t.queuedMessageCount !== 0
          )
            throw new Refusal(
              "В ветке ещё есть работа. Дождитесь её завершения.",
            );
        }
        ctx.experimental_signal.throwIfAborted();
        database((db) =>
          commitMove(
            db,
            dir,
            bb.storage.experimental_directory(),
            user,
            input,
            plan,
          ),
        );
        let refreshed = true;
        for (const row of plan.branch) {
          try {
            // BB broadcasts an updated sidebar row for a section update.
            const current = await bb.sdk.threads.get({ threadId: row.id });
            if (
              current.projectId !== input.to ||
              current.environmentId !== plan.destination.id
            ) {
              refreshed = false;
              continue;
            }
            await bb.sdk.threads.update({
              threadId: row.id,
              sectionId: current.sectionId,
            });
          } catch {
            refreshed = false;
          }
        }
        return { refreshed };
      }),
  });
}
