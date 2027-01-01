import type { useSdk } from "@get-bb/plugin-sdk/app";
import { z } from "zod";

type Sdk = ReturnType<typeof useSdk>;
export type Folder = { path: string; environmentId: string | null };

// Thread worktrees and extra folders must never substitute for the project root.
export async function projectFolder(sdk: Sdk, projectId: string): Promise<Folder | null> {
  const { sources } = await sdk.projects.get({ projectId });
  const primary = sources.filter((s) => s.projectId === projectId && s.isDefault);
  if (primary.length !== 1 || !primary[0].path) return null;
  const { hostId, path } = primary[0];
  const unavailable = { path, environmentId: null };
  if (!path.startsWith("/")) return unavailable;
  const environments = await sdk.environments.list({
    projectId, hostId, path, status: "ready", limit: 1,
  }).catch(() => []);
  const match = environments.find((e) =>
    e.projectId === projectId && e.hostId === hostId && e.path === path && e.status === "ready"
  );
  if (!match) return unavailable;
  const info = await sdk.plugins.callRpc({
    pluginId: "directory-finder",
    method: "info",
    input: { environmentId: match.id },
    outputSchema: z.object({ supported: z.boolean(), path: z.string().nullable() }),
  }).catch(() => null);
  return info?.supported && info.path === path ? { path, environmentId: match.id } : unavailable;
}

export async function openFolder(sdk: Sdk, environmentId: string) {
  await sdk.plugins.callRpc({
    pluginId: "directory-finder",
    method: "open",
    input: { environmentId, language: "ru" },
    outputSchema: z.object({ ok: z.literal(true) }),
  });
}
