/**
 * 渲染期派生计算记忆化守卫（ISSUE #5225 B 档）：35 条广谱扫描里真正属于
 * 「渲染期裸算」的条目已按文件收进 useMemo / useCallback，3 处与 C 档重叠的
 * O(n²) `includes` 同时换成 Set。这里钉住写法，防止后来者顺手改回裸算。
 *
 * 另有一批扫描命中实际不是渲染期裸算（事件回调 / 纯函数 / 普通 DOM 后处理 /
 * 已在 useMemo 内的纯函数），它们不进本守卫，理由写在 PR 描述里。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function source(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

/** 断言 `const <name> = useMemo(` / `React.useMemo(` 形态出现。 */
function expectMemo(src: string, names: Array<string>): void {
  for (const name of names) {
    expect(src, `${name} 必须记忆化`).toMatch(
      new RegExp(`const ${name}(?::[^=]+)? = (?:React\\.)?useMemo\\(`),
    );
  }
}

describe("ISSUE #5225 B 档：渲染期派生计算记忆化", () => {
  it("设置面板：供应商读数与分组导航走 useMemo", () => {
    expectMemo(source("src/app/(main)/settings/components/LlmRemoteSection.tsx"), [
      "providerStats",
    ]);
    expectMemo(source("src/app/(main)/settings/components/AppearanceSectionParts.tsx"), [
      "groups",
      "visibleGroups",
    ]);
    expectMemo(source("src/components/settings/SettingsShell.tsx"), [
      "groupSections",
      "itemsByGroup",
    ]);
  });

  it("画布锚点与端口：filter 派生走 useMemo 或 useCallback", () => {
    expectMemo(source("src/components/studio/canvas/FlowNodeCollapsedAnchors.tsx"), [
      "rawByName",
      "connectedInputs",
      "connectedOutputs",
    ]);
    expectMemo(source("src/components/studio/canvas/SubgraphCollapsedAnchors.tsx"), [
      "wiredInputs",
      "wiredOutputs",
    ]);
    const pinRows = source("src/components/studio/canvas/FlowNodePinRows.tsx");
    expect(pinRows).toMatch(/const toneOf = useCallback\(/);
  });

  it("工坊计数：逐镜头 filter 派生走 useMemo，无 O(n²) includes", () => {
    expectMemo(source("src/components/workshop/VideoStudio.tsx"), ["doneCount", "pending"]);
    // 逐镜头计数派生搬进 `useShotStudioCounts`（`ShotStudio` 函数长度棘轮要求的拆分）；
    // 判据跟着落点走，仍然钉住 `busyCount` / `doneCount` / `pending` 必须记忆化。
    expectMemo(source("src/components/workshop/hooks/use-shot-studio-actions.ts"), [
      "busyCount",
      "doneCount",
      "pending",
    ]);
    expectMemo(source("src/components/workshop/ShotFilmStrip.tsx"), [
      "doneCount",
      "failedCount",
      "reviewedCount",
    ]);
    expectMemo(source("src/components/workshop/WorkshopHeader.tsx"), [
      "pendingRows",
      "pendingLabels",
    ]);
    /* #5772 起模型树的分组 / 搜索 / 排序整块搬进 `AdapterNav`（视图那边只留
     * `availableModes`）：判据跟着落点搬，别让它盯着一份已经不存在的派生值。 */
    expectMemo(source("src/components/workshop/ModelAdaptersViewParts-2.tsx"), ["availableModes"]);
    expectMemo(source("src/components/workshop/model-adapters/use-adapter-nav-model.ts"), [
      "groups",
      "filteredCandidates",
    ]);
    /* 分镜规划那一屏的出图入口统一收到「镜头生图」页签了（#5528），那颗「批量生成
     * (idleCount)」按钮连同它逐镜头 filter 的派生一起退役 —— 这里改判**它不许再回来**：
     * 逐镜头 filter 的裸算一旦重回这一屏，就是这条守卫当初要拦的那一形。 */
    const planner = source("src/components/workshop/StoryboardPlanner.tsx");
    expect(planner).not.toMatch(/shots\.filter\(/);
    expect(planner).not.toMatch(/idleCount/);
  });

  it("C 档重叠的三处 includes 换成 Set 查表", () => {
    const shotStudio = source("src/components/workshop/ShotStudio.tsx");
    const shotStudioParts = source("src/components/workshop/ShotStudioParts.tsx");
    const shotStudioHelpers = source("src/components/workshop/shot-studio-helpers.ts");
    expect(shotStudioHelpers).toContain("const wanted = new Set(ids)");
    expect(shotStudioParts).toContain("charactersById(characters, shot.characterIds)");
    expect(shotStudio).not.toContain("characters.filter((c) => shot.characterIds.includes(c.id))");
    expect(shotStudioParts).not.toContain(
      "characters.filter((c) => shot.characterIds.includes(c.id))",
    );

    const shotRow = source("src/components/workshop/StoryboardPlanner.parts.tsx");
    expect(shotRow).toContain("const characterIds = new Set(shot.characterIds)");
    expect(shotRow).not.toContain(
      "characters.filter((character) => shot.characterIds.includes(character.id))",
    );

    const shell = source("src/components/settings/SettingsShell.tsx");
    expect(shell).toContain("new Set(group.sections)");
    expect(shell).not.toContain("group.sections.includes(item.id)");
  });

  it("G 档：常量词表与 props 数组直接传，不在渲染期浅拷贝", () => {
    const dialog = source("src/app/(main)/settings/components/ProviderModelDialog.tsx");
    for (const expr of ["REMOTE_MODEL_KINDS", "LLM_API_FORMATS", "mediaOptions"]) {
      expect(dialog, `${expr} 不再浅拷贝`).toContain(`options={${expr}}`);
      expect(dialog, `${expr} 不许再展开`).not.toContain(`options={[...${expr}]}`);
    }

    const filters = source("src/components/studio/workflow-library/WorkflowLibraryFilters.tsx");
    for (const expr of ["SOURCE_OPTIONS", "TYPE_OPTIONS"]) {
      expect(filters, `${expr} 不再浅拷贝`).toContain(`options={${expr}}`);
      expect(filters, `${expr} 不许再展开`).not.toContain(`options={[...${expr}]}`);
    }

    const hostCard = source("src/components/studio/workflow-library/LibraryHostCard.tsx");
    expect(hostCard).toContain("inputs={inputs}");
    expect(hostCard).toContain("outputs={outputs}");
    expect(hostCard).not.toContain("inputs={[...inputs]}");
    expect(hostCard).not.toContain("outputs={[...outputs]}");

    const shotRow = source("src/components/workshop/StoryboardPlanner.parts.tsx");
    expect(shotRow).toContain("options={SHOT_TYPES}");
    expect(shotRow).not.toContain("options={[...SHOT_TYPES]}");
  });

  it("G 档：SelectMenu / WorkflowNodeOutputsRow 的 options 接受 readonly 词表", () => {
    const selectMenu = source("src/components/ui/select-menu.tsx");
    expect(selectMenu.match(/options: ReadonlyArray<string>;/g)).toHaveLength(2);
    expect(selectMenu).not.toContain("options: Array<string>;");

    const parts = source("src/components/studio/workflow-form/WorkflowNodeParts.tsx");
    expect(parts).toContain("inputs: ReadonlyArray<WorkflowIOEntry & { ioKey: string }>;");
    expect(parts).toContain("outputs: ReadonlyArray<WorkflowIOEntry & { ioKey: string }>;");
    expect(parts).toContain("ioLabel(output, [...inputs, ...outputs])");
  });

  it("G 档：搜索结果排序按 catalog 引用缓存", () => {
    const modal = source(
      "src/components/studio/workflow-library/reference-loader/ReferenceLoaderPresetModal.tsx",
    );
    expect(modal).toContain("}, [searchQ.data?.catalog]);");
    expect(modal).not.toContain("}, [searchQ.data]);");
  });

  it("其余渲染期派生（核心壳 / 弹窗 / 调试条 / 表单）走 useMemo", () => {
    expectMemo(source("src/components/studio/shell/AppShell.tsx"), ["iframeTabs"]);
    expectMemo(source("src/components/studio/VideoQueueModal.tsx"), ["runningCount"]);
    expectMemo(source("src/components/studio/debug/DebugChainFooter.tsx"), [
      "canvasModules",
      "nodeModules",
    ]);
    expectMemo(source("src/components/studio/workflow-form/DimensionControlParts.tsx"), ["live"]);
    expectMemo(
      source("src/components/studio/workflow-library/CustomNodesSettings/NodePreviewCard.tsx"),
      ["inputs", "outputs", "typed", "widgets"],
    );
    expectMemo(source("src/components/studio/workflow-form/VideoControl.tsx"), [
      "entries",
      "sections",
      "summary",
    ]);
  });
});
