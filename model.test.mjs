import { test } from "node:test";
import assert from "node:assert/strict";
import { tree, empty, zoneAt, moveProject, projectSections } from "./model.ts";
import { rowState } from "./row-state.ts";

const items = ["a", "b", "c", "d", "e"].map((id, i) => ({
  id,
  projectId: i === 4 ? "q" : "p",
  parentThreadId: i === 3 ? "c" : null,
  isPinned: false,
  createdAt: 5 - i,
}));
const make = (state = empty(), data = items) =>
  tree(data, ["p", "q"], JSON.parse(JSON.stringify(state)));
const ids = (m, k) => m.rows.get(k)?.map((t) => t.id);
test("края и центр", () =>
  assert.deepEqual([0, 0.25, 0.45, 0.8, 1].map(zoneAt), [
    "before",
    "before",
    "child",
    "after",
    "after",
  ]));
test("вверх, вниз, повторное чтение", () => {
  const up = make().move("c", { id: "a", zone: "before" });
  assert.deepEqual(ids(make(up.next), "p"), ["c", "a", "b"]);
  assert.deepEqual(
    ids(make(make(up.next).move("c", { id: "b", zone: "after" }).next), "p"),
    ["a", "b", "c"],
  );
});
test("проект переносится в начало, конец и между соседями", () => {
  const visible = Object.freeze(["a", "b", "c"]);
  const up = moveProject(visible, "c", { id: "a", zone: "before" });
  assert.deepEqual(up, ["c", "a", "b"]);
  assert.deepEqual(moveProject(up, "c", { id: "b", zone: "after" }), visible);
  assert.deepEqual(moveProject(visible, "a", { id: "c", zone: "before" }), [
    "b",
    "a",
    "c",
  ]);
  assert.deepEqual(moveProject(visible, "c", { id: "a", zone: "after" }), [
    "a",
    "c",
    "b",
  ]);
});
test("недопустимый и повторный перенос не требуют сохранения", () => {
  for (const [source, id, zone] of [
    ["a", "a", "after"],
    ["a", "b", "before"],
    ["b", "a", "after"],
    ["a", "b", "child"],
    ["a", "b", "project"],
    ["a", "missing", "before"],
    ["missing", "b", "after"],
  ])
    assert.equal(moveProject(["a", "b"], source, { id, zone }), null);
  assert.equal(
    moveProject(["a", "b", "a"], "a", { id: "b", zone: "after" }),
    null,
  );
});
test("скрытые проекты и чужие секции сохраняют места при перестановке", () => {
  const previous = Object.freeze([
    "pinned",
    "project:proj_a",
    "project:missing",
    "other",
    "project:proj_b",
    "threads",
  ]);
  const ordered = Object.freeze(["proj_b", "proj_a", "proj_personal"]);
  const next = projectSections(previous, ordered);
  assert.deepEqual(next, [
    "pinned",
    "project:proj_b",
    "project:missing",
    "other",
    "project:proj_a",
    "project:proj_personal",
    "threads",
  ]);
  assert.deepEqual(projectSections(next, ordered), next);
});
test("группа проектов раскрывается один раз, повторы исчезают", () => {
  for (const previous of [
    ["pinned", "projects", "threads"],
    ["pinned", "project:a", "projects", "projects", "threads"],
    ["pinned", "project:a", "project:a", "project:b", "threads"],
    ["pinned", "threads"],
  ])
    assert.deepEqual(projectSections(previous, ["b", "b", "a"]), [
      "pinned",
      "project:b",
      "project:a",
      "threads",
    ]);
});
test("перенос проекта сохраняет дерево, порядок тредов и свёрнутые ветки", () => {
  const layout = {
    order: { p: ["b", "a", "c"] },
    closed: ["c"],
    projects: ["p", "q"],
  };
  const before = make(layout);
  const projects = moveProject(layout.projects, "q", {
    id: "p",
    zone: "before",
  });
  const after = tree(items, projects, { ...layout, projects });
  assert.deepEqual(after.rows, before.rows);
  assert.deepEqual(after.bucket, before.bucket);
  assert.equal(after.path("d").root, "p");
  assert.deepEqual(layout.closed, ["c"]);
});
test("проект берётся из BB, локальное перемещение не подменяет папку", () => {
  const state = { ...empty(), groups: { c: "q" }, closed: ["q"] };
  const m = make(state);
  assert.deepEqual(ids(m, "q"), ["e"]);
  assert.equal(m.path("d").root, "p");
  for (const zone of ["before", "after", "child", "project"]) {
    const move = m.move("c", { id: zone === "project" ? "q" : "e", zone });
    assert.equal(move.projectId, "q");
    assert.equal(move.parentThreadId, zone === "child" ? "e" : null);
    assert.deepEqual(ids(make(move.next), "q"), ["e"]);
  }
  assert.deepEqual(ids(m, "p"), ["a", "b", "c"]);
  assert.equal(m.byId.get("d").parentThreadId, "c");
});
test("смена родителя, снятие вложенности, запрет циклов", () => {
  assert.equal(
    make().move("a", { id: "d", zone: "child" }).parentThreadId,
    "d",
  );
  assert.equal(
    make().move("b", { id: "d", zone: "after" }).parentThreadId,
    "c",
  );
  assert.equal(
    make().move("d", { id: "p", zone: "project" }).parentThreadId,
    null,
  );
  for (const id of ["c", "d"])
    assert.throws(() => make().move("c", { id, zone: "child" }));
  assert.throws(() => make().move("c", { id: "d", zone: "after" }));
  assert.throws(() => make().move("a", { id: "unknown", zone: "project" }));
});

const idle = {
  lastReadAt: 10,
  latestAttentionAt: 10,
  experimental_statusChangedAt: 10,
  status: "idle",
  runtimeStatus: "idle",
  indicator: "none",
  queuedWork: "none",
  isUnread: false,
  activity: {
    workflows: 0,
    backgroundAgents: 0,
    backgroundCommands: 0,
    planMode: 0,
  },
  parentThreadId: null,
};
const child = {
  ...idle,
  parentThreadId: "a",
  isUnread: true,
  latestAttentionAt: 20,
};
const running = { ...idle, status: "active", runtimeStatus: "active" };
const question = { ...running, hasPendingInteraction: true };
const failed = { ...child, status: "error", runtimeStatus: "error" };
test("новый ответ и ошибка дочернего треда видны даже при пустом индикаторе BB", () => {
  assert.equal(rowState(child, []).badge, "done");
  assert.equal(rowState(failed, []).badge, "error");
  for (const t of [child, failed])
    assert.equal(rowState({ ...t, isUnread: false }, []).badge, null);
  assert.equal(rowState({ ...idle, queuedWork: "failed" }, []).badge, "error");
});
test("вопрос приостанавливает индикатор работы до ответа", () => {
  assert.deepEqual(rowState(question, []), {
    badge: "question",
    running: false,
  });
  assert.deepEqual(rowState(running, []), {
    badge: null,
    running: true,
  });
  assert.deepEqual(rowState(idle, []), {
    badge: null,
    running: false,
  });
});
test("свёрнутая ветка передаёт уведомления без ложного вращения у родителя", () => {
  assert.deepEqual(rowState(idle, [child, question, running, failed]), {
    badge: "error",
    running: false,
  });
  assert.deepEqual(rowState(running, [child, question]), {
    badge: "question",
    running: true,
  });
  assert.equal(rowState(idle, [child]).badge, "done");
  assert.deepEqual(rowState(idle, [running]), {
    badge: "child",
    running: false,
  });
  assert.deepEqual(rowState(idle, [question]), {
    badge: "question",
    running: false,
  });
});

test("простаивающий тред с фоновой командой не крутится", () => {
  for (const field of ["backgroundCommands", "backgroundAgents", "workflows"]) {
    const background = {
      ...idle,
      activity: { ...idle.activity, [field]: 1 },
      indicator: "background-command",
    };
    assert.deepEqual(rowState(background, []), { badge: null, running: false });
    assert.deepEqual(rowState(idle, [background]), {
      badge: null,
      running: false,
    });
    assert.deepEqual(
      rowState({ ...question, activity: background.activity }, []),
      { badge: "question", running: false },
    );
  }
  assert.equal(rowState({ ...idle, indicator: "runtime" }, []).running, false);
});

test("часы для очереди, подготовки и ожидания машины, вращение только при выполнении", () => {
  for (const runtimeStatus of [
    "pending",
    "starting",
    "provisioning",
    "waiting-for-host",
    "stopping",
  ]) {
    const paused = { ...running, runtimeStatus };
    assert.deepEqual(rowState(paused, []), {
      badge: "waiting",
      running: false,
    });
    assert.deepEqual(rowState(idle, [paused]), {
      badge: "waiting",
      running: false,
    });
  }
  assert.deepEqual(rowState({ ...idle, queuedWork: "waiting" }, []), {
    badge: "waiting",
    running: false,
  });
  assert.deepEqual(rowState({ ...running, queuedWork: "waiting" }, []), {
    badge: null,
    running: true,
  });
  assert.deepEqual(
    rowState({ ...question, runtimeStatus: "waiting-for-host" }, []),
    { badge: "question", running: false },
  );
  assert.equal(
    rowState({ ...idle, runtimeStatus: "active" }, []).running,
    false,
  );
});

test("вход в родительский тред гасит зелёный статус, не читая дочерние ответы", () => {
  const parent = { ...idle, isUnread: true, indicator: "unread-success" };
  assert.equal(rowState(parent, [child], 0, true).badge, null);
  const read = { ...parent, isUnread: false, lastReadAt: 21 };
  assert.equal(rowState(read, [child]).badge, null);
  assert.equal(rowState(child, []).badge, "done");
  assert.equal(rowState(idle, [child], 20).badge, null);
  assert.equal(
    rowState(idle, [{ ...child, latestAttentionAt: 21 }], 20).badge,
    "done",
  );
  assert.equal(
    rowState(idle, [{ ...child, experimental_statusChangedAt: 22 }], 20).badge,
    "done",
  );
  assert.equal(rowState(parent, [], 20).badge, "done");
});
test("при входе сохраняются запросы, ошибки и текущая работа", () => {
  assert.deepEqual(rowState(idle, [child, question, running], 20, true), {
    badge: "question",
    running: false,
  });
  assert.equal(rowState(idle, [failed], 20, true).badge, "error");
});
test("прочтение не сбрасывает вопросы и ошибки отправки", () => {
  assert.equal(
    rowState({ ...failed, isUnread: false, indicator: "unread-error" }, [])
      .badge,
    null,
  );
  assert.equal(rowState({ ...idle, queuedWork: "failed" }, []).badge, "error");
  assert.equal(rowState(idle, [question]).badge, "question");
  assert.equal(
    rowState(idle, [{ ...child, hasPendingInteraction: true }]).badge,
    "question",
  );
});

test("один индикатор для любого числа дочерних ответов, включая работающую ветку", () => {
  for (const size of [1, 3, 25]) {
    const children = Array(size).fill(child);
    assert.deepEqual(rowState(idle, children), {
      badge: "done",
      running: false,
    });
    assert.deepEqual(rowState(running, children), {
      badge: "done",
      running: true,
    });
    assert.deepEqual(rowState(child, children), {
      badge: "done",
      running: false,
    });
  }
});
