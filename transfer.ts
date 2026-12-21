import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { basename, join } from "node:path";
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";

export type Request = {
  threadId: string;
  from: string;
  to: string;
  previousParent: string | null;
  parent: string | null;
};
type Row = {
  id: string;
  project_id: string;
  environment_id: string;
  held_by: string | null;
  provider_owns_path: number;
  parent_thread_id: string | null;
  section_id: string | null;
  depth: number;
  lastEvent: number;
};
type FileRef = {
  id: string;
  thread_id: string;
  stored_path: string;
  size_bytes: number;
  project_id: string;
  ready_at: number | null;
  deletion_claimed_at: number | null;
};
export class Refusal extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Refusal(message);
}
const unavailable =
  "Перенос доступен только в личной установке BB 0.52.0 на одной машине.";
const stale = "Состав ветки или папка изменились. Повторите перенос.";
const busy =
  "Дождитесь завершения всех тредов в ветке и закройте её терминалы.";
const broken =
  "Не удалось безопасно перенести вложения. Ветка осталась на месте.";

// BB 0.52.0 only. Refuse an unknown migration even when the version label matches.
export function inspect(
  db: Database,
  dir: string,
  user: string,
  input: Request,
) {
  check(
    input.from !== input.to &&
      [input.from, input.to].every((id) => /^proj_[a-zA-Z0-9_-]+$/.test(id)),
    stale,
  );
  const migration = db
    .prepare(
      "SELECT hash FROM core.__drizzle_migrations ORDER BY created_at DESC LIMIT 1",
    )
    .pluck()
    .get();
  check(
    migration ===
      "40d597598630fc080b17affad185090c53b1e8b99f31a710aac3f229617b11ed",
    unavailable,
  );
  check(
    db
      .prepare(
        "SELECT id FROM core.users WHERE (SELECT count(*) FROM core.users)=1",
      )
      .pluck()
      .get() === user,
    unavailable,
  );
  const host = readFileSync(join(dir, "host-id"), "utf8").trim();
  const destination = db
    .prepare(
      `SELECT e.id,e.path FROM core.environments e
    JOIN core.project_sources s ON s.project_id=e.project_id AND s.host_id=e.host_id AND s.path=e.path
    JOIN core.projects p ON p.id=s.project_id
    WHERE p.id=? AND p.deleted_at IS NULL AND s.type='local_path' AND s.is_default=1 AND e.host_id=?
    AND e.environment_provider_id='project-checkout' AND e.status='ready' AND e.is_worktree=0
    AND e.teardown_status IS NULL AND e.retire_at IS NULL AND e.owner_thread_id IS NULL AND e.provider_owns_path=0
    AND (e.held_by IS NULL OR e.held_by='user') AND e.create_pending=0
    ORDER BY e.updated_at DESC LIMIT 1`,
    )
    .get(input.to, host) as { id: string; path: string } | undefined;
  check(
    destination &&
      existsSync(destination.path) &&
      lstatSync(destination.path).isDirectory(),
    "Откройте в целевом проекте тред в основной папке проекта. Нужна готовая локальная папка.",
  );
  const branch = db
    .prepare(
      `WITH RECURSIVE tree(id,depth) AS (
    SELECT id,1 FROM core.threads WHERE id=? AND deleted_at IS NULL
    UNION ALL SELECT t.id,tree.depth+1 FROM core.threads t JOIN tree ON t.parent_thread_id=tree.id
      WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND tree.depth<=4)
    SELECT t.id,t.project_id,t.environment_id,t.parent_thread_id,t.section_id,tree.depth,e.held_by,e.provider_owns_path,
      (SELECT max(sequence) FROM core.events WHERE thread_id=t.id) lastEvent,
      (t.created_by_user_id=? AND t.project_id=? AND t.archived_at IS NULL AND t.visibility='visible'
        AND t.lifecycle_owner_thread_id IS NULL AND t.pinned_at IS NULL AND t.startup_context IS NULL
        AND e.project_id=t.project_id AND e.host_id=? AND e.status='ready'
        AND e.owner_thread_id IS NULL AND p.deleted_at IS NULL
        AND e.teardown_status IS NULL AND e.retire_at IS NULL AND e.create_pending=0
        AND (e.held_by IS NULL OR e.held_by='user')
        AND (e.provider_owns_path=0 OR (e.is_worktree=1 AND e.environment_provider_id='git-worktree'))) valid,
      (t.status IN ('idle','error')
        AND NOT EXISTS(SELECT 1 FROM core.pending_interactions WHERE thread_id=t.id AND status='pending')
        AND NOT EXISTS(SELECT 1 FROM core.thread_run_states WHERE thread_id=t.id AND (held_turn_id IS NOT NULL OR stop_requested_at IS NOT NULL))
        AND NOT EXISTS(SELECT 1 FROM core.thread_turn_requests WHERE thread_id=t.id)
        AND NOT EXISTS(SELECT 1 FROM core.queued_thread_messages WHERE thread_id=t.id)
        AND NOT EXISTS(SELECT 1 FROM core.terminal_sessions WHERE thread_id=t.id AND exit_code IS NULL AND status NOT IN ('closed','exited'))
        AND NOT EXISTS(SELECT 1 FROM core.thread_environment_links WHERE thread_id=t.id)) available
    FROM tree JOIN core.threads t ON t.id=tree.id LEFT JOIN core.environments e ON e.id=t.environment_id
    LEFT JOIN core.projects p ON p.id=t.project_id ORDER BY tree.depth,t.id`,
    )
    .all(input.threadId, user, input.from, host) as (Row & {
    valid: number;
    available: number;
  })[];
  check(
    branch.length && branch[0].parent_thread_id === input.previousParent,
    stale,
  );
  check(
    branch.every((t) => t.valid),
    "Перенос требует видимой незакреплённой ветки одного локального проекта.",
  );
  check(
    branch.every((t) => t.available),
    busy,
  );
  if (
    db.prepare("SELECT 1 FROM pragma_database_list WHERE name='jobs'").get() &&
    db
      .prepare(
        "SELECT 1 FROM jobs.sqlite_master WHERE type='table' AND name='automations'",
      )
      .get()
  ) {
    const targeted = db.prepare(
      "SELECT 1 FROM jobs.automations WHERE target_thread_id=?",
    );
    check(
      !branch.some((t) => targeted.get(t.id)),
      "К треду привязано задание Automations. Сначала смените его цель.",
    );
  }
  const parent = db.prepare(
    "SELECT parent_thread_id FROM core.threads WHERE id=? AND project_id=? AND created_by_user_id=? AND deleted_at IS NULL AND archived_at IS NULL AND visibility='visible'",
  );
  let depth = branch[branch.length - 1].depth;
  for (let id = input.parent; id !== null;) {
    const row = parent.get(id, input.to, user) as
      { parent_thread_id: string | null } | undefined;
    check(row, stale);
    check(++depth <= 4, "Ветка не помещается в четыре уровня.");
    id = row.parent_thread_id;
  }
  const query =
    db.prepare(`SELECT a.id,l.thread_id,a.project_id,a.stored_path,a.size_bytes,a.ready_at,a.deletion_claimed_at
    FROM core.project_attachment_threads l JOIN core.project_attachments a ON a.id=l.attachment_id
    WHERE l.thread_id=? ORDER BY a.id`);
  const files = branch.flatMap((t) => query.all(t.id) as FileRef[]);
  check(
    files.every(
      (f) =>
        f.project_id === input.from &&
        f.ready_at !== null &&
        f.deletion_claimed_at === null,
    ),
    broken,
  );
  return { branch, destination, files };
}

type Plan = ReturnType<typeof inspect>;
function moveAttachments(
  db: Database,
  dir: string,
  plan: Plan,
  input: Request,
  created: string[],
) {
  if (!plan.files.length) return;
  const root = join(dir, "attachments"),
    from = join(root, input.from),
    to = join(root, input.to);
  check(lstatSync(root).isDirectory() && lstatSync(from).isDirectory(), broken);
  if (!existsSync(to)) mkdirSync(to, { mode: 0o700 });
  check(lstatSync(to).isDirectory(), broken);
  for (const file of plan.files) {
    const name = file.stored_path;
    check(
      name === basename(name) &&
        !/[\\/]/.test(name) &&
        name !== "." &&
        name !== "..",
      broken,
    );
    const src = join(from, name),
      dst = join(to, name);
    const stat = lstatSync(src);
    check(stat.isFile() && stat.size === file.size_bytes, broken);
    let id = db
      .prepare(
        "SELECT id FROM core.project_attachments WHERE project_id=? AND stored_path=? AND ready_at IS NOT NULL AND deletion_claimed_at IS NULL",
      )
      .pluck()
      .get(input.to, name);
    if (id) {
      const other = lstatSync(dst);
      check(
        other.isFile() &&
          other.size === stat.size &&
          readFileSync(src).equals(readFileSync(dst)),
        broken,
      );
    } else {
      check(!existsSync(dst), broken);
      copyFileSync(src, dst, constants.COPYFILE_EXCL);
      created.push(dst);
      id = randomUUID();
      db.prepare(
        `INSERT INTO core.project_attachments(id,project_id,stored_path,original_name,mime_type,size_bytes,created_at,ready_at)
        SELECT ?,?,stored_path,original_name,mime_type,size_bytes,created_at,ready_at FROM core.project_attachments WHERE id=?`,
      ).run(id, input.to, file.id);
    }
    check(
      db
        .prepare(
          "UPDATE core.project_attachment_threads SET attachment_id=? WHERE attachment_id=? AND thread_id=?",
        )
        .run(id, file.id, file.thread_id).changes === 1,
      broken,
    );
  }
}

export function commitMove(
  db: Database,
  dir: string,
  backupDir: string,
  user: string,
  input: Request,
  expected: Plan,
) {
  const created: string[] = [];
  try {
    return db
      .transaction(() => {
        const plan = inspect(db, dir, user, input);
        check(JSON.stringify(plan) === JSON.stringify(expected), stale);
        const backup = randomUUID();
        writeFileSync(
          join(backupDir, backup + ".json"),
          JSON.stringify({ input, plan }),
          { flag: "wx", mode: 0o600, flush: true },
        );
        moveAttachments(db, dir, plan, input, created);
        const change = db.prepare(
          "UPDATE core.threads SET project_id=?,environment_id=?,parent_thread_id=?,updated_at=? WHERE id=? AND project_id=? AND environment_id=?",
        );
        const history = db.prepare(
          "UPDATE core.prompt_history_entries SET project_id=? WHERE thread_id=? AND project_id=?",
        );
        for (const row of plan.branch) {
          const parent =
            row.id === input.threadId ? input.parent : row.parent_thread_id;
          check(
            change.run(
              input.to,
              plan.destination.id,
              parent,
              Date.now(),
              row.id,
              input.from,
              row.environment_id,
            ).changes === 1,
            stale,
          );
          history.run(input.to, row.id, input.from);
          // BB otherwise retires and force-removes the last thread's managed worktree.
          if (row.provider_owns_path && !row.held_by) {
            db.prepare(
              `UPDATE core.environments SET held_by='user'
              WHERE id=? AND held_by IS NULL AND NOT EXISTS (
                SELECT 1 FROM core.threads WHERE environment_id=? AND archived_at IS NULL AND deleted_at IS NULL
              )`,
            ).run(row.environment_id, row.environment_id);
          }
          check(
            db
              .prepare(
                "SELECT 1 FROM core.threads WHERE id=? AND project_id=? AND environment_id=? AND parent_thread_id IS ?",
              )
              .get(row.id, input.to, plan.destination.id, parent),
            stale,
          );
        }
        return backup;
      })
      .immediate();
  } catch (error) {
    for (const file of created) unlinkSync(file);
    throw error;
  }
}
