import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inspect, commitMove } from "./transfer.ts";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "thread-drag-test-"));
  const db = new Database(":memory:");
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(join(dir, "host-id"), "h");
  mkdirSync(join(dir, "attachments", "proj_a"), { recursive: true });
  writeFileSync(join(dir, "attachments", "proj_a", "test.txt"), "abc");
  db.exec(`ATTACH DATABASE ':memory:' AS core;
 CREATE TABLE core.__drizzle_migrations(hash,created_at);
 INSERT INTO core.__drizzle_migrations VALUES('40d597598630fc080b17affad185090c53b1e8b99f31a710aac3f229617b11ed',1);
 CREATE TABLE core.users(id); INSERT INTO core.users VALUES('owner');
 CREATE TABLE core.projects(id,deleted_at); INSERT INTO core.projects VALUES('proj_a',null),('proj_b',null);
 CREATE TABLE core.project_sources(project_id,host_id,path,type,is_default);
 CREATE TABLE core.environments(id,project_id,host_id,path,status,environment_provider_id,is_worktree,teardown_status,retire_at,owner_thread_id,provider_owns_path,held_by,create_pending,updated_at);
 INSERT INTO core.environments VALUES('src','proj_a','h',null,'ready','git-worktree',1,null,null,null,1,null,0,1);
 CREATE TABLE core.threads(id,project_id,environment_id,parent_thread_id,section_id,created_by_user_id,archived_at,visibility,lifecycle_owner_thread_id,pinned_at,startup_context,status,deleted_at,updated_at);
 INSERT INTO core.threads VALUES('t','proj_a','src',null,null,'owner',null,'visible',null,null,null,'idle',null,1),
 ('child','proj_a','src','t',null,'owner',null,'visible',null,null,null,'idle',null,1);
 CREATE TABLE core.events(thread_id,sequence); INSERT INTO core.events VALUES('t',1);
 CREATE TABLE core.pending_interactions(thread_id,status);
 CREATE TABLE core.thread_run_states(thread_id,held_turn_id,stop_requested_at);
 CREATE TABLE core.thread_turn_requests(thread_id);
 CREATE TABLE core.queued_thread_messages(thread_id);
 CREATE TABLE core.terminal_sessions(thread_id,exit_code,status);
 CREATE TABLE core.thread_environment_links(thread_id);
 CREATE TABLE core.prompt_history_entries(thread_id,project_id); INSERT INTO core.prompt_history_entries VALUES('child','proj_a');
 CREATE TABLE core.project_attachments(id,project_id,stored_path,original_name,mime_type,size_bytes,created_at,ready_at,deletion_claimed_at);
 INSERT INTO core.project_attachments VALUES('f','proj_a','test.txt','test.txt','text/plain',3,1,1,null);
 CREATE TABLE core.project_attachment_threads(thread_id,attachment_id); INSERT INTO core.project_attachment_threads VALUES('child','f');`);
  db.prepare(
    "INSERT INTO core.project_sources VALUES('proj_b','h',?,'local_path',1)",
  ).run(dir);
  db.prepare(
    "INSERT INTO core.environments VALUES('dest','proj_b','h',?,'ready','project-checkout',0,null,null,null,0,null,0,1)",
  ).run(dir);
  const input = {
    threadId: "t",
    from: "proj_a",
    to: "proj_b",
    parent: null,
    previousParent: null,
  };
  return {
    dir,
    db,
    plan: () => inspect(db, dir, "owner", input),
    commit: (plan) => commitMove(db, dir, dir, "owner", input, plan),
  };
}

test("переносит ветку, историю и вложение, сохраняет рабочую копию без ссылки", (t) => {
  const { db, dir, plan, commit } = fixture(t);
  const key = commit(plan());
  assert.equal(
    JSON.parse(readFileSync(join(dir, key + ".json"))).plan.branch.length,
    2,
  );
  assert.equal(
    db
      .prepare(
        "SELECT count(*) FROM core.threads WHERE project_id='proj_b' AND environment_id='dest'",
      )
      .pluck()
      .get(),
    2,
  );
  assert.equal(
    db
      .prepare("SELECT held_by FROM core.environments WHERE id='src'")
      .pluck()
      .get(),
    "user",
  );
  assert.equal(
    db
      .prepare("SELECT count(*) FROM core.thread_environment_links")
      .pluck()
      .get(),
    0,
  );
  assert.equal(
    db
      .prepare("SELECT project_id FROM core.prompt_history_entries")
      .pluck()
      .get(),
    "proj_b",
  );
  assert.equal(
    readFileSync(join(dir, "attachments", "proj_b", "test.txt"), "utf8"),
    "abc",
  );
});
test("при сбое второго обновления откатывает всю ветку и копию файла", (t) => {
  const { db, dir, plan, commit } = fixture(t);
  db.exec(
    "CREATE TRIGGER core.fail BEFORE UPDATE ON threads WHEN old.id='child' BEGIN SELECT RAISE(ABORT,'fail'); END",
  );
  assert.throws(() => commit(plan()), /fail/);
  assert.equal(
    db
      .prepare("SELECT count(*) FROM core.threads WHERE project_id='proj_a'")
      .pluck()
      .get(),
    2,
  );
  assert.equal(
    existsSync(join(dir, "attachments", "proj_b", "test.txt")),
    false,
  );
  assert.equal(
    db.prepare("SELECT count(*) FROM core.project_attachments").pluck().get(),
    1,
  );
});
test("проверяет изменения после подтверждения, статус, схему и владельца", (t) => {
  const { db, plan, commit } = fixture(t);
  const old = plan();
  db.exec("INSERT INTO core.events VALUES('t',2)");
  assert.throws(() => commit(old), /изменил/);
  db.exec("UPDATE core.threads SET status='active' WHERE id='child'");
  assert.throws(plan, /Дождитесь/);
  db.exec("UPDATE core.threads SET status='idle',created_by_user_id='other'");
  assert.throws(plan, /видимой/);
  db.exec("UPDATE core.__drizzle_migrations SET hash='newer'");
  assert.throws(plan, /0.52/);
});
