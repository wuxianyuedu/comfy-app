// WorkflowNode 筛选行为：filteredList 用 useMemo 后仍随 sourceFilter/modelFilter 正确变化（ISSUE #5204）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithFlow } from "../../../../tests/helpers/react-flow";
import WorkflowNode from "./WorkflowNode";
import { defaultData } from "~/lib/project-canvas/canvas-types";
import type { WorkflowNodeProps } from "./WorkflowNode";

afterEach(cleanup);

vi.mock("~/trpc/vanilla", () => {
  const pending = <T,>() =>
    // never-resolve 桩：挂载期请求保持 pending，筛选行为不依赖其结果
    // oxlint-disable-next-line typescript/no-empty-function -- never-resolve pending 桩
    new Promise<T>(() => {});
  return {
    vanillaApi: {
      workflow: { list: { query: vi.fn(() => pending()) } },
      workflowModel: { list: { query: vi.fn(() => pending()) } },
    },
  };
});

const list = [
  { id: "w-local-a", name: "本机甲", sourcePath: "/x", modelTags: ["flux"] },
  { id: "w-local-b", name: "本机乙", sourcePath: "/y", modelTags: ["sdxl"] },
  { id: "w-online", name: "在线丙", sourcePath: null, modelTags: ["flux"] },
];

function props(overrides: Partial<WorkflowNodeProps> = {}): WorkflowNodeProps {
  return {
    id: "n1",
    data: { ...defaultData("workflow"), workflowId: "" },
    workflowIO: null,
    workflowIOLoading: false,
    workflowList: list,
    onFormChange: vi.fn(),
    onGenerate: vi.fn(),
    onModesChange: vi.fn(),
    onPatch: vi.fn(),
    onSeedModeChange: vi.fn(),
    onSelectWorkflow: vi.fn(),
    onSourceFilterChange: vi.fn(),
    ...overrides,
  };
}

/** 浮层里的选项文案。按 `role=option` 取而不是全文 `getByText`：每个选项
 *  还挂着 `<Hint>`，聚焦 / 悬停时提示浮层里也会出现同一个名字。 */
function optionTexts(): Array<string> {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return screen.getAllByRole("option").map((element) => element.textContent ?? "");
}

describe("WorkflowNode filteredList（useMemo 后行为不变）", () => {
  it("sourceFilter=local 只显示本机工作流，all 显示全部", async () => {
    renderWithFlow(<WorkflowNode {...props()} />);
    await userEvent.click(screen.getByRole("button", { name: /选择工作流/ }));
    expect(optionTexts().some((text) => text.includes("本机甲"))).toBe(true);
    expect(optionTexts().some((text) => text.includes("在线丙"))).toBe(true);
  });

  it("sourceFilter=local 与 modelFilter=flux 组合过滤正确", async () => {
    renderWithFlow(<WorkflowNode {...props({ sourceFilter: "local", modelFilter: "flux" })} />);
    await userEvent.click(screen.getByRole("button", { name: /选择工作流/ }));
    expect(optionTexts().some((text) => text.includes("本机甲"))).toBe(true);
    expect(optionTexts().some((text) => text.includes("本机乙"))).toBe(false);
    expect(optionTexts().some((text) => text.includes("在线丙"))).toBe(false);
  });
});
