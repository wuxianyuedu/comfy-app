// 导航注册表分区的规则单测：全局项 / 项目页签 / 项目入口三者互斥，且项目页签绝不进全局侧栏。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import type { SidebarTabConfig } from "~/lib/shell/sidebar-tab-behavior";

import {
  configurableTabViews,
  defaultSidebarTabConfig,
  globalNavItems,
  isProjectTab,
  isSidebarLibraryItem,
  isTransientView,
  NAV_ITEMS,
  PROJECTS_ENTRY,
  projectTabs,
  sidebarLibraryStartIndex,
  sidebarNavItems,
  SIDEBAR_LIBRARY_GROUP,
  viewTabLabel,
  type WorkspaceView,
} from "./NavItems";

const GLOBAL_IDS: Array<WorkspaceView> = [
  "home",
  "models",
  "codefilm",
  /* 资产是未上线的占位入口：仍在全局清单与侧栏里（「以后有这一项」要可见），
     但不可点、不进命令面板、不进配置面。 */
  "assets",
  /* 参考素材库（ISSUE #5331）：姿势 / 服装 / 人像三库浏览与三槽配方，紧跟资产库。 */
  "referenceLibrary",
  /* 角色库（ISSUE #5009）：跨项目二次元角色档案池，与资产库同族的沉淀型全局库，
     紧跟资产库之后。 */
  "characters",
  /* 风格库（ISSUE #5069）：与资产库 / 角色库同族的沉淀型全局库，紧跟角色库。 */
  "style",
  /* 角色脸库（ISSUE #5087）：脸部提示词库，紧跟风格库。 */
  "face",
  /* 服饰库（#5125）/ 装饰库（#5126）：同族的调研型提示词库，紧跟脸库。 */
  "costumes",
  "accessories",
  "effects",
  "history",
  "queue",
  /* ComfyUI（ISSUE #1900）：从设置页「创作后端」搬出来的运行态页。排在 queue
     之后（同族：都在看本机后端现在在干什么），设置之前。 */
  "comfyui",
  /* 设置从「workspace 内的全屏浮层」改成视图后进入全局项清单。排在 queue 之后、
     workflows 之前：尾部那一组（workflows + console）是「工作流库」链路的收尾，
     设置不属于那条链路，不该挤进去。 */
  "settings",
  /* UI 控件总览（#3726 / #3798）：开发者的基元对照页，紧跟设置（同族：全局工具屏、
     不进侧栏），同样在「工作流库」链路那组之前。切走关不关由配置面决定，
     出厂默认「切走保留」，与设置的「切走即关」不同。 */
  "uiKit",
  "workflows",
  /* 这两个此前不在本清单里 —— 它们是「全局浮层入口」（`OVERLAY_NAV_ITEMS`），
     点开弹窗、不改视图，所以 `WorkspaceView` 里根本没有这两个值。改成视图页签后
     它们与别的项同一条渲染路径，于是必须出现在这份**有序**清单的准确位置上：
     跟在「工作流库」之后（契约口清单是工作流库配落点的依据、适配器是远端模型的字段
     映射，两件事都服务这条链路），在「控制台」之前。 */
  "model-adapters",
  /* 测试模型（#3590）：紧跟「模型适配」—— 它消费的正是适配器配出来的
     工坊同款输入 / 输出，两者是同一条链路的配置面与试验面。 */
  "model-test",
  "mode-contract",
  "console",
];
const PROJECT_TAB_IDS: Array<WorkspaceView> = [
  "project",
  "canvas",
  "workshop",
  "library",
  "outputs",
  "film",
];

describe("globalNavItems", () => {
  it("只含全局项，不含任何项目页签与项目入口", () => {
    const ids = globalNavItems().map((i) => i.id);
    expect(ids).toEqual(GLOBAL_IDS);
    for (const tab of PROJECT_TAB_IDS) {
      expect(ids).not.toContain(tab);
    }
    expect(ids).not.toContain(PROJECTS_ENTRY.id);
  });
});

describe("资产库入口（ISSUE #4868 占位转正）", () => {
  it("侧栏与全局清单可见，且已启用", () => {
    const item = globalNavItems().find((i) => i.id === "assets");
    expect(item).toBeDefined();
    expect(item?.label).toBe("资产库");
    expect(item?.enabled).toBe(true);
    expect(sidebarNavItems().map((i) => i.id)).toContain("assets");
  });

  it("进配置面：全局视图（首页除外）都有「切走关不关」的档位", () => {
    expect(configurableTabViews().map((i) => i.id)).toContain("assets");
  });
});

describe("角色库入口（ISSUE #5009）", () => {
  it("侧栏与全局清单可见，且已启用", () => {
    const item = globalNavItems().find((i) => i.id === "characters");
    expect(item).toBeDefined();
    expect(item?.label).toBe("角色库");
    expect(item?.enabled).toBe(true);
    expect(sidebarNavItems().map((i) => i.id)).toContain("characters");
  });

  it("进配置面，且出厂是「切走保留」（切走不关）", () => {
    expect(configurableTabViews().map((i) => i.id)).toContain("characters");
    expect(isTransientView("characters", defaultSidebarTabConfig())).toBe(false);
  });
});

describe("风格库入口（ISSUE #5069）", () => {
  it("侧栏与全局清单可见、已启用，且默认切走保留", () => {
    const item = globalNavItems().find((i) => i.id === "style");
    expect(item).toBeDefined();
    expect(item?.label).toBe("风格库");
    expect(item?.enabled).toBe(true);
    expect(sidebarNavItems().map((i) => i.id)).toContain("style");
    expect(configurableTabViews().map((i) => i.id)).toContain("style");
    expect(isTransientView("style", defaultSidebarTabConfig())).toBe(false);
  });
});

describe("角色脸库入口（ISSUE #5087）", () => {
  it("侧栏与全局清单可见、已启用，且默认切走保留", () => {
    const item = globalNavItems().find((i) => i.id === "face");
    expect(item).toBeDefined();
    expect(item?.label).toBe("脸库");
    expect(item?.enabled).toBe(true);
    expect(sidebarNavItems().map((i) => i.id)).toContain("face");
    expect(configurableTabViews().map((i) => i.id)).toContain("face");
    expect(isTransientView("face", defaultSidebarTabConfig())).toBe(false);
  });
});

describe("服饰库与装饰库入口（ISSUE #5125 / #5126）", () => {
  it("服饰库在侧栏与全局清单可见、已启用，且默认切走保留", () => {
    const item = globalNavItems().find((i) => i.id === "costumes");
    expect(item?.label).toBe("服饰库");
    expect(item?.enabled).toBe(true);
    expect(sidebarNavItems().map((i) => i.id)).toContain("costumes");
    expect(configurableTabViews().map((i) => i.id)).toContain("costumes");
    expect(isTransientView("costumes", defaultSidebarTabConfig())).toBe(false);
  });

  it("装饰库在侧栏与全局清单可见、已启用，且默认切走保留", () => {
    const item = globalNavItems().find((i) => i.id === "accessories");
    expect(item?.label).toBe("装饰库");
    expect(item?.enabled).toBe(true);
    expect(sidebarNavItems().map((i) => i.id)).toContain("accessories");
    expect(configurableTabViews().map((i) => i.id)).toContain("accessories");
    expect(isTransientView("accessories", defaultSidebarTabConfig())).toBe(false);
  });

  it("特效库在侧栏与全局清单可见、已启用，且默认切走保留", () => {
    const item = globalNavItems().find((i) => i.id === "effects");
    expect(item?.label).toBe("特效库");
    expect(item?.enabled).toBe(true);
    expect(sidebarNavItems().map((i) => i.id)).toContain("effects");
    expect(configurableTabViews().map((i) => i.id)).toContain("effects");
    expect(isTransientView("effects", defaultSidebarTabConfig())).toBe(false);
  });
});

describe("projectTabs", () => {
  it("恰好是那六个项目内视图（主页 / 画布 / 工坊 / 资源库 / 产出 / 成片）", () => {
    expect(projectTabs().map((i) => i.id)).toEqual(PROJECT_TAB_IDS);
  });

  it("主页排在最前（进入项目后的落点）", () => {
    expect(projectTabs()[0]?.id).toBe("project");
  });
});

describe("isProjectTab", () => {
  it("项目页签为真，全局项与项目入口为假", () => {
    for (const id of PROJECT_TAB_IDS) {
      expect(isProjectTab(id)).toBe(true);
    }
    /* `home`（应用首页）与 `project`（项目主页）是两个层级，前者不是项目页签 ——
     * 混了会让侧栏「首页」在项目界面里也被高亮。 */
    expect(isProjectTab("home")).toBe(false);
    expect(isProjectTab("project")).toBe(true);
    expect(isProjectTab("works")).toBe(false);
    expect(isProjectTab("models")).toBe(false);
  });
});

describe("PROJECTS_ENTRY", () => {
  it("项目入口是 works，且它本身不带 projectScoped（不进项目页签）", () => {
    expect(PROJECTS_ENTRY.id).toBe("works");
    expect(PROJECTS_ENTRY.projectScoped).toBeUndefined();
  });
});

describe("NAV_ITEMS（全量注册表）", () => {
  it("全局项 + 项目页签 + 项目入口 = 全量，无遗漏无重复", () => {
    const partition = [
      ...globalNavItems().map((i) => i.id),
      ...projectTabs().map((i) => i.id),
      PROJECTS_ENTRY.id,
    ];
    expect([...partition].sort()).toEqual(NAV_ITEMS.map((i) => i.id).sort());
    expect(new Set(partition).size).toBe(partition.length);
  });
});

describe("模型适配 / 模式契约：已经是全局视图（此前是浮层入口）", () => {
  it("两项按序落在「工作流库」之后、「控制台」之前，标签没漂", () => {
    /* 「按序 + 标签」是刻意的强度：新增一个全局入口时必须显式改这里，不能悄悄多出一项。
       这条继承自旧的 `OVERLAY_NAV_ITEMS`「恰好两项、按序」判据 —— 换了建模方式，
       那份「不许静默增删」的约束不能跟着丢。 */
    const ids = globalNavItems().map((i) => i.id);
    expect(ids.slice(ids.indexOf("workflows") + 1, ids.indexOf("console"))).toEqual([
      "model-adapters",
      "model-test",
      "mode-contract",
    ]);
    const labels = Object.fromEntries(globalNavItems().map((i) => [i.id, i.label]));
    expect(labels["model-adapters"]).toBe("模型适配");
    expect(labels["mode-contract"]).toBe("模式契约");
  });

  it("旧的「浮层入口」建模已经从 NavItems 的导出面上消失", () => {
    /* 读源码文本判，而不是只判运行时：`OverlayEntryId` / `OverlayNavItem` /
       `OVERLAY_NAV_ITEMS` 只要还留着**任意一处**，就还有人可以走第二条路 ——
       「点开弹窗、不改视图」与「切视图页签」并存时，同一个功能会有两种「开没开」
       的真相（侧栏那个布尔 vs 页签状态），而那正是这一刀要消掉的形状。
       运行时判据抓不到「导出了却没人用」，所以这里判字面量。 */
    const source = readFileSync(path.resolve(import.meta.dirname, "NavItems.tsx"), "utf8");
    for (const retired of ["OverlayEntryId", "OverlayNavItem", "OVERLAY_NAV_ITEMS"]) {
      expect(source, `NavItems 里还留着 ${retired}`).not.toContain(retired);
    }
  });
});

describe("瞬时页签与配置面（ISSUE #1784 / #3623 / #3798）", () => {
  /* 这份清单是**产品判断**的落点，不是实现细节：改一个视图就换一种行为，
     而界面上不会有任何东西提示「这一页的规则变了」。所以逐项钉死 ——
     以后想把某屏改成切走即关，必须先来改这里并说明理由。
     ⚠️ 它断言的是**项目默认**那份配置下的行为（出厂即如此，用户改了是他自己的选择）。
     出厂默认（sidebar-tab-defaults.json）：models / settings / uiKit 是切走即关
     （切走即关），其余是切走保留。 */
  const TRANSIENT_IDS: Array<WorkspaceView> = ["models", "settings", "uiKit"];

  it("恰好这几项是瞬时页签（切走即关），其余都不是", () => {
    const config = defaultSidebarTabConfig();
    const actual = NAV_ITEMS.filter((item) => isTransientView(item.id, config)).map(
      (item) => item.id,
    );
    expect(actual.sort()).toEqual([...TRANSIENT_IDS].sort());
    const nonTransientIds: Array<WorkspaceView> = [
      "home",
      "canvas",
      "workshop",
      "console",
      /* 模型适配 / 测试模型 / 模式契约出厂是切走保留：切走不关。 */
      "model-adapters",
      "model-test",
      "mode-contract",
    ];
    for (const id of nonTransientIds) {
      expect(isTransientView(id, config)).toBe(false);
    }
  });

  it("注册表里不再写瞬时标记 —— 配置面是唯一事实来源（ISSUE #3798）", () => {
    /* 两处出处不许并存：瞬时与否由 JSON 决定，注册表再写一份就成了
       「两个地方各说各话」，而界面上没有任何东西提示用户该信哪个。
       运行时判「字段不存在」还不够（导出面上留着类型，下一个人会顺手再用起来），
       所以连源码字面量一起钉死。 */
    const source = readFileSync(path.resolve(import.meta.dirname, "NavItems.tsx"), "utf8");
    expect(source).not.toContain("transient?: boolean");
    expect(source).not.toContain("item.transient");
    for (const item of NAV_ITEMS) {
      expect(Object.hasOwn(item, "transient")).toBe(false);
    }
  });

  it("非侧栏界面「设置」「UI 控件总览」也在配置面里，且改配置能翻转行为（ISSUE #3798）", () => {
    const ids = configurableTabViews().map((item) => item.id);
    expect(ids).toContain("settings");
    expect(ids).toContain("uiKit");
    /* 默认：设置 / 控件总览切走即关、测试模型切走不关；反过来
       配一份就整体翻转 —— 证明没有藏在注册表里的第二份意见（旧实现里这两屏
       永远走写死的标记）。 */
    const defaults = defaultSidebarTabConfig();
    expect(isTransientView("settings", defaults)).toBe(true);
    expect(isTransientView("uiKit", defaults)).toBe(true);
    expect(isTransientView("model-test", defaults)).toBe(false);
    const flipped: SidebarTabConfig = {
      ...defaults,
      settings: "independent",
      "model-test": "shared",
    };
    expect(isTransientView("settings", flipped)).toBe(false);
    expect(isTransientView("model-test", flipped)).toBe(true);
  });

  it("项目默认那份 JSON 恰好覆盖配置面内的每一项（漏登记 = 那一屏没得配，ISSUE #3798）", () => {
    const configured = Object.keys(defaultSidebarTabConfig()).sort();
    const configurable = configurableTabViews()
      .map((item) => item.id)
      .sort();
    expect(configured).toEqual(configurable);
    /* 首页不在配置面内（固定页签，「切走即关」对它没有意义）。 */
    expect(configurable).not.toContain("home");
  });

  it("侧栏按「创作 / 素材库 / 运行 / 配置」视觉分组，顺序与入口不因分组改变（#5907）", () => {
    const items = sidebarNavItems();
    /* 每一项都有组：漏一项会让它落进上一组的视觉块。 */
    expect(items.every((item) => item.group !== undefined)).toBe(true);
    const groups = items
      .map((item) => item.group)
      .filter((group, index, all) => index === 0 || group !== all[index - 1]);
    expect(groups).toEqual(["create", "library", "operate", "configure"]);
    /* 组不重排：仍按注册表顺序，首页第一条、工作流库在运行组。 */
    expect(items[0]?.id).toBe("home");
    expect(items.find((item) => item.group === "operate")?.id).toBe("history");
  });

  it("八个沉淀型库归「素材库」一组，且在侧栏列表里连续（组头只插一次）", () => {
    const items = sidebarNavItems();
    const libraryIds = items.filter(isSidebarLibraryItem).map((item) => item.id);
    expect(libraryIds).toEqual([
      "assets",
      "referenceLibrary",
      "characters",
      "style",
      "face",
      "costumes",
      "accessories",
      "effects",
    ]);
    /* 连续：组头插在**第一项**之前，组内若被别的组打断就会长出第二个组头 /
       半截分组 —— 判据按形状钉住，不靠人记。 */
    const first = sidebarLibraryStartIndex(items);
    expect(items.slice(first, first + libraryIds.length).every(isSidebarLibraryItem)).toBe(true);
    /* 组头名与图标只有注册表这一处（视图里不许再写一遍字面量）。 */
    expect(SIDEBAR_LIBRARY_GROUP.label).toBe("素材库");
    /* 组头不是一个入口：它没有对应的视图 id，也就不该在导航清单里占一行
       （否则侧栏会同时出现「素材库」这一项与它旗下八个库）。 */
    expect(sidebarNavItems().some((item) => item.label === SIDEBAR_LIBRARY_GROUP.label)).toBe(
      false,
    );
  });

  it("只有「设置」与「UI 控件总览」不在侧栏列表里，但它们仍在全局项清单里", () => {
    const sidebarIds = sidebarNavItems().map((item) => item.id);
    expect(sidebarIds).not.toContain("settings");
    expect(sidebarIds).not.toContain("uiKit");
    /* 侧栏与全局项只差这两项 —— 多差出第三项就说明有人顺手把别的也撤了。 */
    expect(
      globalNavItems()
        .map((i) => i.id)
        .filter((id) => id !== "settings" && id !== "uiKit"),
    ).toEqual(sidebarIds);
    /* 仍在全局项里：它们是可打开的视图（顶栏菜单 / 「+」菜单 / 命令面板都要能到），
       撤的只是「侧栏列表里那一行」。 */
    const globalIds = globalNavItems().map((i) => i.id);
    expect(globalIds).toContain("settings");
    expect(globalIds).toContain("uiKit");
  });
});

describe("viewTabLabel（页签文案与侧栏同源，ISSUE #4770 起 SidebarTempTabs 也用它）", () => {
  it("取 NAV_ITEMS 那份标签，不另写一张表", () => {
    expect(viewTabLabel("queue")).toBe("队列");
    expect(viewTabLabel("workshop")).toBe("工坊");
  });

  it("项目类页签带项目名（同一视图两页要分得开）", () => {
    expect(viewTabLabel("workshop", "雾中来信")).toBe("工坊·雾中来信");
  });

  it("项目名缺失或空白时退化为只显视图名，不显示 undefined", () => {
    expect(viewTabLabel("workshop", null)).toBe("工坊");
    expect(viewTabLabel("workshop", "   ")).toBe("工坊");
  });
});
