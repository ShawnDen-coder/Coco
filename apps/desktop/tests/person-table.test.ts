// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { OpenUIBlock } from "../renderer/genui/OpenUIBlock";
import { orpc } from "../renderer/lib/orpc";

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

it("renders an existing OpenUI snapshot with WOA identities without touching raw rows", async () => {
  mockPage();
  const original = structuredClone(rows);
  render(
    card(
      'root = Card("任务", null, [], null, null, [tbl])\n' +
        `tbl = DataTable(${JSON.stringify(columns)}, null, "r1", 20)`,
    ),
  );
  const table = await screen.findByRole("table");
  await within(table).findByText("7200");
  const cells = within(table).getAllByRole("cell");
  expect(cells[0]?.textContent).toContain("王明");
  expect(cells[0]?.textContent).toContain("李华");
  expect(cells[2]?.textContent).toBe("—");
  expect(table.textContent).not.toContain("HumanUser");
  const images = Array.from(table.querySelectorAll("img"));
  expect(images.map((img) => img.src)).toEqual(
    ["alice", "bob", "alice"].map((login) => `https://dayu.woa.com/avatars/${login}/profile.jpg`),
  );
  const [first] = images;
  if (!first) throw new Error("Missing WOA avatar");
  fireEvent.error(first);
  expect(cells[0]?.querySelectorAll("img")).toHaveLength(1);
  expect(cells[0]?.textContent).toContain("王明");
  expect(rows).toEqual(original);
});

it("renders standalone Person without accepting image URLs or guessing from ordinary strings", async () => {
  const { container } = render(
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
  expect(container.querySelectorAll("img")).toHaveLength(1);
  expect(screen.getByText("7200")).toBeTruthy();
  expect(screen.getByText("someone 中文")).toBeTruthy();
});
