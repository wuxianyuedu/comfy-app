// 视图页签的状态模型。四条规则（#1324 拍板）逐条钉死，另加持久化的"整份可用"判据。
// ISSUE #4765 起项目级视图折叠为**一项目一页签**：键只含项目 id，view 恒为 "project"，
// 「去画布还是去产出」由项目页内的左侧列表分区表达，不再各开一页。
import { describe, expect, it } from "vitest";

import {
  WS_TABS_KEY,
  closeViewTab,
  dropProjectTabs,
  findTab,
  focusViewTab,
  homeTab,
  initialWorkspaceTabs,
  isTabClosable,
  isTabTransient,
  makeTab,
  openViewTab,
  parseWorkspaceTabs,
  projectTabKey,
  serializeWorkspaceTabs,
  tabKey,
  type WorkspaceTabsState,
} from "./workspace-tabs";
import type { WorkspaceView } from "../panels/NavItems";
import { defaultSidebarTabConfig, makeTransientJudge } from "../panels/NavItems";

const VIEWS: Array<WorkspaceView> = [
  "home",
  "project",
  "canvas",
  "models",
  "works",
  "workshop",
  "library",
  "history",
  "queue",
  "film",
  "workflows",
  "outputs",
  "console",
  "settings",
  "model-adapters",
  "mode-contract",
];

function state(
  tabs: Array<[WorkspaceView, string | null]>,
  active: [WorkspaceView, string | null],
): WorkspaceTabsState {
  const built = tabs.map(([view, projectId]) => makeTab(view, projectId));
  const activeTab = makeTab(active[0], active[1]);
  return {
    tabs: built.filter((tab): tab is NonNullable<typeof tab> => tab !== null),
    activeKey: activeTab?.key ?? homeTab().key,
  };
}

describe("页签身份：全局 = 视图；项目 = 一项目一页签（ISSUE #4765）", () => {
  it("同一项目的不同项目级视图折叠为同一个页签（view 恒为 project）", () => {
    const workshop = makeTab("workshop", "p1");
    const canvas = makeTab("canvas", "p1");
    const outputs = makeTab("outputs", "p1");
    expect(workshop?.key).toBe(projectTabKey("p1"));
    expect(canvas?.key).toBe(projectTabKey("p1"));
    expect(outputs?.key).toBe(projectTabKey("p1"));
    expect(workshop?.view).toBe("project");
    expect(canvas?.view).toBe("project");
  });

  it("不同项目仍是不同的页签", () => {
    expect(makeTab("workshop", "p1")?.key).not.toBe(makeTab("workshop", "p2")?.key);
    expect(projectTabKey("p1")).not.toBe(projectTabKey("p2"));
  });

  it("全局视图不带项目身份：传了 projectId 也只认视图", () => {
    expect(makeTab("models", "p1")?.projectId).toBeNull();
    expect(makeTab("models", "p1")?.key).toBe(tabKey("models", null));
  });

  it("项目类视图没有活跃项目时开不出来（守卫只此一处）", () => {
    expect(makeTab("workshop", null)).toBeNull();
    expect(makeTab("canvas", null)).toBeNull();
    /* 开不出来时是**原样返回**，不会留下半个被改过的状态。 */
    const before = initialWorkspaceTabs();
    expect(openViewTab(before, "workshop", null)).toBe(before);
  });
});

describe("打开与聚焦", () => {
  it("新页签追加并成为当前页", () => {
    const next = openViewTab(initialWorkspaceTabs(), "queue", null);
    expect(next.tabs.map((tab) => tab.view)).toEqual(["home", "queue"]);
    expect(next.activeKey).toBe(tabKey("queue", null));
  });

  it("已存在就是聚焦，绝不产生第二页", () => {
    const once = openViewTab(initialWorkspaceTabs(), "workshop", "p1");
    const twice = openViewTab(once, "workshop", "p1");
    expect(twice.tabs).toHaveLength(once.tabs.length);
    expect(twice.tabs.filter((tab) => tab.projectId === "p1")).toHaveLength(1);
    expect(twice.activeKey).toBe(projectTabKey("p1"));
  });

  it("同一项目先开工坊再开画布：仍是那一页（聚焦，不新开）", () => {
    const a = openViewTab(initialWorkspaceTabs(), "workshop", "p1");
    const b = openViewTab(a, "canvas", "p1");
    expect(b.tabs).toHaveLength(a.tabs.length);
    expect(b.activeKey).toBe(projectTabKey("p1"));
    expect(b.tabs.filter((tab) => tab.projectId === "p1")).toHaveLength(1);
  });

  it("不同项目各开一页，互不覆盖", () => {
    const a = openViewTab(initialWorkspaceTabs(), "workshop", "p1");
    const b = openViewTab(a, "workshop", "p2");
    expect(b.tabs.filter((tab) => tab.view === "project")).toHaveLength(2);
  });
});

describe("关闭语义", () => {
  it("首页不可关", () => {
    expect(isTabClosable(homeTab())).toBe(false);
    const withQueue = openViewTab(initialWorkspaceTabs(), "queue", null);
    expect(closeViewTab(withQueue, homeTab().key)).toBe(withQueue);
  });

  it("项目页签可关", () => {
    expect(isTabClosable(makeTab("project", "p1")!)).toBe(true);
  });

  it("关掉非当前页时，当前页不变", () => {
    const s = state(
      [
        ["home", null],
        ["queue", null],
        ["models", null],
      ],
      ["models", null],
    );
    const after = closeViewTab(s, tabKey("queue", null));
    expect(after.activeKey).toBe(tabKey("models", null));
    expect(after.tabs.map((tab) => tab.view)).toEqual(["home", "models"]);
  });

  it("关掉当前页落到左邻（按列表位置，不是按打开时间）", () => {
    const s = state(
      [
        ["home", null],
        ["queue", null],
        ["models", null],
        ["history", null],
      ],
      ["models", null],
    );
    const after = closeViewTab(s, tabKey("models", null));
    expect(after.activeKey).toBe(tabKey("queue", null));
  });

  it("关掉首页右侧第一页时落回首页", () => {
    const s = state(
      [
        ["home", null],
        ["queue", null],
      ],
      ["queue", null],
    );
    expect(closeViewTab(s, tabKey("queue", null)).activeKey).toBe(tabKey("home", null));
  });

  it("关到只剩首页时状态仍然成立（不塌成另一种布局）", () => {
    let s = openViewTab(openViewTab(initialWorkspaceTabs(), "queue", null), "models", null);
    s = closeViewTab(s, tabKey("queue", null));
    s = closeViewTab(s, tabKey("models", null));
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0]?.view).toBe("home");
    expect(findTab(s.tabs, s.activeKey)?.view).toBe("home");
  });

  it("关一个不存在的键是空操作", () => {
    const s = initialWorkspaceTabs();
    expect(closeViewTab(s, "nope:")).toBe(s);
  });
});

describe("项目页签批量关闭（dropProjectTabs）", () => {
  it("关掉当前项目页签时落回最近的左邻项目页", () => {
    const s = state(
      [
        ["project", "p1"],
        ["project", "p2"],
      ],
      ["project", "p2"],
    );
    const after = dropProjectTabs(s, "p2");
    expect(after.activeKey).toBe(projectTabKey("p1"));
    expect(after.tabs.map((tab) => tab.projectId)).toEqual([null, "p1"]);
  });

  it("左侧没有可落的项目页时回首页", () => {
    const s = state(
      [
        ["project", "p1"],
        ["project", "p2"],
      ],
      ["project", "p1"],
    );
    const after = dropProjectTabs(s, "p1");
    expect(after.activeKey).toBe(homeTab().key);
    expect(after.tabs.map((tab) => tab.projectId)).toEqual([null, "p2"]);
  });

  it("删的不是当前页签时保持原 activeKey 不变", () => {
    const s = state(
      [
        ["project", "p1"],
        ["project", "p2"],
      ],
      ["project", "p2"],
    );
    const after = dropProjectTabs(s, "p1");
    expect(after.activeKey).toBe(projectTabKey("p2"));
    expect(after.tabs.map((tab) => tab.projectId)).toEqual([null, "p2"]);
  });
});

describe("瞬时页签：切走即关（最多只有当前页可以是 transient）", () => {
  it("设置 / 模型库 / UI 控件总览 是瞬时页签，项目页 / 测试模型不是", () => {
    /* 默认判据 = 项目默认那份配置（ISSUE #3623 / #3798：每个全局视图的瞬时与否
       都可配置，没注入判据时走出厂默认）。出厂默认：models / settings / uiKit
       共享（切走即关），模型适配 / 测试模型 / 模式契约独立。 */
    const judge = makeTransientJudge(defaultSidebarTabConfig());
    expect(isTabTransient(makeTab("settings", null)!, judge)).toBe(true);
    expect(isTabTransient(makeTab("uiKit", null)!, judge)).toBe(true);
    expect(isTabTransient(makeTab("models", null)!, judge)).toBe(true);
    expect(isTabTransient(makeTab("model-adapters", null)!, judge)).toBe(false);
    expect(isTabTransient(makeTab("mode-contract", null)!, judge)).toBe(false);
    expect(isTabTransient(makeTab("workshop", "p1")!, judge)).toBe(false);
  });

  it("独立页签（测试模型）切走不关，切回来是聚焦而非再开一页", () => {
    /* 这一条锁的是状态层机制：独立档位的页签切走留在条上，再切回是聚焦。
       出厂默认里 uiKit 已是共享档（切走即关），机制判据改用测试模型钉住。 */
    const judge = makeTransientJudge(defaultSidebarTabConfig());
    let s = openViewTab(initialWorkspaceTabs(), "model-test", null, judge);
    s = openViewTab(s, "models", null, judge);
    expect(s.tabs.map((tab) => tab.view)).toEqual(["home", "model-test", "models"]);
    s = openViewTab(s, "model-test", null, judge);
    expect(s.tabs.filter((tab) => tab.view === "model-test")).toHaveLength(1);
  });

  it("从设置切到别页：设置那一页退场，不动别的常驻页", () => {
    let s = openViewTab(initialWorkspaceTabs(), "queue", null);
    s = openViewTab(s, "settings", null);
    expect(s.tabs.map((tab) => tab.view)).toEqual(["home", "queue", "settings"]);

    s = openViewTab(s, "models", null);
    expect(s.tabs.map((tab) => tab.view)).toEqual(["home", "queue", "models"]);
    expect(s.activeKey).toBe(tabKey("models", null));
  });

  it("切回设置这类页签本身不产生第二页（聚焦）", () => {
    let s = openViewTab(initialWorkspaceTabs(), "settings", null);
    s = openViewTab(s, "models", null);
    s = openViewTab(s, "settings", null);
    expect(s.tabs.filter((tab) => tab.view === "settings")).toHaveLength(1);
  });

  it("focusViewTab：切走时退场的是被切走的瞬时页，不是要切去的那一页", () => {
    let s = openViewTab(initialWorkspaceTabs(), "queue", null);
    s = openViewTab(s, "settings", null);
    s = focusViewTab(s, tabKey("queue", null));
    expect(s.tabs.map((tab) => tab.view)).toEqual(["home", "queue"]);
    expect(s.activeKey).toBe(tabKey("queue", null));
  });

  it("focusViewTab 指一个不存在的键：原样返回（不把当前页指成空白）", () => {
    const s = openViewTab(initialWorkspaceTabs(), "queue", null);
    expect(focusViewTab(s, "nope:")).toBe(s);
  });

  it("手动关掉设置那页后落到左邻，且不留下第二个瞬时页", () => {
    let s = openViewTab(initialWorkspaceTabs(), "queue", null);
    s = openViewTab(s, "settings", null);
    s = closeViewTab(s, tabKey("settings", null));
    expect(s.activeKey).toBe(tabKey("queue", null));
    expect(s.tabs.map((tab) => tab.view)).toEqual(["home", "queue"]);
  });

  it("瞬时页签不落盘；当前页正是它时 activeKey 改指首页（否则整份被丢弃）", () => {
    let s = openViewTab(initialWorkspaceTabs(), "queue", null);
    s = openViewTab(s, "settings", null);
    const raw = serializeWorkspaceTabs(s);
    expect(raw).not.toContain("settings");

    const restored = parseWorkspaceTabs(raw, VIEWS);
    expect(restored?.tabs.map((tab) => tab.view)).toEqual(["home", "queue"]);
    expect(restored?.activeKey).toBe(tabKey("home", null));
  });
});

describe("项目消失后的页签", () => {
  it("属于该项目的页签（一项目一页）整批关掉", () => {
    let s = openViewTab(initialWorkspaceTabs(), "workshop", "p1");
    /* 同一项目再开别的项目级视图仍是同一页；这里补第二个项目做对照。 */
    s = openViewTab(s, "canvas", "p2");
    const after = dropProjectTabs(s, "p1");
    expect(after.tabs.map((tab) => tab.key)).toEqual([tabKey("home", null), projectTabKey("p2")]);
  });

  it("当前页正是被关掉的页时落回首页", () => {
    let s = openViewTab(initialWorkspaceTabs(), "workshop", "p1");
    s = openViewTab(s, "queue", null);
    const after = dropProjectTabs({ tabs: s.tabs, activeKey: projectTabKey("p1") }, "p1");
    expect(after.activeKey).toBe(tabKey("home", null));
  });

  it("没有该项目的页签时原样返回", () => {
    const s = initialWorkspaceTabs();
    expect(dropProjectTabs(s, "p1")).toBe(s);
  });
});

describe("持久化：整份可用，否则整份放弃", () => {
  it("序列化后能原样读回", () => {
    let s = openViewTab(initialWorkspaceTabs(), "workshop", "p1");
    s = openViewTab(s, "queue", null);
    expect(parseWorkspaceTabs(serializeWorkspaceTabs(s), VIEWS)).toEqual(s);
  });

  it("恢复时保证首页在位（存储里被抹掉也补回来）", () => {
    const raw = JSON.stringify({
      activeKey: tabKey("queue", null),
      tabs: [["queue", null]],
    });
    const out = parseWorkspaceTabs(raw, VIEWS);
    expect(out?.tabs.map((tab) => tab.view)).toEqual(["home", "queue"]);
  });

  it("旧版「一个项目多行页签」折叠为一条，不整份作废（ISSUE #4765）", () => {
    /* 旧形状：同一项目的画布 / 工坊各存一行。折叠后键重复 —— 跳过重复行，
     * 保住用户其它的常驻页签。 */
    const raw = JSON.stringify({
      activeKey: tabKey("models", null),
      tabs: [
        ["home", null],
        ["canvas", "p1"],
        ["workshop", "p1"],
        ["models", null],
      ],
    });
    const out = parseWorkspaceTabs(raw, VIEWS);
    expect(out?.tabs.map((tab) => tab.key)).toEqual([
      tabKey("home", null),
      projectTabKey("p1"),
      tabKey("models", null),
    ]);
    expect(out?.activeKey).toBe(tabKey("models", null));
  });

  /* SAFETY: 类型断言已复核 */
  it.for([
    ["坏 JSON", "{oops"],
    ["未知视图", JSON.stringify({ activeKey: "x:", tabs: [["nope", null]] })],
    [
      "activeKey 指向不存在的页",
      JSON.stringify({
        activeKey: tabKey("models", null),
        tabs: [["home", null]],
      }),
    ],
    [
      "项目类视图丢了项目 id",
      JSON.stringify({
        activeKey: tabKey("workshop", null),
        tabs: [
          ["home", null],
          ["workshop", null],
        ],
      }),
    ],
    ["形状不对", JSON.stringify({ activeKey: "home:", tabs: "queue" })],
  ] as const)("%s ⇒ 整份放弃（返回 null 由调用方回落初始态）", (_row) => {
    const [, raw] = _row;
    expect(parseWorkspaceTabs(raw, VIEWS)).toBeNull();
  });

  it("空输入返回 null（调用方据此走初始态）", () => {
    expect(parseWorkspaceTabs(null, VIEWS)).toBeNull();
  });

  it("键名带形状版本号（形状变了要换键，不能让两份形状共用一个键）", () => {
    expect(WS_TABS_KEY).toContain("v2");
  });
});
