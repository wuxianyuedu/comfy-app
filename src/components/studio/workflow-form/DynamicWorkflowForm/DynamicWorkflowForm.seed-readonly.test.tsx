/** 「编辑对外参数」页签的宿主卡片整表单禁用：seed 行那颗「控件后行为」chip
 * 曾是行内唯一还能点出浮层、还能落库的控件 —— 与整卡只读相悖。现在表单级
 * `disabled` 经 `SeedModeFormDisabledContext` 落到端口行 / widget 行两条路径。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { DynamicWorkflowForm } from "./index";
import type { WorkflowIOMap } from "../../workflow/workflow-io.ts";

afterEach(cleanup);

/** 宿主卡片 seed 端口行的形状（param + INT，走 WirePortRows 的数值分支）。 */
const SEED_IO: WorkflowIOMap = {
  "9::param::seed": {
    direction: "input",
    kind: "param",
    nodeId: "9",
    name: "seed",
    label: "seed",
    type: "INT",
  },
};

function renderForm(disabled: boolean) {
  render(
    <DynamicWorkflowForm
      compact
      disabled={disabled}
      io={SEED_IO}
      onChange={vi.fn()}
      onSeedModeChange={vi.fn()}
      seedModes={{ "9::param::seed": "random" }}
      values={{}}
    />,
  );
}

describe("DynamicWorkflowForm · seed「控件后行为」只读态", () => {
  it("表单未禁用：仍是能点出浮层的按钮", () => {
    renderForm(false);
    expect(screen.getByRole("button", { name: "随机值" })).toBeInTheDocument();
  });

  it("表单禁用（编辑对外参数的宿主卡片）：chip 只读，不再是按钮", () => {
    renderForm(true);
    expect(screen.getByText("随机值")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "随机值" })).toBeNull();
  });
});
