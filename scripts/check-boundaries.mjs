import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const FORBIDDEN_WEB_PACKAGES = new Set(["hono", "@orpc/server", "@orpc/zod"]);
const FORBIDDEN_WEB_PREFIXES = ["node:", "@earendil-works/", "hono/", "@orpc/server/"];
const FORBIDDEN_DOMAIN_PACKAGES = new Set(["hono", "@orpc/server", "@orpc/zod"]);
const FORBIDDEN_DOMAIN_PREFIXES = ["hono/", "@orpc/server/", "@earendil-works/"];
const FORBIDDEN_DOMAIN_SERVER_PREFIXES = [
  "apps/server/src/rpc",
  "apps/server/src/bridge",
  "apps/server/src/server",
  "apps/server/src/config",
  "apps/server/src/env",
  "apps/server/src/approval",
  "apps/server/src/providers",
  "apps/server/src/index",
];
const ALLOWED_WEB_SERVER_TYPE_TARGETS = new Set(["apps/server/src/rpc/router"]);
const ALLOWED_DOMAIN_CONNECTOR_TARGETS = new Set(["apps/server/src/connectors/types"]);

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
  const webRoot = resolve(rootDir, "apps/web/src");
  const electronRoot = resolve(rootDir, "apps/web/electron");
  const serverRoot = resolve(rootDir, "apps/server");
  const resolveWeb = createAliasResolver(resolve(webRoot, "../tsconfig.json"));
  const resolveElectron = createAliasResolver(resolve(electronRoot, "../tsconfig.electron.json"));
  const resolveServer = createAliasResolver(resolve(serverRoot, "tsconfig.json"));
  const webGraph = new Map();
  const serverGraph = new Map();

  const resolveGraphEdge = (filePath, specifier, filesSet) => {
    if (!specifier.startsWith(".")) return null;
    const base = stripExt(normalizePosix(relative(rootDir, resolve(dirname(filePath), specifier))));
    if (filesSet.has(base)) return base;
    if (filesSet.has(`${base}/index`)) return `${base}/index`;
    return null;
  };

  const webFiles = listSourceFiles(webRoot);
  const webFileSet = new Set(webFiles.map((f) => stripExt(normalizePosix(relative(rootDir, f)))));

  for (const filePath of webFiles) {
    const relFile = normalizePosix(relative(rootDir, filePath));
    const nodeKey = stripExt(relFile);
    const edges = [];
    webGraph.set(nodeKey, edges);
    const content = readFileSync(filePath, "utf8");
    for (const imp of collectImports(filePath, content)) {
      const { typeOnly, line } = imp;
      const specifier = resolveWeb(filePath, imp.specifier);

      if (
        FORBIDDEN_WEB_PACKAGES.has(specifier) ||
        FORBIDDEN_WEB_PREFIXES.some((prefix) => specifier.startsWith(prefix))
      ) {
        violations.push(`${relFile}:${line} forbidden server/node import "${specifier}" in web`);
        continue;
      }

      if (specifier.startsWith(".")) {
        const target = resolve(dirname(filePath), specifier);
        const relTarget = normalizePosix(relative(rootDir, target));
        if (relTarget.startsWith("apps/server/")) {
          if (!typeOnly) {
            violations.push(
              `${relFile}:${line} web must use "import type" when referencing server ("${specifier}")`,
            );
          } else if (!ALLOWED_WEB_SERVER_TYPE_TARGETS.has(stripExt(relTarget))) {
            violations.push(
              `${relFile}:${line} web may only type-import public RPC router ("${specifier}" -> "${relTarget}")`,
            );
          }
        } else if (!typeOnly) {
          const edge = resolveGraphEdge(filePath, specifier, webFileSet);
          if (edge && edge !== nodeKey) edges.push(edge);
        }
      }
    }
  }

  for (const filePath of listSourceFiles(electronRoot)) {
    const relFile = normalizePosix(relative(rootDir, filePath));
    const content = readFileSync(filePath, "utf8");
    for (const imp of collectImports(filePath, content)) {
      if (
        FORBIDDEN_WEB_PACKAGES.has(imp.specifier) ||
        imp.specifier.startsWith("@earendil-works/") ||
        imp.specifier.startsWith("hono/") ||
        imp.specifier.startsWith("@orpc/server/")
      ) {
        violations.push(
          `${relFile}:${imp.line} forbidden server import "${imp.specifier}" in electron`,
        );
        continue;
      }
      const localPath = resolveElectron(filePath, imp.specifier);
      if (localPath.startsWith(".")) {
        const relTarget = normalizePosix(relative(rootDir, resolve(dirname(filePath), localPath)));
        if (relTarget.startsWith("apps/server/") || relTarget.startsWith("apps/web/src/")) {
          violations.push(
            `${relFile}:${imp.line} electron must not import "${imp.specifier}" -> "${relTarget}"`,
          );
        }
      }
    }
  }

  const serverFiles = listSourceFiles(resolve(serverRoot, "src"));
  const serverFileSet = new Set(
    serverFiles.map((f) => stripExt(normalizePosix(relative(rootDir, f)))),
  );

  for (const filePath of serverFiles) {
    const relFile = normalizePosix(relative(rootDir, filePath));
    const nodeKey = stripExt(relFile);
    const edges = [];
    serverGraph.set(nodeKey, edges);
    const isDomainFile = relFile.startsWith("apps/server/src/domain/");
    const isBaseTypesFile = relFile.startsWith("apps/server/src/types/");
    const content = readFileSync(filePath, "utf8");
    for (const imp of collectImports(filePath, content)) {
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
        const localPath = resolveServer(filePath, imp.specifier);
        if (localPath.startsWith(".")) {
          const target = resolve(dirname(filePath), localPath);
          const relTarget = normalizePosix(relative(rootDir, target));
          if (!relTarget.startsWith("apps/server/src/types/")) {
            violations.push(
              `${relFile}:${imp.line} base types must not import upper layers ("${imp.specifier}" -> "${relTarget}")`,
            );
          } else if (!imp.typeOnly) {
            const edge = resolveGraphEdge(filePath, localPath, serverFileSet);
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
      const localPath = resolveServer(filePath, imp.specifier);
      if (localPath.startsWith(".")) {
        const target = resolve(dirname(filePath), localPath);
        const relTarget = normalizePosix(relative(rootDir, target));
        const strippedTarget = stripExt(relTarget);
        if (relTarget.startsWith("apps/web/")) {
          violations.push(
            `${relFile}:${imp.line} server must not import from web ("${imp.specifier}")`,
          );
        } else if (
          isDomainFile &&
          relTarget.startsWith("apps/server/src/connectors/") &&
          !ALLOWED_DOMAIN_CONNECTOR_TARGETS.has(strippedTarget)
        ) {
          violations.push(
            `${relFile}:${imp.line} domain kernel must not import concrete connector ("${imp.specifier}" -> "${relTarget}")`,
          );
        } else if (
          isDomainFile &&
          FORBIDDEN_DOMAIN_SERVER_PREFIXES.some(
            (prefix) => strippedTarget === prefix || strippedTarget.startsWith(`${prefix}/`),
          )
        ) {
          violations.push(
            `${relFile}:${imp.line} domain kernel must not import outer layer ("${imp.specifier}" -> "${relTarget}")`,
          );
        } else if (!imp.typeOnly) {
          const edge = resolveGraphEdge(filePath, localPath, serverFileSet);
          if (edge && edge !== nodeKey) edges.push(edge);
        }
      }
    }
  }

  for (const cycle of findCycles(webGraph)) {
    violations.push(`circular dependency in web: ${cycle}`);
  }
  for (const cycle of findCycles(serverGraph)) {
    violations.push(`circular dependency in server: ${cycle}`);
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
