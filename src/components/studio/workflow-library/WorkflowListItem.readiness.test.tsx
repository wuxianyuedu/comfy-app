// 列表行就绪徽标：绿 ✓ 要「对外参数已配置」且「模型已配置」两条件同时成立；
// 模型没挂标签时给 ！，悬停提示说清缺的是模型；两类都缺时一起列出来。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { TooltipProvider } from "~/components/ui/tooltip";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { WorkflowLibraryList } from "./WorkflowLibraryList";
import type { WorkflowRow } from "./workflow-library-config";

const modeContractsStub = vi.hoisted(() => ({ contracts: [] as Array<ModeContract> }));

vi.mock("~/components/workshop/mode-contract/hooks/use-mode-contracts", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory34(modeContractsStub),
);

beforeEach(() => {
  localStorage.clear();
  modeContractsStub.contracts = [];
});

afterEach(cleanup);

/** T2I 模式必备口全部有落点的 IO + 落点（对外参数 ready 的夹具）。 */
function readyT2i(): Partial<WorkflowRow> {
  return {
    taskType: "T2I",
    defaultMode: "T2I",
    workflowIO: {
      "1::text": { direction: "input", kind: "widget", nodeId: "1", name: "text", type: "STRING" },
      "2::text": {
        direction: "input",
        kind: "widget",
        nodeId: "2",
        name: "negative",
        type: "STRING",
      },
      "3::width": { direction: "input", kind: "widget", nodeId: "3", name: "width", type: "INT" },
      "3::height": { direction: "input", kind: "widget", nodeId: "3", name: "height", type: "INT" },
    },
    paramMap: {
      source: {
        "mode:T2I": {
          prompt: "1::text",
          negative: "2::text",
          "size-width": "3::width",
          "size-height": "3::height",
        },
      },
    },
  };
}

function row(over: Partial<WorkflowRow> = {}): WorkflowRow {
  return {
    id: "wf-1",
    name: "演示工作流",
    taskType: "t2i",
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    ...over,
  };
}

function renderList(workflows: Array<WorkflowRow>) {
  return render(
    <TooltipProvider delay={0}>
      <WorkflowLibraryList
        onSearchChange={() => undefined}
        onSelect={() => undefined}
        search=""
        workflows={workflows}
      />
    </TooltipProvider>,
  );
}

describe("列表行就绪徽标（模型未配置不给 ✓）", () => {
  it("对外参数已配置但没挂模型标签 ⇒ ！，悬停提示缺的是模型", async () => {
    renderList([row({ name: "video_pika_h3_flex_fl2va", ...readyT2i(), modelTags: [] })]);

    expect(screen.queryByText("✓")).toBeNull();
    const user = userEvent.setup();
    await user.hover(screen.getByText("！"));
    const tip = await screen.findByText(/模型未配置/);
    expect(tip).toHaveTextContent("未挂模型标签");
    expect(tip).not.toHaveTextContent("对外参数未配置");
  });

  it("对外参数与模型都配好 ⇒ ✓，悬停提示说两项都配好了", async () => {
    renderList([row({ name: "image_z_image_int8_t2i", ...readyT2i(), modelTags: ["z-image"] })]);

    /* 不再出现整句「对外参数已配置 / 未配置」——它曾与名称争夺同一行宽度。 */
    expect(screen.queryByText("对外参数未配置")).toBeNull();
    expect(screen.queryByText("对外参数已配置")).toBeNull();

    const user = userEvent.setup();
    await user.hover(screen.getByText("✓"));
    const tip = await screen.findByText(/对外参数已配置/);
    expect(tip).toHaveTextContent("模型已配置");
    expect(tip).toHaveTextContent("z-image");
  });

  it("两类都缺 ⇒ 悬停提示把两类缺口一起列出来", async () => {
    renderList([row({ name: "两样都缺的工作流", taskType: "T2I", modelTags: [] })]);

    const user = userEvent.setup();
    await user.hover(screen.getByText("！"));
    const tip = await screen.findByText(/对外参数未配置/);
    expect(tip).toHaveTextContent("模型未配置");
  });
});
