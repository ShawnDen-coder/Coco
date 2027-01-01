import {
  cpSync,
  existsSync,
  globSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertNoSymlinks,
  checkPluginDirectory,
  copyPluginDirAtomically,
  isInsideRoot,
} from "@coco/plugin-sdk/node";
import ts from "typescript";

const root = resolve(import.meta.dirname, "..");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

export function pluginProjects(workspace = root) {
  return globSync(["packages/plugin-*/src/plugin.json", "examples/plugin-*/src/plugin.json"], {
    cwd: workspace,
  })
    .map((file) => resolve(workspace, dirname(file), ".."))
    .sort();
}

// Plugins run as native ES modules, not in the desktop Vite graph. Never ship
// bare imports (including react/jsx-runtime) or reach into private server files.
function checkImports(files) {
  for (const [name, source] of files) {
    const server = name === "server.js" || name.startsWith("server/");
    const web = name === "web.js" || name.startsWith("web/");
    const visit = (node) => {
      const specifier =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
            ? node.arguments[0]
            : null;
      if (specifier) {
        const spec = ts.isStringLiteral(specifier) ? specifier.text : "";
        if (server && spec.startsWith("node:")) return;
        const target = relative(root, resolve(root, dirname(name), spec))
          .split(sep)
          .join("/");
        const allowed =
          target === "contract.js" ||
          (web && target.startsWith("web/")) ||
          (server && target.startsWith("server/"));
        if (!/^\.\.?\//.test(spec) || !files.has(target) || !allowed)
          throw Error(`${name}: unsupported plugin import ${specifier.getText()}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
  }
}

export function buildPlugin(directory) {
  const project = resolve(directory);
  const src = join(project, "src");
  assertNoSymlinks(src);
  const { name, version, type, peerDependencies } = readJson(join(project, "package.json"));
  const config = ts.getParsedCommandLineOfConfigFile(
    join(project, "tsconfig.json"),
    {
      rootDir: src,
      outDir: join(project, "dist"),
      noEmit: false,
      noEmitOnError: true,
    },
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  const program = ts.createProgram(config.fileNames, config.options);
  const files = new Map();
  const result = program.emit(undefined, (path, code) => {
    if (!isInsideRoot(config.options.outDir, path) || !/\.m?js$/.test(path))
      throw Error(`Unexpected output: ${path}`);
    files.set(relative(config.options.outDir, path).split(sep).join("/"), code);
  });
  if (result.emitSkipped || config.errors.length) {
    throw Error(
      ts.formatDiagnostics([...config.errors, ...result.diagnostics], {
        getCanonicalFileName: (path) => path,
        getCurrentDirectory: () => project,
        getNewLine: () => "\n",
      }),
    );
  }
  checkImports(files);
  const stage = mkdtempSync(join(tmpdir(), "coco-plugin-build-"));
  try {
    for (const [file, code] of files) ts.sys.writeFile(join(stage, file), code);
    for (const asset of ["plugin.json", "mcp.json", "hooks.json", "skills", "web/assets"]) {
      if (existsSync(join(src, asset)))
        cpSync(join(src, asset), join(stage, asset), { recursive: true });
    }
    const entries = ["contract", "server", "web"].filter((entry) => files.has(`${entry}.js`));
    const exports = Object.fromEntries(entries.map((entry) => [`./${entry}`, `./${entry}.js`]));
    writeFileSync(
      join(stage, "package.json"),
      `${JSON.stringify({ name, type, version, peerDependencies, exports }, null, 2)}\n`,
    );
    const errors = checkPluginDirectory(stage);
    if (errors.length) throw Error(errors.join("\n"));
    copyPluginDirAtomically(stage, join(project, "dist"), project);
    console.log(`Built ${name}@${version} → ${relative(root, project)}/dist`);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

// This watcher belongs to the build process, never to the running plugin host.
export function watchPlugins(projects = pluginProjects()) {
  const watchers = [];
  const timers = new Map();
  for (const project of projects) {
    const schedule = () => {
      clearTimeout(timers.get(project));
      timers.set(
        project,
        setTimeout(() => {
          try {
            buildPlugin(project);
          } catch (error) {
            console.error(error.message);
          }
        }, 120),
      );
    };
    watchers.push(watch(join(project, "src"), { recursive: true }, schedule));
    watchers.push(
      watch(project, (_, file) => {
        if (file === "tsconfig.json" || file === "package.json") schedule();
      }),
    );
  }
  return () => {
    for (const watcher of watchers) watcher.close();
    for (const timer of timers.values()) clearTimeout(timer);
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dirs = args.filter((arg) => arg !== "--watch").map((arg) => resolve(arg));
  const projects = dirs.length ? dirs : pluginProjects();
  for (const project of projects) buildPlugin(project);
  if (args.includes("--watch")) watchPlugins(projects);
}
