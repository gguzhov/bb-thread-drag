import { test } from "node:test";
import assert from "node:assert/strict";
import { projectFolder, openFolder } from "./project-folder.ts";

const source = { projectId: "proj_a", hostId: "mac", path: "/Projects/Example app", isDefault: true };
const environment = { ...source, status: "ready", id: "env_root" };

function fixture({ sources = [source], env = environment, info = { supported: true, path: source.path } } = {}) {
  const calls = [];
  const sdk = {
    projects: { get: async () => ({ sources }) },
    environments: { list: async (query) => {
      calls.push(query);
      return env ? [env] : [];
    } },
    plugins: { callRpc: async ({pluginId, method, input}) => {
      calls.push({pluginId, method, input});
      return method === "info" ? info : {ok: true};
    } },
  };
  return { sdk, calls };
}

test("Finder opens only the default project directory, not a thread or extra folder", async () => {
  const { sdk, calls } = fixture({ sources: [{ ...source, isDefault: false, path: "/extra" }, source] });
  const result = await projectFolder(sdk, "proj_a");
  assert.deepEqual(result, {path: source.path, environmentId: environment.id});
  assert.deepEqual(calls[0], { projectId: "proj_a", hostId: "mac", path: source.path, status: "ready", limit: 1 });
  assert.equal(calls[1].method, "info");
  assert.equal(calls.length, 2);
  await openFolder(sdk, result.environmentId);
  assert.deepEqual(calls[2], {
    pluginId: "directory-finder", method: "open", input: {environmentId: "env_root", language: "ru"},
  });
});

test("no implicit choice for absent or ambiguous roots", async () => {
  for (const sources of [[], [source, source], [{...source, projectId:"proj_b"}], [{...source, isDefault:false}]]) {
    const { sdk, calls } = fixture({ sources });
    assert.equal(await projectFolder(sdk, "proj_a"), null);
    assert.deepEqual(calls, []);
  }
});

test("missing or different checkout and unavailable Finder leave only copy path", async () => {
  for (const props of [
    {env:null}, {env:{...environment, path:"/worktree"}}, {env:{...environment,hostId:"another"}},
    {env:{...environment, status:"failed"}}, {env:{...environment, projectId:"proj_b"}},
    {info:{supported:true, path:"/other"}}, {info:{supported:false, path:source.path}},
  ]) {
    const { sdk, calls } = fixture(props);
    assert.deepEqual(await projectFolder(sdk, "proj_a"), {path:source.path, environmentId:null});
    assert.ok(!calls.some(c=>c.method==="open"));
  }
  const { sdk } = fixture();
  sdk.plugins.callRpc = async () => { throw Error("offline"); };
  assert.deepEqual(await projectFolder(sdk, "proj_a"), {path:source.path, environmentId:null});
  await assert.rejects(openFolder(sdk, "env_root"), /offline/);
});
