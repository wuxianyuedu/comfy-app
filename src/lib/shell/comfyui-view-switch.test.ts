import { describe, expect, it } from "vitest";

import {
  comfyShellSwitchAction,
  comfyuiViewSwitchLabel,
  comfyuiViewSwitchSlot,
  comfyuiViewSwitchTarget,
  shouldShowComfyuiViewSwitch,
} from "./comfyui-view-switch";

describe("shouldShowComfyuiViewSwitch", () => {
  it("桌面壳内显示（视图维度由 TopBar 条件渲染另判）", () => {
    expect(shouldShowComfyuiViewSwitch({ desktop: true })).toBe(true);
  });

  it("浏览器 / dev 不显示（网页走系统浏览器新标签，没有内嵌页签可切）", () => {
    expect(shouldShowComfyuiViewSwitch({ desktop: false })).toBe(false);
  });
});

describe("comfyuiViewSwitchSlot", () => {
  it("只有停在 ComfyUI 那一个内嵌页签才算网页档", () => {
    expect(comfyuiViewSwitchSlot("comfyui")).toBe("comfyui");
  });

  it("主应用页签与别的内嵌页签都算日志界面档", () => {
    expect(comfyuiViewSwitchSlot("main")).toBe("main");
    expect(comfyuiViewSwitchSlot("preview")).toBe("main");
  });
});

describe("comfyuiViewSwitchTarget", () => {
  it("按钮永远指向另一个去处", () => {
    expect(comfyuiViewSwitchTarget("main")).toBe("comfyui");
    expect(comfyuiViewSwitchTarget("comfyui")).toBe("main");
  });
});

describe("comfyuiViewSwitchLabel", () => {
  it("文案说的是按下去会去哪", () => {
    expect(comfyuiViewSwitchLabel("comfyui")).toBe("打开 ComfyUI 网页");
    expect(comfyuiViewSwitchLabel("main")).toBe("返回 ComfyUI 界面");
  });
});

describe("comfyShellSwitchAction", () => {
  it("页已开 ⇒ 直接切过去（不重探）", () => {
    expect(comfyShellSwitchAction({ comfyTabOpen: true, reachable: false })).toBe("activate");
  });

  it("页没开且后端在跑 ⇒ 当场开页签", () => {
    expect(comfyShellSwitchAction({ comfyTabOpen: false, reachable: true })).toBe("open");
  });

  it("页没开且后端不在跑 ⇒ 什么都不做（按钮禁用并说清原因）", () => {
    expect(comfyShellSwitchAction({ comfyTabOpen: false, reachable: false })).toBe("unavailable");
  });
});
