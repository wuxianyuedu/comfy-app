// 左侧列表的三态区分（规范 11.2 行为测试）：用户反馈的核心是「加载没拿到
// 数据」与「真的没有工作流」长得一模一样——这里锁住两者不再可混淆。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { WorkflowLibraryList } from "./WorkflowLibraryList";
import { TooltipProvider } from "~/components/ui/tooltip";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import type { PendingRow, WorkflowRow } from "./workflow-library-config";

/* 列表行的封装状态读「模式契约生效注册表」（本机覆盖优先，ISSUE #4113）。
 * 这里用可变桩代替真查询，逐格写入要模拟的覆盖。 */
const modeContractsStub = vi.hoisted(() => ({ contracts: [] as Array<ModeContract> }));

vi.mock("~/components/workshop/mode-contract/hooks/use-mode-contracts", () => ({
  useModeContracts: () => modeContractsStub,
}));

afterEach(cleanup);

beforeEach(() => {
  /* 视图页签选择会写 localStorage（#6551 的未载入页签也走同一存储键）；逐例清干净，
   * 否则点过「未载入」的读法会串到后面的树用例行。 */
  localStorage.clear();
  modeContractsStub.contracts = [];
});

function row(over: Partial<WorkflowRow> = {}): WorkflowRow {
  return {
    id: "wf-1",
    name: "演示工作流",
    taskType: "t2i",
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    ...over,
  };
}

function renderList(props: Partial<Parameters<typeof WorkflowLibraryList>[0]>) {
  /* `Hint` 的浮层要 `TooltipProvider`（应用里挂在根布局上）；`delay={0}` 让
   * 悬停断言不必干等。 */
  return render(
    <TooltipProvider delay={0}>
      <WorkflowLibraryList
        onSearchChange={() => undefined}
        onSelect={() => undefined}
        search=""
        workflows={[]}
        {...props}
      />
    </TooltipProvider>,
  );
}

describe("WorkflowLibraryList 三态区分", () => {
  it("仍在加载：列表呈骨架行，不冒充「未找到匹配的工作流」（ISSUE #4073：转圈交给右侧详情区）", () => {
    renderList({ loading: true });

    /* 加载态收成骨架行（aria 标签念「正在加载工作流列表」——与右栏详情骨架
     * 的「正在加载工作流详情」可区分，ISSUE #4516），不再用带转圈的
     * 整块加载界面占住列表列。 */
    expect(screen.getByLabelText("正在加载工作流列表")).toBeInTheDocument();
    expect(screen.queryByText("未找到匹配的工作流")).toBeNull();
    expect(screen.queryByText("还没有工作流")).toBeNull();
  });

  it("加载超时：给出可重试出口与日志面板指引，不假装是空库", () => {
    renderList({ stalled: true, onRefresh: vi.fn() });

    expect(screen.getByText("工作流列表还没返回")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
    expect(screen.getByText(/日志面板/)).toBeInTheDocument();
  });

  it("确实没有工作流：空态说明下一步，并给可点的「导入工作流」（#6104）", () => {
    const onImport = vi.fn();
    renderList({ onImport });

    expect(screen.getByText("还没有工作流")).toBeInTheDocument();
    expect(screen.getByText(/导入 JSON|配置本地工作流目录/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "导入工作流" }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it("搜索无结果：空态改为「未找到匹配的工作流」，并给可点的「清空搜索」（#6104）", () => {
    const onSearchChange = vi.fn();
    renderList({ onSearchChange, search: "不存在的名字" });

    expect(screen.getByText("未找到匹配的工作流")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "清空搜索条件" }));
    expect(onSearchChange).toHaveBeenCalledWith("");
  });

  it("有数据时不渲染任何空态", () => {
    renderList({ workflows: [row()] });

    expect(screen.getAllByText("演示工作流")[0]).toBeInTheDocument();
    expect(screen.queryByText("还没有工作流")).toBeNull();
    expect(screen.queryByText("正在加载工作流…")).toBeNull();
  });
});

// 未载入的本地工作流（#6551）：做成顶端独立页签，与最近使用/收藏同级；载入动作仍只挂
// 右侧按钮（整行不可点，沿用既有约定）。「全部」页签不再内联这块。
describe("未载入页签（#6551）", () => {
  const pending: PendingRow = {
    id: "pending-1",
    name: "分镜剧照洗图_Qwen-Edit-2511",
    sourcePath: "D:/Comfy-Desktop/workflows/story.json",
  };

  function openPendingTab() {
    fireEvent.click(screen.getByRole("radio", { name: /未载入/ }));
  }

  it("顶部出现「未载入 N」页签，与最近使用/收藏同级", () => {
    renderList({ workflows: [row()], pendingRows: [pending] });
    expect(screen.getByRole("radio", { name: /未载入 1/ })).toBeInTheDocument();
  });

  it("「全部」页签不再内联未载入块", () => {
    renderList({ workflows: [row()], pendingRows: [pending] });
    expect(screen.queryByText(/未载入的磁盘工作流（1）/)).toBeNull();
  });

  it("切到未载入页签：列出未载入项，点击整行（名称）不载入", () => {
    const onLoadPending = vi.fn();
    renderList({ pendingRows: [pending], onLoadPending });
    openPendingTab();

    expect(screen.getByText(/未载入的磁盘工作流（1）/)).toBeInTheDocument();
    fireEvent.click(screen.getByText(pending.name));
    expect(onLoadPending).not.toHaveBeenCalled();
  });

  it("未载入页签里点右侧「载入」按钮才载入该行", () => {
    const onLoadPending = vi.fn();
    renderList({ pendingRows: [pending], onLoadPending });
    openPendingTab();

    fireEvent.click(screen.getByRole("button", { name: "载入" }));
    expect(onLoadPending).toHaveBeenCalledTimes(1);
    expect(onLoadPending).toHaveBeenCalledWith(pending);
  });

  it("未载入页签里载入中：按钮禁用并改文案", () => {
    const onLoadPending = vi.fn();
    renderList({
      pendingRows: [pending],
      onLoadPending,
      pendingLoading: { [pending.id]: true },
    });
    openPendingTab();

    const button = screen.getByRole("button", { name: /载入中/ });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onLoadPending).not.toHaveBeenCalled();
  });

  it("无未载入项时切过去给空态文案", () => {
    renderList({ workflows: [row()], pendingRows: [] });
    openPendingTab();
    expect(screen.getByText(/没有未载入的磁盘工作流/)).toBeInTheDocument();
  });
});

// 列表头那两枚「数据存放位置」徽标各带一行简述（#5686）：徽标只答「存在哪儿」，
// 这一行答「里面是什么」—— 每个落点里的工作流按用途分堆后的条数，用户据此
// 判断该往哪边找，不必先扫一遍整棵树。
describe("列表头：两个落点各带一行「里面是什么」的简述", () => {
  it("数据库那行数库里全部（磁盘导入 + 云端 + 官方），磁盘那行数未导入的 pending", () => {
    renderList({
      workflows: [
        row({
          id: "d1",
          name: "磁盘一",
          taskType: "T2I",
          source: "disk",
          sourcePath: "D:/w/a.json",
        }),
        row({
          id: "d2",
          name: "磁盘二",
          taskType: "T2I",
          source: "disk",
          sourcePath: "D:/w/b.json",
        }),
        row({ id: "c1", name: "云端一", taskType: "T2V", source: "cloud", origin: "cloud" }),
        row({ id: "o1", name: "官方一", taskType: "T2V", source: "official", origin: "official" }),
      ],
      pendingRows: [{ id: "pending-a", name: "未导入一", sourcePath: "D:/w/x.json" }],
    });

    /* 数据库 = 库里全部 4 条；磁盘 = 目录里 2 个磁盘来源 + 1 个未导入 = 3 个。 */
    expect(screen.getAllByText("数据库").length).toBeGreaterThan(0);
    expect(screen.getAllByText("磁盘").length).toBeGreaterThan(0);
    expect(screen.getByText("共 4 个")).toBeInTheDocument();
    expect(screen.getByText("共 3 个")).toBeInTheDocument();
  });

  it("一个都没有时那一行说「暂无工作流」，不悬空", () => {
    renderList({ workflows: [] });

    expect(screen.getAllByText("暂无工作流")).toHaveLength(2);
  });
});

// 整片列表侧栏是拖入 JSON 的投放区 —— 拖动中要有「松开即可」的提示，
// 读取失败也要在这片区域给出可见原因（否则用户只会觉得「拖了没反应」）。
describe("列表侧栏的拖入导入提示", () => {
  it("拖动中：显示投放提示", () => {
    renderList({ dragActive: true });

    expect(screen.getByText("松开即可读取该工作流 JSON")).toBeInTheDocument();
  });

  it("文件读取失败：把原因显示在列表上", () => {
    renderList({ fileErr: "JSON 解析失败：不是合法的工作流 JSON" });

    expect(screen.getByText(/JSON 解析失败：不是合法的工作流 JSON/)).toBeInTheDocument();
  });
});

// 列表项的空间预算（ISSUE #716 / #5058）：名称 + 徽标必须排在一行，且每个徽标都
// 对应用户要看的那个事实。名称过长会撑破行、徽标被侧栏 `overflow-hidden` 裁掉。
// 判据两条：① 名称吃行内剩余宽度（flex-1 + min-w-0 + truncate，徽标 shrink-0
// 不被压、也不被挤出）；② 对外参数只留 1 字状态标记，完整口径在 `title` 里。
describe("列表项：名称占满剩余宽 + 对外参数精简显示", () => {
  const longName = "22WorkflowsI2VSVI2_fastfidelityCAIoV88";

  it("名称吃行内剩余宽度并截断，不会把右侧徽标挤出侧栏", async () => {
    const user = userEvent.setup();
    renderList({ workflows: [row({ name: longName })] });

    const name = screen.getByText(longName);
    expect(name.className).toContain("truncate");
    expect(name.className).toContain("flex-1");
    expect(name.className).toContain("min-w-0");
    /* 原生 title= 撤干净：完整名称走 <Hint>，悬停出完整名。 */
    expect(name).not.toHaveAttribute("title");
    await user.hover(name);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeInTheDocument();
    });
    expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe(longName);
  });

  it("对外参数收成一枚 1 字标记，完整说明在悬停提示里", async () => {
    renderList({
      workflows: [
        row({
          name: "image_z_image_int8_t2i",
          /* T2I 模式的必备口全部有落点 = ready。两样都要：IO 给候选端口，
             paramMap 给作者画的线 —— 只给 IO 是「有候选没落点」，仍是未配置。 */
          taskType: "T2I",
          defaultMode: "T2I",
          workflowIO: {
            "1::text": {
              direction: "input",
              kind: "widget",
              nodeId: "1",
              name: "text",
              type: "STRING",
            },
            "2::text": {
              direction: "input",
              kind: "widget",
              nodeId: "2",
              name: "negative",
              type: "STRING",
            },
            "3::width": {
              direction: "input",
              kind: "widget",
              nodeId: "3",
              name: "width",
              type: "INT",
            },
            "3::height": {
              direction: "input",
              kind: "widget",
              nodeId: "3",
              name: "height",
              type: "INT",
            },
          },
          /* 按 `WorkflowParamMap` 的真实三层形状构造 —— 断言不再需要放宽类型：
             声明的就是这个形状，夹具写得出就编译得过。 */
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
        }),
      ],
    });

    /* 不再出现整句「对外参数已配置 / 未配置」——它曾与名称争夺同一行宽度。 */
    expect(screen.queryByText("对外参数未配置")).toBeNull();
    expect(screen.queryByText("对外参数已配置")).toBeNull();

    /* 标记本身带得动信息：✅ 表示配好了，悬停说明里给出口径。 */
    const mark = screen.getByText("✓");
    expect(mark).toBeInTheDocument();
    const user = userEvent.setup();
    await user.hover(mark);
    expect(await screen.findByText(/对外参数已配置/)).toBeInTheDocument();
  });

  it("没配对外参数时标记是 ！，悬停说明说清缺哪些口", async () => {
    renderList({
      workflows: [row({ name: "image_SenseNova-U1.5_edit", taskType: "T2I" })],
    });

    const mark = screen.getByText("！");
    expect(mark).toBeInTheDocument();
    const user = userEvent.setup();
    await user.hover(mark);
    expect(await screen.findByText(/对外参数未配置/)).toBeInTheDocument();
  });

  it("列表行徽标按本机契约覆盖列缺口，不回落内置 6 口（ISSUE #4113）", async () => {
    /* 用户把文生图契约改成 4 口（必备 = 提示词 + 尺寸）后，列表行的缺口
     * 清单必须跟着这份覆盖走——不再列出未加入契约的角色 LoRA / LoRA 强度。 */
    modeContractsStub.contracts = [
      {
        mode: "T2I",
        inputs: ["prompt", "negative", "size", "seed"],
        required: ["prompt", "size"],
      },
    ];
    renderList({
      workflows: [row({ name: "image_z_image_int8_t2i", taskType: "T2I", defaultMode: "T2I" })],
    });

    const mark = screen.getByText("！");
    const user = userEvent.setup();
    await user.hover(mark);
    const tip = await screen.findByText(/对外参数未配置/);
    expect(tip).toHaveTextContent("种子");
    expect(tip).not.toHaveTextContent("角色 LoRA");
    expect(tip).not.toHaveTextContent("LoRA 强度");
  });

  it("不可执行的工作流仍显示「无可执行内容」（这条是闸门，不是元信息）", () => {
    renderList({
      workflows: [row({ name: "坏掉的", hasRaw: false })],
    });

    expect(screen.getByText("无可执行内容")).toBeInTheDocument();
  });
});

describe("列表行的 icon-only 按钮有可访问名（#6152）", () => {
  it("置顶按钮按工作流名报出「置顶 / 取消置顶」，不是只有「按钮」", () => {
    renderList({ workflows: [row({ name: "演示工作流" })] });
    expect(screen.getByRole("button", { name: "置顶 演示工作流" })).toBeInTheDocument();
  });
});

/* #4464：列表查询硬失败（服务 500 等）是第四态 —— 不能落进「还没有工作流」
 * 的空态（像是工作流全没了），要给失败原因与重试入口。 */
describe("WorkflowLibraryList 查询失败态（#4464）", () => {
  it("列表为空且查询失败：显示「加载失败」+ 重试按钮，不显示「还没有工作流」", () => {
    const onRefresh = vi.fn();
    renderList({ loadError: "服务暂时不可用（500）", onRefresh });

    expect(screen.getByText("工作流列表加载失败")).toBeInTheDocument();
    expect(screen.getByText(/服务暂时不可用/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
    expect(screen.queryByText("还没有工作流")).toBeNull();
  });

  it("点击重试触发 onRefresh", () => {
    const onRefresh = vi.fn();
    renderList({ loadError: "服务暂时不可用（500）", onRefresh });

    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("查询失败但列表里还有数据（后台刷新失败）：照常显示数据行", () => {
    renderList({ loadError: "服务暂时不可用（500）", workflows: [row()], onRefresh: vi.fn() });

    expect(screen.getAllByText("演示工作流")[0]).toBeInTheDocument();
    expect(screen.queryByText("工作流列表加载失败")).toBeNull();
  });

  it("#5739 文件拖入错误使用 alert 实时播报", () => {
    renderList({ fileErr: "JSON 解析失败", workflows: [row()] });
    expect(screen.getByRole("alert")).toHaveTextContent("JSON 解析失败");
  });
});

/* #4667：列表行只单行显示——参考图挂载徽标与模型标签不再上列表（前者意义
 * 不大，后者挤行），单行保留基本信息 = 名称 + 类型 + 状态徽标 + 来源。 */
describe("列表只单行显示（#4667）", () => {
  it("paramMap 里有挂载节点也不再显示「参考图挂载」徽标", () => {
    renderList({
      workflows: [row({ paramMap: { referenceLoaders: { mountNodeIds: ["45", "69"] } } })],
    });

    expect(screen.queryByText(/参考图挂载/)).toBeNull();
  });

  it("模型标签不再上列表行（完整信息在详情页）", () => {
    renderList({
      workflows: [row({ modelTags: ["特殊模型标签甲", "特殊模型标签乙"] })],
    });

    expect(screen.queryByText("特殊模型标签甲")).toBeNull();
    expect(screen.queryByText("特殊模型标签乙")).toBeNull();
  });

  it("按来源布局下叶子行不再重复类型徽标（#6467：分组标题已写「文生图」）", () => {
    renderList({ workflows: [row({ name: "image_z_image_int8_t2i", taskType: "T2I" })] });

    /* 树形化后「文生图」出现在二级分组标题上；此前叶子行又挂一枚类型徽标，
     * 是纯重复（#6467）。现在默认「按来源」布局下叶子行不再带这枚徽标。 */
    const leaf = screen
      .getAllByRole("treeitem")
      .find((el) => el.textContent.includes("image_z_image_int8_t2i"));
    expect(leaf?.textContent).not.toContain("文生图");
  });
});

/* #6467：分组标题已经说明的维度，叶子行不再重复徽标。默认「按来源」一级=来源、
 * 二级=用途，两枚都重复；「按用途」只重复用途（来源仍留）；「按模型」两枚都不重复。
 * 快捷区（置顶 / 收藏 / 最近使用）是平铺列表、不隶属分组页签，两枚都保留。 */
describe("叶子行按分组维度抑制重复徽标（#6467）", () => {
  /* 布局偏好写进 localStorage 并跨用例存活；本块会点选「按用途 / 按模型」，
   * 不逐条清掉就会污染后面的用例（它们默认按「按来源」布局断言二级分组行）。 */
  const LAYOUT_KEY = "comfyapp:workflow-library:tree-layout";
  beforeEach(() => {
    localStorage.removeItem(LAYOUT_KEY);
  });
  afterEach(() => {
    localStorage.removeItem(LAYOUT_KEY);
  });
  function leafOf(name: string): HTMLElement | undefined {
    return screen.getAllByRole("treeitem").find((el) => el.textContent.includes(name));
  }
  async function pickLayout(label: string): Promise<void> {
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: label }));
  }
  function diskT2i(): WorkflowRow {
    return row({
      id: "d1",
      name: "image_flux3_klein_t2i",
      taskType: "T2I",
      source: "disk",
      sourcePath: "D:/w/a.json",
    });
  }

  it("按来源：行内既不显示来源徽标、也不显示类型徽标", () => {
    renderList({ workflows: [diskT2i()] });

    const leaf = leafOf("image_flux3_klein_t2i");
    expect(leaf?.textContent).toContain("image_flux3_klein_t2i");
    expect(leaf?.textContent).not.toContain("磁盘");
    expect(leaf?.textContent).not.toContain("文生图");
  });

  it("按用途：类型徽标收掉，来源徽标仍保留", async () => {
    renderList({ workflows: [diskT2i()] });
    await pickLayout("按用途");

    const leaf = leafOf("image_flux3_klein_t2i");
    expect(leaf?.textContent).not.toContain("文生图");
    expect(leaf?.textContent).toContain("磁盘");
  });

  it("按模型：来源与类型两枚徽标都保留", async () => {
    renderList({ workflows: [diskT2i()] });
    await pickLayout("按模型");

    const leaf = leafOf("image_flux3_klein_t2i");
    expect(leaf?.textContent).toContain("磁盘");
    expect(leaf?.textContent).toContain("文生图");
  });
});

/* #6471：「最近使用 / 收藏」从内联混排改为独立视图页签（照测试模型 #6361/#6440）。
 * 页签是互斥**视图**：默认「全部」渲染分组树 + 置顶组，不再把最近使用 / 收藏叠进树里。 */
describe("工作流库视图页签：全部 / 最近使用 / 收藏（#6471）", () => {
  const VIEW_KEY = "comfyapp:workflow-library:tree-view";
  const FAV_KEY = "workflow-library-favorites:v1";
  const PIN_KEY = "workflow-library-pinned:v1";
  const REC_KEY = "workflow-library-recents:v1";
  const LAYOUT_KEY = "comfyapp:workflow-library:tree-layout";
  const MODE_KEY = "workflow-library-view-mode:v1";
  const KEYS = [VIEW_KEY, FAV_KEY, PIN_KEY, REC_KEY, LAYOUT_KEY, MODE_KEY];
  beforeEach(() => {
    for (const key of KEYS) {
      localStorage.removeItem(key);
    }
  });
  afterEach(() => {
    for (const key of KEYS) {
      localStorage.removeItem(key);
    }
  });
  const a = () => row({ id: "wf-a", name: "工作流甲" });
  const b = () => row({ id: "wf-b", name: "工作流乙" });
  async function pickView(label: string): Promise<void> {
    await userEvent.setup().click(screen.getByRole("radio", { name: new RegExp(`^${label}`) }));
  }

  it("默认「全部」：渲染分组树，不再内联「最近使用 / 收藏」平铺组", () => {
    localStorage.setItem(REC_KEY, JSON.stringify(["wf-a"]));
    localStorage.setItem(FAV_KEY, JSON.stringify(["wf-b"]));
    renderList({ workflows: [a(), b()] });

    expect(screen.getByRole("radio", { name: /^全部/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^最近使用/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^收藏/ })).toBeInTheDocument();
    expect(screen.getAllByRole("treeitem").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("最近使用", { exact: true })).toBeNull();
    expect(screen.queryByText("收藏", { exact: true })).toBeNull();
  });

  it("「全部」里置顶成组，且不在树里重复出现", () => {
    localStorage.setItem(PIN_KEY, JSON.stringify(["wf-a"]));
    renderList({ workflows: [a(), b()] });

    expect(screen.getByText("置顶", { exact: true })).toBeInTheDocument();
    const leafA = screen
      .getAllByRole("treeitem")
      .filter((el) => el.textContent.includes("工作流甲"));
    expect(leafA).toHaveLength(1);
  });

  it("切到「最近使用」：只平铺最近项、出现「清除最近使用」，树不再渲染", async () => {
    localStorage.setItem(REC_KEY, JSON.stringify(["wf-a"]));
    renderList({ workflows: [a(), b()] });
    await pickView("最近使用");

    expect(screen.getByText("最近使用", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("工作流甲")).toBeInTheDocument();
    expect(screen.queryByText("工作流乙")).toBeNull();
    expect(screen.getByRole("button", { name: "清除最近使用" })).toBeInTheDocument();
    expect(screen.queryByLabelText("工作流树")).toBeNull();
  });

  it("切到「收藏」：只平铺收藏项，无「清除最近使用」", async () => {
    localStorage.setItem(FAV_KEY, JSON.stringify(["wf-b"]));
    renderList({ workflows: [a(), b()] });
    await pickView("收藏");

    expect(screen.getByText("收藏", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("工作流乙")).toBeInTheDocument();
    expect(screen.queryByText("工作流甲")).toBeNull();
    expect(screen.queryByRole("button", { name: "清除最近使用" })).toBeNull();
  });

  it("页签计数：最近使用 / 收藏带条数，「全部」不带", () => {
    localStorage.setItem(REC_KEY, JSON.stringify(["wf-a"]));
    localStorage.setItem(FAV_KEY, JSON.stringify(["wf-a", "wf-b"]));
    renderList({ workflows: [a(), b()] });

    expect(screen.getByRole("radio", { name: /^全部/ }).textContent).toBe("全部");
    expect(screen.getByRole("radio", { name: /^最近使用/ }).textContent).toBe("最近使用 1");
    expect(screen.getByRole("radio", { name: /^收藏/ }).textContent).toBe("收藏 2");
  });

  it("视图选择写进 localStorage 并在重挂载后保持", async () => {
    localStorage.setItem(REC_KEY, JSON.stringify(["wf-a"]));
    renderList({ workflows: [a(), b()] });
    await pickView("最近使用");
    expect(localStorage.getItem(VIEW_KEY)).toBe("recent");

    cleanup();
    renderList({ workflows: [a(), b()] });
    expect(screen.getByText("最近使用", { exact: true })).toBeInTheDocument();
  });

  it("「最近使用」为空时给该页签的空态，不是全局空态", async () => {
    renderList({ workflows: [a(), b()] });
    await pickView("最近使用");
    expect(screen.getByText(/还没有最近使用的工作流/)).toBeInTheDocument();
  });
});

/* ISSUE #5622：分组下的工作流一多，滚下去就看不到分组名 —— 分组头吸顶，
 * 底色要跟侧栏一致（`bg-panel-deep`），否则滚过去的行会从标签下面透出来。 */
describe("分组头吸顶（ISSUE #5622）", () => {
  it("分组头是 sticky top-0，且带侧栏底", () => {
    renderList({ workflows: [row(), row({ id: "wf-2", name: "第二个工作流" })] });
    const trigger = document.querySelector('[data-slot="disclosure-trigger"]');
    expect(trigger).not.toBeNull();
    const cls = trigger?.className ?? "";
    expect(cls).toContain("sticky");
    expect(cls).toContain("top-0");
    expect(cls).toContain("bg-panel-deep");
  });

  it("工作流行不吸顶（只有分组头钉住）", () => {
    renderList({ workflows: [row()] });
    const item = screen
      .getAllByRole("treeitem")
      .find((el) => el.textContent.includes("演示工作流"));
    expect(item?.className).not.toContain("sticky");
  });
});

/* #6221：二级分组行此前是 `w-full` + `ml-2` —— 外边距不计入 `width:100%`，
 * 于是它的右边界比父容器多出 8px，行尾被推出可视区、滚动区多出一条横向滚动条。
 * 判据钉在「右移必须用 padding 表达」上：`w-full` 的行不许再带 `ml-*`。 */
describe("树形列表不横向溢出（#6221）", () => {
  /** 二级分组行 = 比一级多缩进一档的 disclosure-trigger。 */
  function branchRows(): Array<HTMLElement> {
    return [...document.querySelectorAll<HTMLElement>('[data-slot="disclosure-trigger"]')];
  }

  it("二级分组行用 padding 缩进，不带会撑宽的外边距", () => {
    renderList({ workflows: [row({ name: "image_minimax_h3_image_t2i", taskType: "T2I" })] });

    const second = branchRows().filter((el) => el.getAttribute("aria-level") === "2");
    expect(second.length).toBeGreaterThan(0);
    for (const el of second) {
      /* 这颗按钮是 `w-full`：任何 `ml-*` 都会让它比父容器宽，右侧内容因此被裁。 */
      expect(el.className).not.toMatch(/\bml-/);
      expect(el.className).toContain("pl-6");
    }
  });

  it("滚动区兜住横向溢出（行万一超宽，不出现横向滚动条）", () => {
    renderList({ workflows: [row()] });

    const scroll = document.querySelector(".overflow-y-auto");
    expect(scroll).not.toBeNull();
    expect(scroll?.className).toContain("overflow-x-hidden");
  });
});

/* #6221（第二处）：一级分组与二级分组的「这一组有几个」此前长得不一样 ——
 * 一级是浅底胶囊、二级是裸数字，字号还小一档；行的左右内距也各写一套
 * （一级 `px-2`、二级 `pr-1`），于是两级计数的右缘差 4px。层级差只该由
 * 缩进与字色字重承担，**计数的形态与行内距必须同形**。 */
describe("一级 / 二级分组行的计数与右侧落点同形（#6221）", () => {
  function branchRows() {
    return [...document.querySelectorAll<HTMLElement>('[data-slot="disclosure-trigger"]')];
  }
  /** 分组行里那颗「这一组有几个」的计数 = 行内最后一个 span 的文字。 */
  function countTextOf(el: HTMLElement) {
    return el.querySelector("span:last-of-type")?.textContent ?? "";
  }

  it("两级计数都是同一颗浅底胶囊（底色 / 内距 / 字号一致）", () => {
    renderList({ workflows: [row({ name: "image_minimax_h3_image_t2i", taskType: "T2I" })] });

    const rows = branchRows();
    const top = rows.filter((el) => el.getAttribute("aria-level") === "1");
    const second = rows.filter((el) => el.getAttribute("aria-level") === "2");
    expect(top.length).toBeGreaterThan(0);
    expect(second.length).toBeGreaterThan(0);

    /* 计数是行内**唯一**带 `tabular-nums` 的那颗 span（标记与标题都没有它）。 */
    for (const el of [...top, ...second]) {
      const count = [...el.querySelectorAll("span")].find((s) =>
        s.className.includes("tabular-nums"),
      );
      expect(countTextOf(el)).toMatch(/^\d+$/);
      expect(count?.className).toContain("rounded-full");
      /* 两级用同一档底 `bg-surface-2`（可带透明度后缀，但底 token 必须同一颗）。 */
      expect(count?.className).toMatch(/\bbg-surface-2(?<alpha>\/\d+)?\b/);
      expect(count?.className).toContain("px-1.5");
      expect(count?.className).toContain("text-2xs");
    }
  });

  it("两级行的左右内距同档（计数的右缘落在同一条线上）", () => {
    renderList({ workflows: [row()] });

    const rows = branchRows();
    const top = rows.find((el) => el.getAttribute("aria-level") === "1");
    const second = rows.find((el) => el.getAttribute("aria-level") === "2");
    /* 右内距走同一档 `px-2`（二级若要缩进只在左侧再加一档）。 */
    expect(top?.className).toContain("px-2");
    expect(second?.className).toContain("px-2");
    /* 右缘同档：二级不带自己的右内距（带了自己的值就不再是同一档 px-2）。 */
    expect(second?.className).not.toMatch(/\spr-\d/);
  });
});

describe("工作流树的层级可读性", () => {
  function classTokens(el: HTMLElement | undefined): Array<string> {
    return (el?.className ?? "").split(/\s+/).filter(Boolean);
  }

  function branchRows(): Array<HTMLElement> {
    return [...document.querySelectorAll<HTMLElement>('[data-slot="disclosure-trigger"]')];
  }

  function leafOf(name: string): HTMLElement | undefined {
    return screen.getAllByRole("treeitem").find((el) => el.textContent.includes(name));
  }

  it("展开态分组头保持侧栏底，不被 ghost 变体染成叶子卡片的 bg-subtle", () => {
    renderList({ workflows: [row()] });

    const branches = branchRows();
    expect(branches.length).toBeGreaterThan(0);
    for (const el of branches) {
      const tokens = classTokens(el);
      expect(tokens).toContain("aria-expanded:bg-panel-deep");
      expect(tokens).not.toContain("aria-expanded:bg-muted");
      expect(tokens).not.toContain("bg-subtle");
    }
  });

  it("叶子卡片按层级整张左移：三级 ml-9、二级 ml-6，且用 w-auto 防溢出", async () => {
    renderList({ workflows: [row({ name: "image_minimax_h3_image_t2i", taskType: "T2I" })] });

    const third = leafOf("image_minimax_h3_image_t2i");
    expect(third?.getAttribute("aria-level")).toBe("3");
    expect(classTokens(third)).toContain("ml-9");
    expect(classTokens(third)).toContain("w-auto");
    expect(classTokens(third)).not.toContain("w-full");
    expect(classTokens(third)).toContain("bg-subtle");

    await userEvent.setup().click(screen.getByRole("radio", { name: "按用途" }));
    const second = leafOf("image_minimax_h3_image_t2i");
    expect(second?.getAttribute("aria-level")).toBe("2");
    expect(classTokens(second)).toContain("ml-6");
    expect(classTokens(second)).toContain("w-auto");
    expect(classTokens(second)).not.toContain("w-full");
  });
});

describe("搜索清空钮（ISSUE #5058）", () => {
  it("有输入时出现清空钮，点击回调 onSearchChange(空串)", async () => {
    const onSearchChange = vi.fn();
    const user = userEvent.setup();
    renderList({ search: "minimax", onSearchChange });

    await user.click(screen.getByRole("button", { name: "清空搜索" }));
    expect(onSearchChange).toHaveBeenCalledWith("");
  });

  it("无输入时不显示清空钮", () => {
    renderList({ search: "" });

    expect(screen.queryByRole("button", { name: "清空搜索" })).not.toBeInTheDocument();
  });
});

describe("列表项保持单行，文件名 / 修改时间 / 标识移到详情（#5895 / #6562）", () => {
  it("同名工作流的列表行不显示文件名 / 修改时间 / 标识，也不再显示「同名 N」徽标", () => {
    const mtimeSec = Math.floor(new Date("2026-11-25T17:19:00").getTime() / 1000);
    renderList({
      workflows: [
        row({
          id: "951cps1234567890",
          name: "dup-name",
          source: "disk",
          sourcePath: "D:/Comfy-Desktop/workflows/dup-name.json",
          diskMtimeSec: mtimeSec,
        }),
        row({ id: "off1234567890abcd", name: "dup-name", source: "official" }),
      ],
    });

    const items = screen
      .getAllByRole("treeitem")
      .filter((el) => el.textContent.includes("dup-name"));
    // 两份同名工作流都渲染成独立行（磁盘 / 官方）。
    expect(items).toHaveLength(2);
    for (const item of items) {
      /* 这三项用处不大，不再占据列表：文件名 / 修改时间 / 标识一概不出现。 */
      expect(item.textContent).not.toContain("dup-name.json");
      expect(item.textContent).not.toContain("修改于");
      expect(item.textContent).not.toContain("标识");
      /* #6562：不再显示「同名 N」徽标。 */
      expect(item.textContent).not.toMatch(/同名/);
    }
  });
});

describe("批量选择（#5733）", () => {
  it("批量模式下点行 = 勾选；普通模式仍走 onSelect", () => {
    const toggleSelected = vi.fn();
    const onSelect = vi.fn();
    const batch = {
      applyTags: vi.fn(),
      busy: false,
      clear: vi.fn(),
      deleteSelected: vi.fn(),
      downloadManifest: vi.fn(),
      selectMany: vi.fn(),
      selectedIds: new Set<string>(),
      selectedRows: [],
      setEnabled: vi.fn(),
      toggleSelected,
    };
    const { unmount } = renderList({
      batch,
      onSelect,
      selectionMode: true,
      workflows: [row()],
    });
    const batchRow = screen.getAllByText("演示工作流")[0];
    if (batchRow === undefined) {
      throw new Error("找不到工作流行");
    }
    fireEvent.click(batchRow);
    expect(toggleSelected).toHaveBeenCalledWith("wf-1");
    expect(onSelect).not.toHaveBeenCalled();
    unmount();

    renderList({ onSelect, selectionMode: false, workflows: [row()] });
    const normalRow = screen.getAllByText("演示工作流")[0];
    if (normalRow === undefined) {
      throw new Error("找不到工作流行");
    }
    fireEvent.click(normalRow);
    expect(onSelect).toHaveBeenCalledWith("wf-1");
  });
});

/**
 * 纯图标视图切换按钮必须走 icon-only 档（ISSUE #6223）。
 *
 * 现场：两枚按钮曾是 `Button size="sm" className="size-7 p-0"` + `data-icon="inline-start"`，
 * `size="sm"` 里的 `has-data-[icon=inline-start]:pl-1.5` 在 svg 挂 `data-icon`（P81 要求）
 * 时只给**左侧**塞 6px ⇒ 图标水平偏右约 3px。`p-0` 压不住带 `has-data-` 前缀的条件类。
 * 这里钉住「不带 inline-icon 内边距 hook + 方形 icon-sm」这条形状判据（浏览器像素读数
 * 在 e2e/ui-kit-gallery.spec.ts 的纯图标档用例里）。
 */
describe("WorkflowLibraryList 纯图标视图切换按钮（ISSUE #6223）", () => {
  it("列表 / 网格两枚走 icon-sm 方形档，不带文字档的 inline-icon 内边距 hook", () => {
    renderList({ workflows: [row()] });

    for (const name of ["列表视图", "网格视图"] as const) {
      const button = screen.getByRole("button", { name });
      expect(button.className, `${name} 不得带 has-data-[icon…] 内边距 hook`).not.toContain(
        "has-data-[icon",
      );
      expect(button.className, `${name} 应是 icon-sm 的方形档`).toContain("size-7");
      expect(button.className, `${name} 不应再手写 p-0 补丁`).not.toContain("p-0");
    }
  });
});
