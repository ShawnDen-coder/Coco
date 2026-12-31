import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isInsideRoot } from "@coco/plugin-sdk/node";
import { parse } from "yaml";
import { z } from "zod";
import { diagnosticSubject, logDiagnostic } from "../logger.js";
import type { PluginManifest } from "./plugin-manifest.js";
import { containedPath } from "./plugin-paths.js";

const frontmatter = z
  .object({
    name: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    description: z.string().trim().min(1).max(1024),
    license: z.string().optional(),
    compatibility: z.string().min(1).max(500).optional(),
    metadata: z.record(z.string(), z.string()).optional(),
    "allowed-tools": z.string().optional(),
  })
  .strict();

export function pluginSkillPaths(root: string, manifest: PluginManifest) {
  if (manifest.format !== "agent-plugins") {
    const entry = manifest.capabilities?.skills;
    if (!entry) return [];
    const path = resolve(root, entry);
    return isInsideRoot(root, path) && existsSync(path) ? [path] : [];
  }
  const skills: string[] = [];
  const dir = join(root, "skills");
  if (!existsSync(dir)) return skills;
  try {
    for (const child of readdirSync(containedPath(root, dir, "directory"), {
      withFileTypes: true,
    })) {
      if (!child.isDirectory()) continue;
      try {
        const folder = join(dir, child.name);
        if (!readdirSync(folder).includes("SKILL.md")) continue;
        const file = containedPath(root, join(folder, "SKILL.md"), "file");
        const header = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
          readFileSync(file, "utf8"),
        );
        const parsed = frontmatter.safeParse(
          header?.[1] && parse(header[1], { maxAliasCount: 20 }),
        );
        if (!parsed.success || parsed.data.name !== child.name)
          throw new Error("Invalid Agent Skill metadata");
        // A directory would allow Pi to recurse into non-standard descendants.
        skills.push(file);
      } catch {
        logDiagnostic("skill.invalid", {
          subjectRef: diagnosticSubject(`${manifest.name}/${child.name}`),
        });
      }
    }
  } catch {
    logDiagnostic("skill.directory_invalid", { subjectRef: diagnosticSubject(manifest.name) });
  }
  return skills;
}
