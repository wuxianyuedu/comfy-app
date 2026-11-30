// 源文件页签切换工作流不能触发 React Hooks 顺序错误（ISSUE #4406 第 2 条）。
//
// react18-json-view 的 JsonNode 按节点值类型**条件式**调 useState：primitive 分支
// 两个、object/array 分支零个。若切换工作流时复用同一个 JsonViewer 实例，内部
// useState(_src) 会把一棵结构不同的树塞进同一批 JsonNode 位置，节点类型一变就
// 撞上 React「change in the order of Hooks」。契约因此钉在源码：source 页签的
// LazyJsonViewer 必须带 key={workflow.id}，换工作流整棵重建（与画布预览
// key={workflow.id} 同一策略）。

import { readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { WorkflowRow } from "../workflow-library-config";
import { DetailBody } from "./DetailBody";

const ROOT = path.resolve(__dirname);
const body = () => readFileSync(path.join(ROOT, "DetailBody.tsx"), "utf8");

describe("DetailBody 源文件页签", () => {
  it("LazyJsonViewer 带 key={workflow.id}，切工作流时重建 JSON 树实例", () => {
    const src = body();
    const block = /<LazyJsonViewer[\s\S]*?\/>/.exec(src);
    expect(block).not.toBeNull();
    expect(block?.[0]).toMatch(/key=\{workflow\.id\}/);
  });

  it("画布预览同样按工作流重建，策略一致", () => {
    expect(body()).toMatch(/<LazyWorkflowCanvasNodePreview[\s\S]*?key=\{workflow\.id\}/);
  });
});

/* 「工坊封装」页签已删（#5345）：流程测试走「测试模型」视图的统一入口；
 * 必填 / 可选与落点状态并入「编辑对外参数」的卡片列。删掉的东西不许以
 * 死代码 / 幽灵文案的形式留在本文件里。 */
describe("DetailBody 页签面（#5345）", () => {
  it("不再有 params 分支与工坊封装面板引用", () => {
    const src = body();
    expect(src).not.toContain("WorkshopEncapsulationPanel");
    expect(src).not.toContain('tab === "params"');
  });

  it("「在编辑器中打开」只保留详情头部那颗（同一 onEdit）：预览行的重复按钮与描述整行删除", () => {
    const src = body();
    expect(src).not.toContain("在编辑器中打开");
    expect(src).not.toContain("画布样式预览");
    expect(src).not.toContain("Maximize2");
  });
});

/** 详情主体渲染夹具：按真实行形状构造（同 WorkflowLibraryLayout 的 headerRow，
 *  不用 `as unknown as` 把形状检查换成一次断言）。 */
function row(over: Partial<WorkflowRow> = {}): WorkflowRow {
  return {
    id: "wf-1",
    name: "image_z_image_int8_t2i",
    taskType: "T2I",
    source: "disk",
    origin: "disk",
    modes: ["T2I"],
    defaultMode: "T2I",
    modelTags: [],
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    paramMap: null,
    sourcePath: null,
    diskDirty: false,
    diskMissing: false,
    diskMtimeSec: null,
    sourceMtimeSec: null,
    diskRenamed: false,
    diskRenamedTo: null,
    ...over,
  };
}

function renderBody(isLoading: boolean) {
  return render(
    <DetailBody
      activeMode="T2I"
      isLoading={isLoading}
      paramMap={{}}
      sourceData={null}
      tab="source"
      usable
      workflow={row()}
      workflowIO={null}
    />,
  );
}

/* 详情查询在飞期间页签内容区必须有加载态（ISSUE #4592）：此前 isLoading 时
 * return null，detailFull 跑 4s+ 的那段时间看起来像死机。现在给局部加载态：
 * spinner 只占内容区，头部与页签条照常显示。 */
describe("DetailBody 加载态（ISSUE #4592）", () => {
  afterEach(() => {
    cleanup();
  });

  it("详情数据未排空（isLoading）时显示局部加载文案，不渲染页签内容", () => {
    renderBody(true);
    expect(screen.getByText("加载工作流详情…")).not.toBeNull();
    expect(screen.queryByText("暂无源文件数据")).toBeNull();
  });

  it("数据落定后加载态退场、页签内容上屏", () => {
    renderBody(false);
    expect(screen.getByText("暂无源文件数据")).not.toBeNull();
    expect(screen.queryByText("加载工作流详情…")).toBeNull();
  });

  it("加载态复用 TabContentLoading（不另起一套局部加载界面）", () => {
    const src = body();
    expect(src).toMatch(/if \(isLoading\) \{\s*return <TabContentLoading/);
    expect(src).not.toMatch(/if \(isLoading\) \{\s*return null/);
  });
});
