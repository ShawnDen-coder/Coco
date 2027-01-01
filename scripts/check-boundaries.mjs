import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { pluginProjects } from "./build-plugins.mjs";

const FORBIDDEN_RENDERER_PACKAGES = new Set(["hono", "@orpc/server", "@orpc/zod"]);
const FORBIDDEN_RENDERER_PREFIXES = ["node:", "@earendil-works/", "hono/", "@orpc/server/"];
const FORBIDDEN_DOMAIN_PACKAGES = new Set(["hono", "@orpc/server", "@orpc/zod"]);
const FORBIDDEN_DOMAIN_PREFIXES = ["hono/", "@orpc/server/", "@earendil-works/"];
const FORBIDDEN_DOMAIN_RUNTIME_PREFIXES = [
  "packages/runtime/src/rpc",
  "packages/runtime/src/bridge",
  "packages/runtime/src/runtime",
  "packages/runtime/src/config",
  "packages/runtime/src/env",
  "packages/runtime/src/approval",
  "packages/runtime/src/providers",
  "packages/runtime/src/index",
];
const ALLOWED_DOMAIN_CONNECTOR_TARGETS = new Set(["packages/runtime/src/connectors/types"]);

function listSourceFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "dist") return [];
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) return listSourceFiles(fullPath);
    return /\.(?:[cm]?[jt]sx?)$/.test(entry.name) ? [fullPath] : [];
  });
}

function collectImports(filePath, content) {
  const kind = filePath.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : filePath.endsWith(".jsx")
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.TS;
  const source = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, kind);
  const found = [];

  const push = (node, literal, typeOnly) => {
    if (literal && ts.isStringLiteralLike(literal)) {
      found.push({
        specifier: literal.text,
        typeOnly,
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      });
    }
  };

  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typeOnly = Boolean(
        clause?.isTypeOnly ||
          (!clause?.name &&
            bindings &&
            ts.isNamedImports(bindings) &&
            bindings.elements.length > 0 &&
            bindings.elements.every((el) => el.isTypeOnly)),
      );
      push(node, node.moduleSpecifier, typeOnly);
    } else if (ts.isExportDeclaration(node)) {
      const typeOnly = Boolean(
        node.isTypeOnly ||
          (node.exportClause &&
            ts.isNamedExports(node.exportClause) &&
            node.exportClause.elements.length > 0 &&
            node.exportClause.elements.every((el) => el.isTypeOnly)),
      );
      push(node, node.moduleSpecifier, typeOnly);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      push(node, node.argument.literal, true);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      push(node, node.arguments[0], false);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      push(node, node.moduleReference.expression, node.isTypeOnly);
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  return found;
}

function normalizePosix(value) {
  return value.replaceAll("\\", "/");
}

function stripExt(value) {
  return value.replace(/\.(?:[cm]?[jt]sx?)$/, "");
}

function findCycles(graph) {
  const visiting = new Set();
  const visited = new Set();
  const stack = [];
  const cycles = [];
  const seen = new Set();

  const dfs = (node) => {
    if (visited.has(node)) return;
    visiting.add(node);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (visiting.has(next)) {
        const idx = stack.indexOf(next);
        const cycle = [...stack.slice(idx), next];
        const key = [...cycle].sort().join("|");
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle.join(" -> "));
        }
      } else if (graph.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  };

  for (const node of graph.keys()) {
    dfs(node);
  }
  return cycles;
}

function createAliasResolver(configPath) {
  if (!existsSync(configPath)) return (_file, specifier) => specifier;
  const config = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  const options = config.options;
  const paths = Object.keys(options.paths ?? {});
  return (filePath, specifier) => {
    const isAlias = paths.some((pattern) => {
      if (!pattern.includes("*")) return pattern === specifier;
      const [prefix, suffix] = pattern.split("*");
      return specifier.startsWith(prefix) && specifier.endsWith(suffix);
    });
    if (!isAlias) return specifier;
    const target = ts.resolveModuleName(specifier, filePath, options, ts.sys).resolvedModule;
    if (!target || target.isExternalLibraryImport) return specifier;
    return `./${normalizePosix(relative(dirname(filePath), target.resolvedFileName))}`;
  };
}

export function checkBoundaries(rootDir = resolve(process.cwd())) {
  const violations = [];
  const rendererRoot = resolve(rootDir, "apps/desktop/renderer");
  const electronRoot = resolve(rootDir, "apps/desktop/main");
  const runtimeRoot = resolve(rootDir, "packages/runtime");
  const resolveRenderer = createAliasResolver(resolve(rendererRoot, "../tsconfig.json"));
  const resolveElectron = createAliasResolver(resolve(electronRoot, "../tsconfig.electron.json"));
  const resolveRuntime = createAliasResolver(resolve(runtimeRoot, "tsconfig.json"));
  const rendererGraph = new Map();
  const packageGraph = new Map();

  const resolveGraphEdge = (filePath, specifier, filesSet) => {
    if (!specifier.startsWith(".")) return null;
    const base = stripExt(normalizePosix(relative(rootDir, resolve(dirname(filePath), specifier))));
    if (filesSet.has(base)) return base;
    if (filesSet.has(`${base}/index`)) return `${base}/index`;
    return null;
  };

  const rendererFiles = [
    ...listSourceFiles(rendererRoot),
    ...listSourceFiles(resolve(rendererRoot, "../shared")),
  ];
  const rendererFileSet = new Set(
    rendererFiles.map((f) => stripExt(normalizePosix(relative(rootDir, f)))),
  );

  for (const filePath of rendererFiles) {
    const relFile = normalizePosix(relative(rootDir, filePath));
    const nodeKey = stripExt(relFile);
    const edges = [];
    rendererGraph.set(nodeKey, edges);
    const content = readFileSync(filePath, "utf8");
    for (const imp of collectImports(filePath, content)) {
      const { typeOnly, line } = imp;
      const specifier = resolveRenderer(filePath, imp.specifier);

      if (
        isBuiltin(specifier) ||
        specifier === "electron" ||
        specifier.startsWith("electron/") ||
        specifier === "@coco/plugin-sdk/node" ||
        FORBIDDEN_RENDERER_PACKAGES.has(specifier) ||
        FORBIDDEN_RENDERER_PREFIXES.some((prefix) => specifier.startsWith(prefix))
      ) {
        violations.push(
          `${relFile}:${line} forbidden server/node import "${specifier}" in renderer`,
        );
        continue;
      }

      if (specifier === "@coco/runtime" || specifier.startsWith("@coco/runtime/")) {
        if (!typeOnly || specifier !== "@coco/runtime/rpc")
          violations.push(
            `${relFile}:${line} renderer must use "import type" from @coco/runtime/rpc`,
          );
      }
      if (specifier.startsWith(".")) {
        const relTarget = normalizePosix(relative(rootDir, resolve(dirname(filePath), specifier)));
        if (!/^apps\/desktop\/(renderer|shared)\//.test(relTarget)) {
          violations.push(
            `${relFile}:${line} renderer cannot import private module "${specifier}"`,
          );
        } else {
          const edge = resolveGraphEdge(filePath, specifier, rendererFileSet);
          if (edge && edge !== nodeKey) edges.push(edge);
        }
      }
    }
  }

  const electronFiles = ["main", "preload", "runtime"].flatMap((layer) =>
    listSourceFiles(resolve(electronRoot, "..", layer)),
  );
  const electronFileSet = new Set(
    electronFiles.map((file) => stripExt(normalizePosix(relative(rootDir, file)))),
  );
  const electronGraph = new Map();
  for (const filePath of electronFiles) {
    const relFile = normalizePosix(relative(rootDir, filePath));
    const nodeKey = stripExt(relFile);
    const edges = [];
    electronGraph.set(nodeKey, edges);
    const content = readFileSync(filePath, "utf8");
    for (const imp of collectImports(filePath, content)) {
      const layer = relFile.split("/")[2];
      if (
        imp.specifier.startsWith("@coco/runtime") &&
        !(layer === "runtime" && imp.specifier === "@coco/runtime") &&
        !(
          layer === "main" &&
          ["@coco/runtime/environment", "@coco/runtime/diagnostics"].includes(imp.specifier)
        )
      ) {
        violations.push(`${relFile}:${imp.line} invalid runtime entry point "${imp.specifier}"`);
      }
      if (
        layer !== "runtime" &&
        (FORBIDDEN_RENDERER_PACKAGES.has(imp.specifier) ||
          imp.specifier.startsWith("@earendil-works/") ||
          imp.specifier.startsWith("hono/") ||
          imp.specifier.startsWith("@orpc/server/"))
      ) {
        violations.push(
          `${relFile}:${imp.line} forbidden server import "${imp.specifier}" in electron`,
        );
        continue;
      }
      const localPath = resolveElectron(filePath, imp.specifier);
      if (localPath.startsWith(".")) {
        const relTarget = normalizePosix(relative(rootDir, resolve(dirname(filePath), localPath)));
        if (
          !relTarget.startsWith(`apps/desktop/${layer}/`) &&
          !relTarget.startsWith("apps/desktop/shared/")
        ) {
          violations.push(
            `${relFile}:${imp.line} electron must not import "${imp.specifier}" -> "${relTarget}"`,
          );
        } else {
          const edge = resolveGraphEdge(filePath, localPath, electronFileSet);
          if (edge) edges.push(edge);
        }
      }
    }
  }
  for (const cycle of findCycles(electronGraph))
    violations.push(`circular dependency in electron: ${cycle}`);

  // Include type references that disappear during JavaScript distribution checks.
  for (const folder of pluginProjects(rootDir)) {
    const src = resolve(folder, "src");
    const resolvePlugin = createAliasResolver(resolve(folder, "tsconfig.json"));
    const files = listSourceFiles(src);
    const keys = new Set(files.map((file) => stripExt(normalizePosix(relative(rootDir, file)))));
    const graph = new Map();
    for (const file of files) {
      const rel = normalizePosix(relative(rootDir, file));
      const edges = [];
      graph.set(stripExt(rel), edges);
      for (const imp of collectImports(file, readFileSync(file, "utf8"))) {
        const spec = resolvePlugin(file, imp.specifier);
        if (spec.startsWith(".")) {
          const edge = resolveGraphEdge(file, spec, keys);
          if (edge) edges.push(edge);
          else
            violations.push(
              `${rel}:${imp.line} plugin reference outside its source graph "${imp.specifier}"`,
            );
        } else if (
          spec.startsWith("@coco/") &&
          !["@coco/plugin-sdk", "@coco/plugin-sdk/runtime", "@coco/plugin-sdk/renderer"].includes(
            spec,
          )
        ) {
          violations.push(
            `${rel}:${imp.line} plugin must use public SDK entries ("${imp.specifier}")`,
          );
        }
      }
    }
    for (const cycle of findCycles(graph))
      violations.push(`circular dependency in plugin: ${cycle}`);
  }

  const packageFiles = ["runtime", "openui-catalog", "plugin-sdk", "app-protocol"].flatMap((name) =>
    listSourceFiles(resolve(rootDir, "packages", name, name === "plugin-sdk" ? "." : "src")),
  );
  const packageFileSet = new Set(
    packageFiles.map((f) => stripExt(normalizePosix(relative(rootDir, f)))),
  );

  for (const filePath of packageFiles) {
    const relFile = normalizePosix(relative(rootDir, filePath));
    const nodeKey = stripExt(relFile);
    const edges = [];
    packageGraph.set(nodeKey, edges);
    const isDomainFile = relFile.startsWith("packages/runtime/src/domain/");
    const isBaseTypesFile = relFile.startsWith("packages/runtime/src/types/");
    const content = readFileSync(filePath, "utf8");
    for (const imp of collectImports(filePath, content)) {
      const sourcePackage = relFile.split("/")[1];
      if (sourcePackage === "app-protocol" && !/^\.\.?\//.test(imp.specifier)) {
        violations.push(
          `${relFile}:${imp.line} app-protocol must stay dependency-free ("${imp.specifier}")`,
        );
        continue;
      }
      if (
        imp.specifier === "@coco/desktop" ||
        imp.specifier.startsWith("@coco/desktop/") ||
        imp.specifier === "electron" ||
        imp.specifier === "react" ||
        imp.specifier.startsWith("@coco/runtime") ||
        (sourcePackage !== "runtime" && imp.specifier.startsWith("@earendil-works/"))
      ) {
        violations.push(
          `${relFile}:${imp.line} package must not depend on app or host ("${imp.specifier}")`,
        );
        continue;
      }
      if (isBaseTypesFile) {
        if (
          imp.specifier.startsWith("node:") ||
          FORBIDDEN_DOMAIN_PACKAGES.has(imp.specifier) ||
          FORBIDDEN_DOMAIN_PREFIXES.some((prefix) => imp.specifier.startsWith(prefix))
        ) {
          violations.push(
            `${relFile}:${imp.line} base types must stay pure (forbidden "${imp.specifier}")`,
          );
          continue;
        }
        const localPath = resolveRuntime(filePath, imp.specifier);
        if (localPath.startsWith(".")) {
          const target = resolve(dirname(filePath), localPath);
          const relTarget = normalizePosix(relative(rootDir, target));
          if (!relTarget.startsWith("packages/runtime/src/types/")) {
            violations.push(
              `${relFile}:${imp.line} base types must not import upper layers ("${imp.specifier}" -> "${relTarget}")`,
            );
          } else {
            const edge = resolveGraphEdge(filePath, localPath, packageFileSet);
            if (edge && edge !== nodeKey) edges.push(edge);
          }
        }
        continue;
      }
      if (
        isDomainFile &&
        (FORBIDDEN_DOMAIN_PACKAGES.has(imp.specifier) ||
          FORBIDDEN_DOMAIN_PREFIXES.some((prefix) => imp.specifier.startsWith(prefix)))
      ) {
        violations.push(
          `${relFile}:${imp.line} domain kernel must stay transport-agnostic (forbidden "${imp.specifier}")`,
        );
        continue;
      }
      const localPath = resolveRuntime(filePath, imp.specifier);
      if (isDomainFile && /\/resource-[^/]+\.ts$/.test(relFile)) {
        const local = localPath.startsWith(".")
          ? stripExt(normalizePosix(relative(rootDir, resolve(dirname(filePath), localPath))))
          : "";
        const rawStorage =
          /^drizzle-orm(?:\/|$)|^(?:node:)?sqlite$/.test(imp.specifier) ||
          local.startsWith("packages/runtime/src/domain/storage/");
        const pureDraft = relFile.endsWith("/resource-draft.ts");
        if (
          rawStorage ||
          (pureDraft && local !== "packages/runtime/src/errors" && imp.specifier !== "node:util")
        ) {
          violations.push(
            `${relFile}:${imp.line} forbidden resource dependency "${imp.specifier}"`,
          );
        }
      }
      if (localPath.startsWith(".")) {
        const target = resolve(dirname(filePath), localPath);
        const relTarget = normalizePosix(relative(rootDir, target));
        const strippedTarget = stripExt(relTarget);
        if (!relTarget.startsWith(`packages/${sourcePackage}/`)) {
          violations.push(
            `${relFile}:${imp.line} package cannot import app or another package by path ("${imp.specifier}")`,
          );
        } else if (
          isDomainFile &&
          relTarget.startsWith("packages/runtime/src/connectors/") &&
          !ALLOWED_DOMAIN_CONNECTOR_TARGETS.has(strippedTarget)
        ) {
          violations.push(
            `${relFile}:${imp.line} domain kernel must not import concrete connector ("${imp.specifier}" -> "${relTarget}")`,
          );
        } else if (
          isDomainFile &&
          FORBIDDEN_DOMAIN_RUNTIME_PREFIXES.some(
            (prefix) => strippedTarget === prefix || strippedTarget.startsWith(`${prefix}/`),
          )
        ) {
          violations.push(
            `${relFile}:${imp.line} domain kernel must not import outer layer ("${imp.specifier}" -> "${relTarget}")`,
          );
        } else {
          const edge = resolveGraphEdge(filePath, localPath, packageFileSet);
          if (edge && edge !== nodeKey) edges.push(edge);
        }
      }
    }
  }

  for (const cycle of findCycles(rendererGraph)) {
    violations.push(`circular dependency in renderer: ${cycle}`);
  }
  for (const cycle of findCycles(packageGraph)) {
    violations.push(`circular dependency in packages: ${cycle}`);
  }

  return violations;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const violations = checkBoundaries();
  if (violations.length > 0) {
    console.error("Architecture boundary violations found:");
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }
  console.log("Architecture boundaries OK.");
}
