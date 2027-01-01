import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Kit's check validates migration lineage, not uncommitted schema changes.
for (const entry of readdirSync("drizzle", { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  for (const file of ["migration.sql", "snapshot.json"]) {
    if (!existsSync(join("drizzle", entry.name, file)))
      throw Error(`Missing ${entry.name}/${file}`);
  }
}
const cli = fileURLToPath(new URL("./bin.js", import.meta.resolve("drizzle-kit")));
const plan = JSON.parse(
  execFileSync(process.execPath, [cli, "generate", "--explain", "--output=json"], {
    encoding: "utf8",
  }),
);
if (plan.status !== "no_changes")
  throw Error("Schema changed. Run pnpm db:generate and review the generated migration.");
console.log("Drizzle schema matches the latest snapshot.");
