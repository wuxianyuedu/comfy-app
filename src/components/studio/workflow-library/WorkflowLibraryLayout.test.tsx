/**
 * 工作流库左右分栏的**窄屏适配**回归（「小屏幕看不到最右侧的内容」）：① 详情面板
 * 是弹性项，缺 `min-w-0` 时 min-width:auto 使它不肯窄于内容，整行超出窗口、右侧连
 * 头部按钮被 `overflow-hidden` 裁掉；② 头部按钮组此前 `shrink-0` 且外层不换行，面板一窄就被挤出去。这里同时锁住两者。
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { stripComments } from "../../../../tests/helpers/strip-comments";
import type { WorkflowRow } from "./workflow-library-config";
import type { MetaEditorController } from "./hooks/use-workflow-library-detail";
import { DetailHeader, WorkflowIdentityMeta } from "./sections/DetailHeader";
import { DETAIL_TABS } from "./workflow-library-detail-config";

import { normalizeControlFlow } from "../../../../tests/helpers/source-shape";

afterEach(cleanup);

/**
 * 取出含 `needle` 的那个 JSX 开标签原文。
 * 属性顺序由 oxlint `perfectionist/sort-jsx-props` 机械排序，这里钉的是
 * 「同一标签上有这些属性 / 这串类名」，与先后无关（判据钉语义不钉行形状）。
 */
function tagContaining(src: string, needle: string): string {
  const at = src.indexOf(needle);
  expect(at, `源码里找不到 ${needle}`).toBeGreaterThan(-1);
  return src.slice(src.lastIndexOf("<", at), src.indexOf(">", at) + 1);
}

const meta: MetaEditorController = {
  modes: ["T2I"],
  defaultMode: "T2I",
  modelTags: [],
  allModelTags: [],
  busy: false,
  patchModes: () => Promise.resolve(),
  patchModelTags: () => Promise.resolve(null),
  patchSeedMode: () => Promise.resolve(),
  patchParamMap: () => Promise.resolve(),
};

/** 详情头部要的是一整行 `WorkflowRow`（不是「几字段就够」的窄接口），
 *  夹具因此按真实行形状构造 —— 原先的 `as unknown as WorkflowRow` 是把
 *  「形状对不对」这项检查换成了一次断言，字段改名不会红（ISSUE #1460）。 */
function headerRow(over: Partial<WorkflowRow> = {}): WorkflowRow {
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

function renderHeader(
  args: {
    devTimeout?: { currentMs: number | null; patch: (ms: number) => Promise<void> };
    enabled?: boolean;
    modes?: Array<string>;
    source?: "disk" | "official" | "cloud";
  } = {},
) {
  const row = headerRow({ source: args.source ?? "disk" });
  if (args.modes !== undefined) {
    row.modes = args.modes;
  }
  const onUpdateJson = vi.fn();
  const onConvertOfficial = vi.fn();
  const patchDevTimeout = vi.fn(() => Promise.resolve());
  render(
    <DetailHeader
      busyConvertOfficial={false}
      busyDownload={false}
      busyExport={false}
      busyPublish={false}
      busyResync={false}
      busyToggleEnabled={false}
      busyUpdateJson={false}
      /* 与详情 hook 同一判据（磁盘行才能另存为官方版）：本文件只测头部
         渲染对 canConvertOfficial 的响应，判据本身在 hook 侧。 */
      canConvertOfficial={row.source === "disk"}
      canExportLocal={row.source === "cloud" || row.source === "official"}
      canPublish={row.source === "disk"}
      canResync={false}
      devTimeout={
        args.devTimeout === undefined
          ? undefined
          : { currentMs: args.devTimeout.currentMs, patch: patchDevTimeout }
      }
      enabled={args.enabled ?? true}
      isTechnical={false}
      meta={meta}
      missing={false}
      onConvertOfficial={onConvertOfficial}
      onDelete={vi.fn()}
      onDownload={vi.fn()}
      onEdit={vi.fn()}
      onExportForLocalEdit={vi.fn()}
      onOpenDownloadDir={vi.fn()}
      onPublish={vi.fn()}
      onResync={vi.fn()}
      onTest={vi.fn()}
      onToggleEnabled={vi.fn()}
      onUpdateJson={onUpdateJson}
      showUpdateJson={row.source === "cloud" || row.source === "official"}
      usable
      workflow={row}
    />,
  );
  return { onConvertOfficial, onUpdateJson, patchDevTimeout };
}

describe("详情头部：文件名 / 修改时间 / 标识（#5895）", () => {
  it("磁盘行在详情显示文件名、修改时间与短标识", () => {
    const mtimeSec = Math.floor(new Date("2026-11-25T17:19:00").getTime() / 1000);
    render(
      <WorkflowIdentityMeta
        workflow={headerRow({
          id: "951cps1234567890",
          sourcePath: "D:/Comfy-Desktop/workflows/同名工作流.json",
          diskMtimeSec: mtimeSec,
        })}
      />,
    );
    const metaElement = screen.getByTestId("workflow-identity-meta");
    expect(metaElement.textContent).toContain("同名工作流.json");
    expect(metaElement.textContent).toContain("修改于 2026-11-25 17:19:00");
    expect(metaElement.textContent).toContain("标识 951cps12");
  });

  it("在线行没有磁盘来源时仍给稳定 id，不整行消失", () => {
    render(<WorkflowIdentityMeta workflow={headerRow({ id: "off1234567890abcd" })} />);
    expect(screen.getByText(/标识 off12345/)).toBeInTheDocument();
  });
});

describe("详情头部：窄屏不丢按钮", () => {
  it("标题区与按钮组同排且都允许换行，换行后按钮组仍靠右", () => {
    renderHeader();
    const row = screen.getByTestId("detail-header-row");
    /* 整行可换行：装不下时按钮组整组落到第二行，而不是溢出被裁。 */
    expect(row.className).toContain("flex-wrap");

    const actions = screen.getByTestId("detail-actions");
    /* 组内也能换行（窄到一行都放不下时按钮分多行，仍然全都点得到）。 */
    expect(actions.className).toContain("flex-wrap");
    /* `ml-auto`：独占第二行时靠右，不被父级 `justify-between` 推到左边。 */
    expect(actions.className).toContain("ml-auto");
    /* 按钮不许被压扁 —— 让位的是标题区，不是按钮。 */
    expect(actions.className).not.toContain("shrink-0");
  });

  it("标题区有可读下限（压缩压力交给它，标题截断而不是把按钮挤出去）", () => {
    renderHeader();
    expect(screen.getByTestId("detail-title-block").className).toContain("min-w-45");
  });

  it("操作层级（#5058）：编辑是唯一实心主按钮，删除隔离在分隔线之后的行尾", () => {
    renderHeader();
    /* 主操作：编辑走实心品牌色（Button 的 default 实心档），不再与
     *  其余描边次级按钮同权重。 */
    const edit = screen.getByRole("button", { name: "编辑" });
    expect(edit.className).toContain("bg-primary");

    /* 危险隔离：分隔线之后只剩「删除」一个动作，且它排在行尾。 */
    const actions = screen.getByTestId("detail-actions");
    const divider = actions.querySelector("span[aria-hidden='true']");
    if (divider === null) {
      throw new Error("危险隔离分隔线未渲染");
    }
    const children = [...actions.children];
    const afterDivider = children.slice(children.indexOf(divider) + 1);
    expect(afterDivider).toHaveLength(1);
    expect(afterDivider[0]?.textContent).toContain("删除");
  });
});

describe("详情头部：在线工作流的「更新」入口（#4377）", () => {
  it("云端工作流显示「更新」按钮，点击打开更新弹窗", () => {
    const { onUpdateJson } = renderHeader({ source: "cloud" });
    fireEvent.click(screen.getByRole("button", { name: "更新" }));
    expect(onUpdateJson).toHaveBeenCalledTimes(1);
  });

  it("磁盘工作流不显示「更新」按钮（磁盘走「同步」）", () => {
    renderHeader({ source: "disk" });
    expect(screen.queryByRole("button", { name: "更新" })).toBeNull();
  });
});

describe("详情头部：磁盘工作流存为快照（#5394 / #5634 / #5664）", () => {
  it("两颗快照按钮同形命名、紧挨着；点击各触发对应回调", () => {
    const { onConvertOfficial } = renderHeader({ source: "disk" });
    const official = screen.getByRole("button", { name: "存为官方版" });
    const online = screen.getByRole("button", { name: "存为在线版" });
    fireEvent.click(official);
    expect(onConvertOfficial).toHaveBeenCalledTimes(1);
    /* 命名同形（存为 X 版），位置紧挨：两者之间没有别的按钮。 */
    const all = [...screen.getByTestId("detail-actions").querySelectorAll("button")];
    expect(all.findIndex((button) => button === official) + 1).toBe(
      all.findIndex((button) => button === online),
    );
    /* 旧的两种形态与旧名都已移除。 */
    for (const old of ["转为官方", "推送到在线", "转为在线", "转为云端"]) {
      expect(screen.queryByRole("button", { name: old })).toBeNull();
    }
  });

  it("头部「对比」按钮已移除（与常驻对比页签重复，#5664）", () => {
    renderHeader({ source: "disk" });
    expect(screen.queryByRole("button", { name: "对比" })).toBeNull();
    const view = readFileSync(path.resolve(__dirname, "WorkflowLibraryDetailView.tsx"), "utf8");
    expect(view).not.toContain("onShowDiff");
    /* 对比页签仍常驻，是唯一入口。 */
    expect(DETAIL_TABS.some((tab) => tab.key === "diff")).toBe(true);
  });

  it("官方 / 云端行不渲染快照按钮", () => {
    renderHeader({ source: "official" });
    expect(screen.queryByRole("button", { name: "存为官方版" })).toBeNull();
    expect(screen.queryByRole("button", { name: "存为在线版" })).toBeNull();
  });

  it("存为进行中按钮禁用并显示「存为中」（防重复提交）", () => {
    const row = headerRow({ source: "disk" });
    render(
      <DetailHeader
        busyConvertOfficial
        busyDownload={false}
        busyExport={false}
        busyPublish={false}
        busyResync={false}
        busyToggleEnabled={false}
        busyUpdateJson={false}
        canConvertOfficial
        canExportLocal
        canPublish
        canResync={false}
        enabled
        isTechnical={false}
        meta={meta}
        missing={false}
        onConvertOfficial={vi.fn()}
        onDelete={vi.fn()}
        onDownload={vi.fn()}
        onEdit={vi.fn()}
        onExportForLocalEdit={vi.fn()}
        onOpenDownloadDir={vi.fn()}
        onPublish={vi.fn()}
        onResync={vi.fn()}
        onTest={vi.fn()}
        onToggleEnabled={vi.fn()}
        onUpdateJson={vi.fn()}
        showUpdateJson={false}
        usable
        workflow={row}
      />,
    );
    /* Spinner 自带「Loading」可访问文本，按钮名是「Loading 存为中」——
       按子串匹配文案本身，不钉死拼接顺序。 */
    expect(screen.getAllByRole("button", { name: /存为中/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /存为中/ })[0]).toBeDisabled();
  });
});

describe("详情头部：启用开关与导入画布下线（#5675 / #5676）", () => {
  it("「导入画布」按钮已移除，头部不再有该入口", () => {
    renderHeader({ source: "disk" });
    expect(screen.queryByRole("button", { name: "导入画布" })).toBeNull();
    const header = readFileSync(path.resolve(__dirname, "sections/DetailActions.tsx"), "utf8");
    expect(header).not.toContain("导入画布");
    expect(header).not.toContain("onUse");
  });

  it("启用开关默认开；停用态显示「已停用」徽标", () => {
    renderHeader({ source: "disk" });
    expect(screen.getByRole("switch", { name: /停用工作流/ }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.queryByText("已停用")).toBeNull();
    cleanup();

    renderHeader({ source: "disk", enabled: false });
    expect(screen.getByRole("switch", { name: /启用工作流/ }).getAttribute("aria-checked")).toBe(
      "false",
    );
    expect(screen.getByText("已停用")).toBeTruthy();
  });

  it("点击开关把目标态传给 onToggleEnabled", () => {
    const row = headerRow({ source: "disk" });
    const onToggleEnabled = vi.fn();
    render(
      <DetailHeader
        busyConvertOfficial={false}
        busyDownload={false}
        busyExport={false}
        busyPublish={false}
        busyResync={false}
        busyToggleEnabled={false}
        busyUpdateJson={false}
        canConvertOfficial={false}
        canExportLocal={false}
        canPublish={false}
        canResync={false}
        enabled
        isTechnical={false}
        meta={meta}
        missing={false}
        onConvertOfficial={vi.fn()}
        onDelete={vi.fn()}
        onDownload={vi.fn()}
        onEdit={vi.fn()}
        onExportForLocalEdit={vi.fn()}
        onOpenDownloadDir={vi.fn()}
        onPublish={vi.fn()}
        onResync={vi.fn()}
        onTest={vi.fn()}
        onToggleEnabled={onToggleEnabled}
        onUpdateJson={vi.fn()}
        showUpdateJson={false}
        usable
        workflow={row}
      />,
    );
    fireEvent.click(screen.getByRole("switch", { name: /停用工作流/ }));
    expect(onToggleEnabled).toHaveBeenCalledWith(false);
  });
});

describe("详情头部：执行日志入口已下沉到各页签", () => {
  const ROOT = path.resolve(__dirname);
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

  it("详情头部不再集中放置统一入口（入口分散到画布节点 / 工坊封装页签）", () => {
    expect(read("sections/DetailActions.tsx")).not.toContain("WorkflowRunLogButton");
  });

  it("画布节点页签有独立入口，且带 canvas-node 来源过滤", () => {
    /* 入口按钮随「画布」页签视图拆在 WorkflowPreviewUsePanel（全屏弹窗仍由
     * WorkflowCanvasNodePreview 挂载）—— 两处同属画布节点页签。 */
    const src = read("WorkflowPreviewUsePanel.tsx");
    expect(src).toContain("WorkflowRunLogButton");
    expect(src).toContain('source="canvas-node"');
  });

  /* 「工坊封装」页签与其 encapsulation-test 来源已删（#5345）：流程测试走
   * 「测试模型」视图的统一入口。 */
});

describe("左右分栏：详情面板能窄于内容最小宽度", () => {
  const ROOT = path.resolve(__dirname);
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

  it("分栏走 v4 字符串百分比（issue #981 回归），列表填满面板、详情可窄于内容", () => {
    const library = read("WorkflowLibrary.tsx");
    /* react-resizable-panels v4：数值 = 像素、字符串 = 百分比。#981 的 bug 正是
     * 写成数值（defaultSize={24} → 24px、maxSize={45} → 45px，列表被夹到 45px）。
     * 这里钉死两件事：① 三处尺寸都是字符串百分比；② 不再残留任何数值形式。
     * #5058：列表下限从 16% 提到 22%（16% 时列表 ~237px，名称截到读不了），
     * 起步 24% → 30%，长名在截断前尽量展开。 */
    const listPanel = tagContaining(library, 'defaultSize="30"');
    expect(listPanel.startsWith("<ResizablePanel")).toBe(true);
    expect(listPanel).toContain('minSize="22"');
    expect(listPanel).toContain('maxSize="45"');
    const detailPanel = tagContaining(library, 'defaultSize="70"');
    expect(detailPanel.startsWith("<ResizablePanel")).toBe(true);
    expect(detailPanel).toContain('minSize="40"');
    expect(library).not.toMatch(/defaultSize=\{\d+\}/);
    expect(library).not.toMatch(/(?:min|max)Size=\{\d+\}/);
    /* 详情面板仍可窄于内容最小宽度（小屏不裁右侧）。 */
    expect(library).toMatch(/min-w-0[^"]*overflow-hidden|overflow-hidden/);
    /* 列表根填满所属面板（宽度交给 ResizablePanel，不再钉死 w-80）。 */
    expect(read("WorkflowLibraryList.tsx")).toMatch(/w-full min-w-0 flex-col/);
  });

  it("拆分文件确实存在（防止上面的源码断言读到空内容而静默全绿）", () => {
    expect(existsSync(path.join(ROOT, "WorkflowLibrary.tsx"))).toBe(true);
    expect(existsSync(path.join(ROOT, "WorkflowLibraryList.tsx"))).toBe(true);
  });
});

describe("画布页签：画布铺到面板底部（ISSUE #596）", () => {
  const ROOT = path.resolve(__dirname);
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

  /* 用户口径：「全屏时下方有空白却不是画布」。根因是高度链条断了 + fitView
   * 下限由内容高度决定：容器只有固定下限、外层 `overflow-auto` 按内容收边，
   * 内容比视口矮时画布不铺满视口。这里锁三件事：容器不再钉死高度；三列之上
   * 真有背景板；背景板尺寸按「视口与内容取大」（纯函数另有精确用例）。 */

  it("画布容器吃满可用高度，不再被钉死在外层高度上", () => {
    const canvas = read("WorkflowLibraryCanvas.tsx");
    expect(canvas).toMatch(/bg-canvas relative h-full min-h-115/);
    /* 画布自己的底色要在画布这一层（面板底色深浅不同，没铺到就成了那条缝）。 */
    expect(canvas).not.toMatch(/bg-panel-deep relative h-full min-h-115/);
  });

  it("预览纵向吃满父级，中间不再有一层按内容收边的高度来源", () => {
    expect(read("WorkflowCanvasNodePreview.tsx")).toMatch(
      /flex h-full min-h-0 w-full flex-col items-center gap-3/,
    );
    /* 页签面板把高度传下去（缺 `h-full` 则整条链断在第一层）。 */
    expect(read("sections/DetailBody.tsx")).toMatch(/flex h-full min-h-105 flex-col/);
  });

  it("三列之上垫了一层背景板，且它的尺寸由视口与内容取大", () => {
    const flow = read("hooks/use-library-wire-flow.ts");
    expect(flow).toContain("LIB_NODE_BACKDROP");
    /* 背景板不可交互：它只是底，不能抢走卡片的点击 / 拖动 / 连线。 */
    expect(flow).toMatch(/selectable: false[\s\S]{0,80}draggable: false/);

    const graph = read("workflow-library-wire-graph.ts");
    /* 取大，缺一边都会退回空白：比视口矮（高度）或比三列窄（右列被挤出视野）。 */
    expect(graph).toMatch(/Math\.max\(content\.height,\s*clamp\(viewport\.height\)\)/);
    expect(graph).toMatch(/Math\.max\(content\.width,\s*clamp\(viewport\.width\)\)/);
  });
});

/* ISSUE #720 的四条用户口径，逐条钉在源码上（这几条都是「删掉 / 加回来」型回归，
 * 行为层用 RTL 很难表达：例如「页面上不再出现『手动落点』」是**没有**这件事）。
 * #5345 起「工坊封装」页签删除，第 1~3 条的承重面迁到「编辑对外参数」：
 * 徽标住卡片列（WorkflowParamCardColumn），模式切换住宿主卡片（LibraryHostCard）。 */
describe("编辑对外参数：模式可切换 / 必填可分 / 不再有手动落点", () => {
  const ROOT = path.resolve(__dirname);
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
  it("第 1 条：不再显示「手动 / 自动」落点（相关字段也一并删了）", () => {
    /* 落点现在**只**来自作者画的线（没有第二条来源），「手动落点」这句话已经
     *  没有区分能力，留着只会让用户以为还有别的落点来源。 */
    const column = `${read("WorkflowParamCardColumn.tsx")}\n${read("WorkflowParamCardColumnCards.tsx")}`;
    expect(column).not.toContain("手动落点");
    expect(read("LibraryHostCard.tsx")).not.toContain("手动落点");
    /* 状态派生的类型上也不再有这个字段（不是只把渲染删掉）。 */
    const status = readFileSync(
      path.resolve(__dirname, "../../../lib/workshop/workshop-encapsulation-status.ts"),
      "utf8",
    );
    expect(status).not.toMatch(/^\s*manual: boolean;/m);
  });

  it("第 2 条：每个口标出必填 / 可选（卡片头徽标，随模式契约）", () => {
    const column = `${read("WorkflowParamCardColumn.tsx")}\n${read("WorkflowParamCardColumnCards.tsx")}`;
    /* 必填 / 可选徽标走共享组件（ISSUE #4072）：模式契约编辑器与卡片列
       共用 `ContractRequiredBadge`，不各写一份胶囊类名。 */
    expect(column).toContain("<ContractRequiredBadge required={meta.required} />");
    /* 必填口缺件是缺件状态，红徽标一眼可见（#5345：原「未落点」口径迁来）。 */
    expect(column).toContain("未落点");
  });

  it("第 2 条复审（ISSUE #720）：没落点的可选口不再多挂一个同义徽标", () => {
    const column = `${read("WorkflowParamCardColumn.tsx")}\n${read("WorkflowParamCardColumnCards.tsx")}`;
    /* 用户口径：「可选-未落地 有些重复了，前面已经显示了可选标签」。
       「必填 / 可选」读的正是「没落点会不会挡住运行」，再挂一个同义徽标就是把
       同一份事实换个说法说第二遍。判据先去掉注释 —— 把「为什么删掉它」写进
       注释不该让计数停在原地（同 §16.2.4.12 的 P9 口径）。 */
    const code = stripComments(column);
    expect(code).not.toContain("可选 · 未落点");
    expect(code).not.toContain("必备 · 未落点");
    expect(code).not.toContain("已落点");
    /* 例外只留「必填口没落点」：那不是复述，是缺件状态。 */
    expect(column).toMatch(/meta\.required && !meta\.resolved/);
    expect(column).toContain("未落点");
  });

  it("第 3 条：模式在画布面板左上角可读可切（#5351：宿主卡片与 use 面板不再各挂一份）", () => {
    const body = read("sections/DetailBody.tsx");
    expect(body).toContain("SelectMenu");
    expect(body).toMatch(/meta\.modes\.length > 1/);
    /* 模式行在 canvas / use 两分支共享的包裹层里（共享实例契约，树必须一致）；
     * 宿主卡片与 use 面板上不得再有第二处切换。 */
    expect(read("LibraryHostCard.tsx")).not.toContain("SelectMenu");
    expect(read("WorkflowPreviewUsePanel.tsx")).not.toContain("SelectMenu");
  });

  it("第 4 条：首帧 fit 落地前画布不可见（不在错误缩放上画一帧）", () => {
    const canvas = read("WorkflowLibraryCanvas.tsx");
    /* 不再用 `<ReactFlow fitView>` 的「全部节点」口径（背景板会把缩放带偏）。 */
    expect(canvas).not.toMatch(/^\s*fitView$/m);
    /* #5658：未配置模式时只按宿主节点 fitView —— 调用带参，故不钉死空括号。 */
    expect(canvas).toContain("libraryFitViewOptions(hideSideColumns)");
    /* 首帧不画：`fitted` 之前画布不可见；fit 落地后显形。 */
    expect(canvas).toMatch(/fitted \? "" : "invisible"/);
    expect(canvas).toContain('data-fitted={fitted ? "true" : "false"}');
    /* 兜底路径必须在：fitView 不 resolve 时也要显形，不能永远看不见。 */
    expect(canvas).toMatch(/setTimeout\(markFitted,/);
  });
});

describe("页头：筛选菜单水平排列（ISSUE #716）", () => {
  const ROOT = path.resolve(__dirname);
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

  /* 用户口径：「上方筛选菜单应该是水平布局」。窄窗口里三个下拉若用组内
   * `flex-wrap` 会各自折行、叠成竖列（「管理模型」已移到页头右侧动作组，不在筛选组内）。
   * 判据两条：① 组内 `flex-nowrap`；② 每项 `shrink-0`（不许压成两行小字，规范 03 §3.8.1）。 */

  it("筛选组不换行，组内每项不收缩", () => {
    const filters = read("WorkflowLibraryFilters.tsx");

    /* 组容器：一行到底。 */
    expect(tagContaining(filters, 'data-testid="workflow-library-filter-row"')).toContain(
      "flex flex-nowrap items-center gap-2",
    );
    expect(filters).not.toMatch(/flex flex-wrap items-center gap-2/);

    /* 触发按钮：宽度跟内容走，且不许被压。 */
    expect(filters).toContain("min-w-28 shrink-0");
  });

  it("页头把筛选包成一组并交给整行换行，动作组不许被压", () => {
    const header = read("WorkflowLibraryHeader.tsx");
    const filters = read("WorkflowLibraryFilters.tsx");

    /* 根容器换行：排不下时整组落到第二行，而不是把某个下拉挤变形。 */
    expect(header).toMatch(/flex flex-wrap items-center gap-x-3 gap-y-2/);
    /* 筛选是一组：组内不换行（组之间才换行）。 */
    expect(tagContaining(header, 'data-testid="workflow-library-header-filters"')).toContain(
      "flex shrink-0 flex-nowrap",
    );
    /* 动作组不许被压（规范 03 §3.8.1）。 */
    expect(header).toMatch(/ml-auto flex shrink-0 flex-wrap items-center gap-2/);

    /* #6152：四个无可见文字的 combobox 都要报出自己的用途，
     * 否则读屏只念「按钮」、语音控制按名字点不到。 */
    expect(filters).toContain('aria-label="按来源筛选工作流"');
    expect(filters).toContain('aria-label="按任务类型筛选工作流"');
    expect(filters).toContain('aria-label="按模型筛选工作流"');
    expect(header).toContain('aria-label="工作流排序方式"');

    /* 屏名不再有可见标题（ISSUE #1847 / #1693）：顶栏与页签常驻写着「工作流库」，
     * 屏内再写一遍是同一个名字出现两次。名字仍从注册表取（`pageHeaderTitle`），
     * 且退到 `sr-only` —— 不占视觉空间，但读屏仍能按 `h1` 跳转。 */
    expect(header).toContain('<h1 className="sr-only">');
    expect(header).toContain('pageHeaderTitle("workflows")');
    expect(header).not.toContain("u-title-page");
  });
});

/* 局部内容加载不许用「整列 / 整屏」加载界面（用户实测：打开工作流库时出现一张
 * 全屏「加载工作流编辑器…」，而这只是部分区域在加载）。两处成因：① 画布编辑器
 * 是模态却常驻渲染，`dynamic()` 一渲染就下载；② 详情面板共用实例此前无论哪个
 * 页签都渲染（`hidden` 只藏不卸载）。判据钉在源码：编辑器挂在 `editingId` 之后，
 * 常驻实例挂在 `canvasMounted` 之后。 */
describe("局部加载不许用整列加载界面", () => {
  const ROOT = path.resolve(__dirname);
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

  it("画布编辑器只在真的打开时才挂载（分块不再随工作流库一起下）", () => {
    const library = read("WorkflowLibrary.tsx");
    /* 按需形态：挂载点被 `c.editingId !== null && (` 收住（`<WorkflowCanvasEditor` 紧跟在
     *  这个条件表达式之后）。 */
    expect(library).toMatch(/\{c\.editingId !== null && \(\s*<WorkflowCanvasEditor/);
    /* 常驻形态的回归：`<WorkflowCanvasEditor …>` 不出现在**任何**条件之外
     *  —— 逐个匹配点都必须在 `editingId !== null &&` 里。取反的写法是把条件那一段剥掉
     *  再看还剩不剩裸的 `<WorkflowCanvasEditor`。 */
    expect(
      library.replaceAll(/\{c\.editingId !== null && \(\s*<WorkflowCanvasEditor/g, "<GATED"),
    ).not.toMatch(/<WorkflowCanvasEditor\s+workflowId=/);
    /* 编辑器自身仍带 `open` 契约（组件 API 不变）。 */
    expect(library).toMatch(/<WorkflowCanvasEditor[\s\S]{0,180}\bopen\b/);
  });

  it("详情面板的画布常驻实例首次访问画布页签之前不渲染", () => {
    const view = read("WorkflowLibraryDetailView.tsx");
    /* 常驻实例套在 `canvasMounted &&` 里，而不是只有 `hidden`。 */
    expect(view).toMatch(/\{canvasMounted && \(/);
    expect(view).toMatch(/hidden=\{activeTab !== "canvas" && activeTab !== "use"\}/);
  });

  it("`canvasMounted` 由 controller 给，且停在画布页签或访问过画布时为真", () => {
    /* 读源断言钉的是**结构**（字段在 controller 上、记录点在切页签那条路上），
     * 不是括号形态：先过归一化，oxlint `curly` 补 `{}` 不改变这条判据的结论。 */
    const hook = normalizeControlFlow(
      read("hooks/use-workflow-library-detail.ts") +
        read("hooks/use-workflow-library-detail-parts.ts"),
      "detail.ts",
    );
    /* 契约：controller 上有这个字段。 */
    expect(hook).toMatch(/canvasMounted: boolean;/);
    /* 判据收在纯函数里（ISSUE #4406：停在画布页签换工作流也必须挂载，见其单测）。 */
    expect(hook).toMatch(
      /canvasMounted: resolveCanvasMounted\(activeTab, canvasVisitedFor, workflow\?\.id \?\? null\)/,
    );
    /* 纯函数本体：当前是画布页签 OR 本工作流访问过，两者或起来。 */
    expect(hook).toMatch(/export function resolveCanvasMounted\(/);
    expect(hook).toMatch(/const isCanvasTab = activeTab === "canvas" \|\| activeTab === "use";/);
    expect(hook).toMatch(/return isCanvasTab \|\| canvasVisitedFor === workflowId;/);
    /* 记录点只在切页签那一条路径上（不是 effect 里 setState）。 */
    expect(hook).toMatch(
      /if \(isCanvasTab\(tab\) && workflow\) setCanvasVisitedFor\(workflow\.id\)/,
    );
  });
});

describe("详情头部：「全部模式」浮层收起（ISSUE #4468）", () => {
  /** 触发器带 Hint 的 accessibleName：aria-label 是「点击查看全部」那句。 */
  const trigger = () => screen.getByRole("button", { name: /点击查看全部/ });
  /** 浮层里第二个模式的行（modeLabel 或原始码，取其一）。 */
  const secondModeRow = () => screen.queryByText(/图像编辑|I2I/);

  it("多模式点徽标展开全部模式；Escape 收起", async () => {
    const user = userEvent.setup();
    renderHeader({ modes: ["T2I", "I2I"] });

    await user.click(trigger());
    expect(secondModeRow()).not.toBeNull();

    await user.keyboard("{Escape}");
    expect(secondModeRow()).toBeNull();
  });

  it("点击浮层外部收起（此前只能再点一次徽标，浮层一直悬着挡内容）", async () => {
    const user = userEvent.setup();
    renderHeader({ modes: ["T2I", "I2I"] });

    await user.click(trigger());
    expect(secondModeRow()).not.toBeNull();

    await user.click(document.body);
    expect(secondModeRow()).toBeNull();
  });

  it("再点一次徽标仍可收起（原有路径保留）", async () => {
    const user = userEvent.setup();
    renderHeader({ modes: ["T2I", "I2I"] });

    await user.click(trigger());
    expect(secondModeRow()).not.toBeNull();
    await user.click(trigger());
    expect(secondModeRow()).toBeNull();
  });

  it("单模式徽标禁用，不展开浮层", async () => {
    const user = userEvent.setup();
    renderHeader({ modes: ["T2I"] });

    /* 单模式时 Hint 的名是「文生图（T2I）」，不是「点击查看全部」。 */
    await user.click(screen.getByRole("button", { name: "文生图（T2I）" }));
    expect(secondModeRow()).toBeNull();
  });
});

describe("加载态占位的可访问名可区分（ISSUE #4516）", () => {
  const ROOT = path.resolve(__dirname);
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

  /* #4511 给右栏加骨架时沿用了列表骨架的 aria-label：首载时两块占位同屏同名，
   * 读屏会听到两遍「正在加载工作流」、或把两者当同一块区域。两处名必须可区分
   * （列表 = 「正在加载工作流列表」，右栏 = 「正在加载工作流详情」）。 */
  it("列表骨架与右栏详情骨架的 aria-label 不同名", () => {
    /* 列表骨架随 #6471 抽到 WorkflowListStates.tsx，断言随之指向骨架真正所在处。 */
    expect(read("WorkflowListStates.tsx")).toContain('aria-label="正在加载工作流列表"');
    expect(read("WorkflowLibrary.tsx")).toContain('aria-label="正在加载工作流详情"');
    /* 旧的共用名不许再以「整串 aria-label」的形态回来（新名是它的前缀扩展，
     * 这里按带收尾引号的整串比对，不会误伤新名）。 */
    expect(read("WorkflowListStates.tsx")).not.toContain('aria-label="正在加载工作流"');
    expect(read("WorkflowLibrary.tsx")).not.toContain('aria-label="正在加载工作流"');
  });
});

describe("详情头部：开发版本机覆盖超时（ISSUE #5386）", () => {
  it("正式版（无 devTimeout）不渲染超时覆盖入口", () => {
    renderHeader();
    expect(screen.queryByTestId("dev-timeout-chip")).toBeNull();
  });

  it("开发版显示当前值；提交分钟数走整列写回通道（不另造 DB 列）", async () => {
    const { patchDevTimeout } = renderHeader({
      devTimeout: { currentMs: 900_000, patch: () => Promise.resolve() },
    });
    const chip = screen.getByTestId("dev-timeout-chip");
    expect(chip.textContent).toContain("15min");

    await userEvent.click(chip);
    const input = screen.getByLabelText("超时（分钟）");
    await userEvent.clear(input);
    await userEvent.type(input, "7");
    await userEvent.click(screen.getByRole("button", { name: "保存本机覆盖" }));
    expect(patchDevTimeout).toHaveBeenCalledWith(420_000);
  });
});

describe("详情头部：测试入口（#6358）", () => {
  it("每条工作流都有「测试」按钮，点击上抛 onTest", () => {
    const row = headerRow({ source: "disk" });
    const onTest = vi.fn();
    render(
      <DetailHeader
        busyConvertOfficial={false}
        busyDownload={false}
        busyExport={false}
        busyPublish={false}
        busyResync={false}
        busyToggleEnabled={false}
        busyUpdateJson={false}
        canConvertOfficial={false}
        canExportLocal={false}
        canPublish={false}
        canResync={false}
        enabled
        isTechnical={false}
        meta={meta}
        missing={false}
        onConvertOfficial={vi.fn()}
        onDelete={vi.fn()}
        onDownload={vi.fn()}
        onEdit={vi.fn()}
        onExportForLocalEdit={vi.fn()}
        onOpenDownloadDir={vi.fn()}
        onPublish={vi.fn()}
        onResync={vi.fn()}
        onTest={onTest}
        onToggleEnabled={vi.fn()}
        onUpdateJson={vi.fn()}
        showUpdateJson={false}
        usable
        workflow={row}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "测试" }));
    expect(onTest).toHaveBeenCalledTimes(1);
  });

  it("测试按钮不因状态置灰：跳不过去的理由要说在页面上，不是把按钮变灰", () => {
    /* 诉求原文「如果不能跳转要说明原因」（#6358）—— 置灰的按钮一句话都不说。
       判据读源码：`测试` 那一枚不许带 disabled。 */
    const header = readFileSync(path.resolve(__dirname, "sections/DetailActions.tsx"), "utf8");
    const at = header.indexOf('label="测试"');
    expect(at).toBeGreaterThan(-1);
    const tag = header.slice(header.lastIndexOf("<ActionButton", at), at);
    expect(tag).not.toContain("disabled");
  });

  it("详情视图把「测试」接成「请求打开测试模型并选中本条」", () => {
    const src = readFileSync(path.resolve(__dirname, "WorkflowLibraryDetailView.tsx"), "utf8");
    expect(src).toContain("requestModelTestOpen(workflow.id");
    expect(src).toContain("onTest={testTarget}");
  });
});
