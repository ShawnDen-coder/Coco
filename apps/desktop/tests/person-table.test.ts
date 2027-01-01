// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { OpenUIBlock } from "../renderer/genui/OpenUIBlock";
import { TurnTools } from "../renderer/genui/turn-previews";
import { orpc, type ToolCallView } from "../renderer/lib/orpc";
import { AvatarUrlResolverContext } from "../renderer/renderers/person";
import { PinnedToolOutputCard } from "../renderer/renderers/ToolCardRegistry";

const testAvatarResolver = (account: string) =>
  `https://avatars.example.test/${encodeURIComponent(account)}/profile.jpg`;

vi.mock("../renderer/lib/orpc", () => ({ orpc: { dataRef: { getPage: vi.fn() } } }));
afterEach(cleanup);

function card(code: string) {
  return createElement(OpenUIBlock, {
    lang: "openui",
    code,
    closed: true,
    messageId: "m1",
    blockIndex: 0,
    sessionId: "s1",
    onAction: vi.fn(),
  });
}

const columns = [
  { key: "task_assignees", label: "负责人" },
  { key: "duration", label: "工时(分)" },
];
const rows = [
  {
    task_assignees: [
      { type: "HumanUser", id: 1, name: "alice 王明" },
      { type: "HumanUser", id: 2, name: "bob-李华" },
    ],
    duration: 7200,
  },
  { task_assignees: [], duration: 1440 },
  { task_assignees: null, duration: 240 },
  {
    task_assignees: { type: "HumanUser", name: "王明", login: "alice@example.org" },
    duration: null,
  },
  { task_assignees: [{ type: "HumanUser", name: "李华" }], duration: 0 },
];
function mockPage() {
  vi.mocked(orpc.dataRef.getPage).mockResolvedValue({
    dataRef: "r1",
    data: rows,
    totalRows: rows.length,
    hasMore: false,
    offset: 0,
    limit: 20,
  });
}

it("renders an existing OpenUI snapshot with person identities and no label-based unit conversion without touching raw rows", async () => {
  mockPage();
  const original = structuredClone(rows);
  render(
    createElement(
      AvatarUrlResolverContext.Provider,
      { value: testAvatarResolver },
      card(
        'root = Card("任务", null, [], null, null, [tbl])\n' +
          `tbl = DataTable(${JSON.stringify(columns)}, null, "r1", 20)`,
      ),
    ),
  );
  const table = await screen.findByRole("table");
  await within(table).findByText("7200");
  expect(within(table).getByRole("columnheader", { name: "工时(分)" })).toBeTruthy();
  const cells = within(table).getAllByRole("cell");
  expect(cells.filter((_, i) => i % 2).map((c) => c.textContent)).toEqual([
    "7200",
    "1440",
    "240",
    "—",
    "0",
  ]);
  expect(cells[0]?.textContent).toContain("王明");
  expect(cells[0]?.textContent).toContain("李华");
  expect(cells[2]?.textContent).toBe("—");
  expect(table.textContent).not.toContain("HumanUser");
  const images = Array.from(table.querySelectorAll("img"));
  expect(images.map((img) => img.src)).toEqual(
    ["alice", "bob", "alice"].map((login) => `https://avatars.example.test/${login}/profile.jpg`),
  );
  const [first] = images;
  if (!first) throw new Error("Missing resolved avatar");
  fireEvent.error(first);
  expect(cells[0]?.querySelectorAll("img")).toHaveLength(1);
  expect(cells[0]?.textContent).toContain("王明");
  expect(rows).toEqual(original);
});

it("inspects and filters the columns of an answer in place without a second query", async () => {
  mockPage();
  const getPage = vi.mocked(orpc.dataRef.getPage);
  getPage.mockClear();
  render(
    card(
      'root = Card("任务", null, [], null, null, [tbl])\n' +
        `tbl = DataTable(${JSON.stringify(columns)}, null, "r1", 20)`,
    ),
  );
  const table = await screen.findByRole("table", { name: "查询结果" });
  const search = screen.getByRole("searchbox", { name: "筛选本页" });
  fireEvent.change(search, { target: { value: "王明" } });
  expect(within(table).getAllByRole("row")).toHaveLength(3);
  fireEvent.click(within(table).getByRole("button", { name: /查看详情.*李华/ }));
  expect(within(table).getByRole("region", { name: "本次查询详情" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "显示列" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "负责人" }));
  expect(within(table).queryByRole("columnheader", { name: "负责人" })).toBeNull();
  expect(within(table).getByText("本页没有匹配的记录")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(document.activeElement).toBe(search);
  expect(within(table).getAllByRole("row")).toHaveLength(6);
  expect(getPage).toHaveBeenCalledOnce();
});

it("uses only the matching receipt's formats for explicit and process tables", async () => {
  mockPage();
  const tool: ToolCallView = {
    toolCallId: "t",
    toolName: "example",
    status: "completed",
    outcome: "confirmed",
    argsSummary: "{}",
    output: "{}",
    dataRef: "r1",
    uiHint: {
      view: "table",
      pinned: true,
      columns: [{ key: "duration", label: "duration" }],
      columnFormats: { duration: "workMinutes" },
    },
  };
  const block = card(
    'root = Card("工作量", null, [], null, null, [tbl])\ntbl = DataTable([{key:"duration",label:"工时"}], null, "r1", 20)',
  );
  const view = render(
    createElement(TurnTools.Provider, { value: [{ ...tool, dataRef: "other" }] }, block),
  );
  expect(await screen.findByText("7200")).toBeTruthy();
  view.rerender(createElement(TurnTools.Provider, { value: [tool] }, block));
  expect(await screen.findByText("15")).toBeTruthy();
  view.rerender(createElement(PinnedToolOutputCard, { tool, onAction: vi.fn() }));
  expect(await screen.findByText("15")).toBeTruthy();
  expect(screen.getByText("工时（天）")).toBeTruthy();
  for (const [format, text] of [
    [{ type: "duration", minutesPerWorkday: 360 }, "20 人天"],
    [{ type: "duration" }, "7200 分钟"],
  ] as const) {
    view.rerender(
      createElement(PinnedToolOutputCard, {
        tool: {
          ...tool,
          uiHint: { ...tool.uiHint, view: "table", columnFormats: { duration: format } },
        },
        onAction: vi.fn(),
      }),
    );
    expect(await screen.findByText(text)).toBeTruthy();
  }
});

it("renders standalone Person with initials by default and ignores invalid logins or non-https URLs", async () => {
  const defaultView = render(
    card(
      [
        'root = Card("团队", null, [], null, null, [a, b, tbl])',
        'a = Person("王明", "alice")',
        'b = Person("李华", "../other")',
        'tbl = DataTable([{key:"duration",label:"视频时长"},{key:"name",label:"名称"}], [{duration:7200,name:"someone 中文"}], null, 5)',
      ].join("\n"),
    ),
  );
  expect(await screen.findByText("王明")).toBeTruthy();
  expect(screen.getByText("李华")).toBeTruthy();
  expect(defaultView.container.querySelectorAll("img")).toHaveLength(0);
  expect(screen.getByText("7200")).toBeTruthy();
  expect(screen.getByText("someone 中文")).toBeTruthy();

  defaultView.rerender(
    createElement(
      AvatarUrlResolverContext.Provider,
      { value: testAvatarResolver },
      card(
        [
          'root = Card("团队", null, [], null, null, [a, b])',
          'a = Person("王明", "alice")',
          'b = Person("李华", "../other")',
        ].join("\n"),
      ),
    ),
  );
  expect(defaultView.container.querySelectorAll("img")).toHaveLength(1);

  defaultView.rerender(
    createElement(
      AvatarUrlResolverContext.Provider,
      { value: () => "javascript:alert(1)" },
      card('root = Card("团队", null, [], null, null, [a])\na = Person("王明", "alice")'),
    ),
  );
  expect(defaultView.container.querySelectorAll("img")).toHaveLength(0);
});
