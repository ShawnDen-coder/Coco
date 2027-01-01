import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkDocs } from "./check-docs.mjs";

function withTempDocs(files: Record<string, string>, fn: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "coco-docs-check-"));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = join(root, relPath);
      mkdirSync(join(fullPath, ".."), { recursive: true });
      writeFileSync(fullPath, content, "utf8");
    }
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const VALID_DOC_FIXTURE: Record<string, string> = {
  "README.md": "[Guide](docs/index.md)\n",
  "docs/index.md": "---\npageType: home\n---\n## 标题\n[架构](/architecture)\n",
  "docs/en/index.md": "---\npageType: home\n---\n## Title\n[Arch](/en/architecture)\n",
  "docs/architecture.md": "# 架构\n```bash\necho ok\n```\n",
  "docs/en/architecture.md": "# Architecture\n```bash\necho ok\n```\n",
  "docs/workflows.md": "# 查询\n",
  "docs/en/workflows.md": "# Queries\n",
  "docs/plugins.md": "# 插件\n",
  "docs/en/plugins.md": "# Plugins\n",
  "docs/resources.md": "# 资源\n",
  "docs/en/resources.md": "# Resources\n",
  "docs/execution.md": "# 执行\n",
  "docs/en/execution.md": "# Execution\n",
  "docs/development.md": "# 开发\n",
  "docs/en/development.md": "# Development\n",
  "docs/providers.md": "# 模型\n",
  "docs/en/providers.md": "# Models\n",
  "docs/deployment.md": "# 部署\n",
  "docs/en/deployment.md": "# Deployment\n",
  "docs/verification.md": "# 验证\n`EventStream` `Approval`\n",
  "docs/en/verification.md": "# Verification\n`EventStream` `Approval`\n",
  "verification/check.mjs": 'const MODELS = [\n  "EventStream",\n  "Approval",\n];\n',
  "verification/README.md": "# Formal\n| A | B |\n| - | - |\n| `EventStream` | `Approval` |\n",
  "verification/README.zh-CN.md":
    "# 形式化\n| 甲 | 乙 |\n| - | - |\n| `EventStream` | `Approval` |\n",
};

describe("checkDocs", () => {
  it("passes on matching bilingual docs, valid routes/links, and complete formal model coverage", () => {
    withTempDocs(VALID_DOC_FIXTURE, (root) => {
      const result = checkDocs(root);
      expect(result.errors).toEqual([]);
      expect(result.checkedPairs).toBe(11);
      expect(result.modelCount).toBe(2);
    });
  });

  it("checks both languages for new pages in the navigation", () => {
    withTempDocs(
      { ...VALID_DOC_FIXTURE, "docs/en/resources.md": "# Resources\n## Extra\n" },
      (root) => {
        expect(
          checkDocs(root).errors.some((message) =>
            message.includes("Heading parity mismatch: docs/resources.md"),
          ),
        ).toBe(true);
      },
    );
  });

  it("reports heading, fence, table, link, route, and formal model drift", () => {
    withTempDocs(
      {
        ...VALID_DOC_FIXTURE,
        "README.md": "[Missing](docs/missing.md)\n",
        "docs/index.md": "## 标题\n[未知](/unknown-route)\n",
        "docs/architecture.md": "# 架构\n## 多出章节\n```bash\necho ok\n```\n",
        "docs/en/verification.md": "# Verification\n`EventStream`\n",
        "verification/README.zh-CN.md": "# 形式化\n| 甲 |\n| `EventStream` | `Approval` |\n",
      },
      (root) => {
        const { errors } = checkDocs(root);
        expect(errors.some((e) => e.includes("broken relative link"))).toBe(true);
        expect(errors.some((e) => e.includes("unknown docs route"))).toBe(true);
        expect(errors.some((e) => e.includes("Heading parity mismatch"))).toBe(true);
        expect(errors.some((e) => e.includes("missing formal model"))).toBe(true);
        expect(errors.some((e) => e.includes("Table row parity mismatch"))).toBe(true);
      },
    );
  });
});
