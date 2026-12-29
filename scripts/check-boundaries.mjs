import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const FORBIDDEN_WEB_PACKAGES = new Set(["hono", "@orpc/server", "@orpc/zod"]);
const FORBIDDEN_WEB_PREFIXES = ["node:", "@earendil-works/", "hono/", "@orpc/server/"];
const FORBIDDEN_DOMAIN_PACKAGES = new Set(["hono", "@orpc/server", "@orpc/zod"]);
const FORBIDDEN_DOMAIN_PREFIXES = ["hono/", "@orpc/server/"];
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

export function checkBoundaries(rootDir = resolve(process.cwd())) {
  const violations = [];
  const webRoot = resolve(rootDir, "apps/web/src");
  const serverRoot = resolve(rootDir, "apps/server");

  for (const filePath of listSourceFiles(webRoot)) {
    const relFile = normalizePosix(relative(rootDir, filePath));
    const content = readFileSync(filePath, "utf8");
    for (const imp of collectImports(filePath, content)) {
      const { specifier, typeOnly, line } = imp;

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
        }
      }
    }
  }

  for (const filePath of listSourceFiles(resolve(serverRoot, "src"))) {
    const relFile = normalizePosix(relative(rootDir, filePath));
    const isDomainFile = relFile.startsWith("apps/server/src/domain/");
    const isBaseTypesFile = relFile.startsWith("apps/server/src/types/");
    const content = readFileSync(filePath, "utf8");
    for (const imp of collectImports(filePath, content)) {
      if (isBaseTypesFile) {
        if (
          imp.specifier.startsWith("node:") ||
          FORBIDDEN_DOMAIN_PACKAGES.has(imp.specifier) ||
          FORBIDDEN_DOMAIN_PREFIXES.some((prefix) => imp.specifier.startsWith(prefix)) ||
          imp.specifier.startsWith("@earendil-works/")
        ) {
          violations.push(
            `${relFile}:${imp.line} base types must stay pure (forbidden "${imp.specifier}")`,
          );
          continue;
        }
        if (imp.specifier.startsWith(".")) {
          const target = resolve(dirname(filePath), imp.specifier);
          const relTarget = normalizePosix(relative(rootDir, target));
          if (!relTarget.startsWith("apps/server/src/types/")) {
            violations.push(
              `${relFile}:${imp.line} base types must not import upper layers ("${imp.specifier}" -> "${relTarget}")`,
            );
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
      if (imp.specifier.startsWith(".")) {
        const target = resolve(dirname(filePath), imp.specifier);
        const relTarget = normalizePosix(relative(rootDir, target));
        if (relTarget.startsWith("apps/web/")) {
          violations.push(
            `${relFile}:${imp.line} server must not import from web ("${imp.specifier}")`,
          );
        } else if (
          isDomainFile &&
          relTarget.startsWith("apps/server/src/connectors/") &&
          !ALLOWED_DOMAIN_CONNECTOR_TARGETS.has(stripExt(relTarget))
        ) {
          violations.push(
            `${relFile}:${imp.line} domain kernel must not import concrete connector ("${imp.specifier}" -> "${relTarget}")`,
          );
        }
      }
    }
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
