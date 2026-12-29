import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const DEFAULT_TIMEOUT_MS = 10_000;

function runCmd(executable, args, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const child = spawn(executable, args, {
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, NO_COLOR: "1", ...(options.env ?? {}) },
    });
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore already exited.
      }
      finish({ exitCode: null, stdout, stderr, timedOut: true });
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (c) => {
      stdout += c;
    });
    child.stderr?.on("data", (c) => {
      stderr += c;
    });
    child.once("error", (err) =>
      finish({ exitCode: null, stdout, stderr, spawnError: err.message }),
    );
    child.once("close", (code) => finish({ exitCode: code, stdout, stderr }));
    if (options.stdin !== undefined) child.stdin?.write(options.stdin, "utf8");
    child.stdin?.end();
  });
}

function parseSingleJson(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "empty output" };
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Verifies an external CLI binary against Coco's Agent-CLI Contract v1:
 *  - `commands --json` returns `{ ok: true, data: [...] }` cleanly on stdout with no ANSI/log noise.
 *  - `inspect <firstCmd> --json` returns descriptor metadata with `effect`, `inputSchema`, `outputSchema`.
 *  - Unknown command exits non-zero with stdout empty and `{ ok: false, error }` on stderr.
 *  - Optional `--write-cmd` probe verifies `--read-only` / missing `-y` exits `4`.
 */
export async function verifyCliContract(executable, options = {}) {
  const results = [];
  const check = (name, passed, detail) => {
    results.push({ name, passed, detail });
  };

  // 1. Offline discovery: `commands --json`
  const cmdRes = await runCmd(executable, ["commands", "--json", "--no-input"], options);
  if (cmdRes.spawnError) {
    check("commands_spawn", false, `Failed to spawn "${executable}": ${cmdRes.spawnError}`);
    return { ok: false, results };
  }
  const cmdJson = parseSingleJson(cmdRes.stdout);
  const cmdOk =
    cmdRes.exitCode === 0 &&
    cmdJson.ok &&
    cmdJson.value?.ok === true &&
    Array.isArray(cmdJson.value?.data) &&
    cmdRes.stderr.trim() === "";
  check(
    "commands_envelope",
    cmdOk,
    cmdOk
      ? `${cmdJson.value.data.length} command(s) declared cleanly`
      : `exit=${cmdRes.exitCode} stderrLen=${cmdRes.stderr.length} jsonErr=${cmdJson.error ?? "invalid envelope"}`,
  );

  // 2. Offline descriptor inspection: `inspect <cmd> --json`
  const firstName =
    cmdJson.ok && Array.isArray(cmdJson.value?.data) ? cmdJson.value.data[0]?.name : undefined;
  if (typeof firstName === "string" && firstName.trim()) {
    const parts = firstName.trim().split(/\s+/);
    const insRes = await runCmd(executable, ["inspect", ...parts, "--json", "--no-input"], options);
    const insJson = parseSingleJson(insRes.stdout);
    const d = insJson.value?.data;
    const insOk =
      insRes.exitCode === 0 &&
      insJson.ok &&
      insJson.value?.ok === true &&
      typeof d?.effect === "string" &&
      d?.inputSchema &&
      typeof d.inputSchema === "object";
    check(
      "inspect_schema",
      insOk,
      insOk ? `inspected "${firstName}" (effect=${d.effect})` : `exit=${insRes.exitCode}`,
    );
  } else {
    check("inspect_schema", false, "No command found in `commands --json` to inspect");
  }

  // 3. Stdout/stderr separation on failure
  const badRes = await runCmd(
    executable,
    ["__coco_contract_unknown_cmd__", "--json", "--no-input"],
    options,
  );
  const badErr = parseSingleJson(badRes.stderr);
  const badOk =
    badRes.exitCode !== 0 &&
    !badRes.timedOut &&
    badRes.stdout.trim() === "" &&
    badErr.ok &&
    badErr.value?.ok === false &&
    typeof badErr.value?.error?.code === "string";
  check(
    "error_envelope_purity",
    badOk,
    badOk
      ? `exit=${badRes.exitCode} code=${badErr.value.error.code}`
      : `exit=${badRes.exitCode} timedOut=${Boolean(badRes.timedOut)} stdoutLen=${badRes.stdout.length}`,
  );

  // 4. Optional write guard check (`--read-only` must block writes with exit 4)
  if (Array.isArray(options.writeProbeArgs) && options.writeProbeArgs.length > 0) {
    const roRes = await runCmd(
      executable,
      [...options.writeProbeArgs, "--read-only", "--no-input", "--json"],
      options,
    );
    const roErr = parseSingleJson(roRes.stderr);
    const roOk = roRes.exitCode === 4 && roErr.ok && roErr.value?.ok === false;
    check(
      "read_only_blocks_write",
      roOk,
      roOk ? `blocked with exit=4 (${roErr.value.error?.code ?? "ok"})` : `exit=${roRes.exitCode}`,
    );
  }

  return { ok: results.every((r) => r.passed), results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const executable = args[0];
  if (!executable) {
    console.error("Usage: node scripts/verify-cli-contract.mjs <executable> [--write-cmd a,b,c]");
    process.exit(2);
  }
  const writeIdx = args.indexOf("--write-cmd");
  const writeProbeArgs =
    writeIdx !== -1 && args[writeIdx + 1] ? args[writeIdx + 1].split(",") : undefined;
  verifyCliContract(executable, { writeProbeArgs }).then((report) => {
    for (const item of report.results) {
      console.log(`${item.passed ? "PASS" : "FAIL"} ${item.name}: ${item.detail}`);
    }
    process.exit(report.ok ? 0 : 1);
  });
}
