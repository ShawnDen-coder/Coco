import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODELS = [
  "EventStream",
  "Approval",
  "PersistentApproval",
  "ChangeSet",
  "SchedulerLease",
  "PluginLifecycle",
];
const TLC_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";

const requested = process.argv[2];
assert(
  requested && MODELS.includes(requested),
  `Expected one of: ${MODELS.join(", ")} (got: ${String(requested)})`,
);

const root = fileURLToPath(new URL("./", import.meta.url));
const read = (rel) => readFileSync(join(root, rel), "utf8").replaceAll("\r\n", "\n");
const cache = join(homedir(), ".cache", "coco-verify");
const jar = resolve(process.env.TLC_JAR ?? join(cache, "tla2tools.jar"));
const version = read("lean/lean-toolchain").trim().split(":v")[1];

function resolveTool(dir, name) {
  const local = join(cache, dir, "bin", process.platform === "win32" ? `${name}.exe` : name);
  return existsSync(local) ? local : name;
}

const lean = process.env.LEAN_BIN ?? resolveTool(`lean-${version}`, "lean");
const java = process.env.JAVA_BIN ?? resolveTool("jre", "java");

if (!existsSync(jar)) {
  throw new Error(
    `Missing tla2tools.jar at ${jar}. Download v1.7.4 or set TLC_JAR (see verification/README.md).`,
  );
}

const digest = createHash("sha256").update(readFileSync(jar)).digest("hex");
assert.equal(digest, TLC_SHA256, "Expected official tla2tools.jar v1.7.4");

const cwd = mkdtempSync(join(tmpdir(), "coco-formal-"));

function run(bin, args) {
  const result = spawnSync(bin, args, {
    cwd,
    timeout: 90_000,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) {
    throw new Error(`Failed to execute "${bin}": ${result.error.message}`);
  }
  const output = `${result.stdout}${result.stderr}`;
  if (result.signal || result.status !== 0) {
    throw new Error(`${bin} exited with ${result.status}\n${output.slice(-3000)}`);
  }
  return output;
}

try {
  // 1. TLA+ model checking via TLC
  const tlaSource = read(`tla/${requested}.tla`);
  const cfgSource = read(`tla/${requested}.cfg`);
  writeFileSync(join(cwd, `${requested}.tla`), tlaSource);
  writeFileSync(join(cwd, `${requested}.cfg`), cfgSource);
  const tlcOut = run(java, [
    "-XX:+UseParallelGC",
    "-Xmx512m",
    "-cp",
    jar,
    "tlc2.TLC",
    "-workers",
    "1",
    "-cleanup",
    requested,
  ]);
  assert.match(tlcOut, /Model checking completed\. No error has been found/);
  const stats = tlcOut.match(/\d+ states generated, .*states left on queue\./)?.[0] ?? "ok";
  console.log(`${requested} TLC:`, stats);

  // 2. Lean 4 proof checking (strict: no sorry/admit/axiom/native_decide, warnings as errors)
  const leanSource = read(`lean/Model/${requested}.lean`);
  assert(
    !/\b(sorry|admit|axiom|native_decide)\b/.test(leanSource),
    `${requested}.lean must not contain sorry, admit, axiom, or native_decide`,
  );
  writeFileSync(join(cwd, `${requested}.lean`), leanSource);
  run(lean, ["-DwarningAsError=true", `${requested}.lean`]);
  const theorems = leanSource.match(/^theorem /gm)?.length ?? 0;
  console.log(`${requested} Lean ${version}: ${theorems} theorems verified`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
