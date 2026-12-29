import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  VIEW_NAMES,
  isRegisteredRoute,
  routeKey,
  viewNameVerdict,
} from "../scripts/screenshot-view-routes.mjs";

/**
 * ISSUE #6394：`pnpm screenshot works` 拍到的是 `/works` 上的 404 空态，而 404 页
 * 看起来「渲染正常」、读数不红 —— 下一屏按文档直觉照抄会再拍一张 404。
 * 这组用例钉两件事：① 判定只认路由、已知 view 名一律拒绝并给出可复跑形状；
 * ② 表里登记的 view id / 标签与渲染侧的 `NavItems.tsx` 不漂。
 */

const NAV_SOURCE = fs.readFileSync(
  path.resolve(import.meta.dirname, "../src/components/studio/panels/NavItems.tsx"),
  "utf8",
);

/** 从 `NavItems.tsx` 抽出 `{ id, label }` 对（渲染侧的唯一出处）。 */
function navItemsFromSource(): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  const idPattern = /\bid:\s*"(?<id>[^"]+)"/gu;
  let match = idPattern.exec(NAV_SOURCE);
  while (match) {
    const id = match.groups?.["id"] ?? "";
    /* 同一个对象字面量里紧随其后的 `label`（注册表里 id 在 label 之前）。 */
    const tail = NAV_SOURCE.slice(match.index, match.index + 600);
    const label = /\blabel:\s*"(?<label>[^"]+)"/u.exec(tail)?.groups?.["label"] ?? "";
    out.push({ id, label });
    match = idPattern.exec(NAV_SOURCE);
  }
  return out;
}

describe("viewNameVerdict —— 侧栏 view 名不是路由（ISSUE #6394）", () => {
  it("现场那个形状：works 被拒，并念出 /workspace + 点「项目」", () => {
    const verdict = viewNameVerdict("/works");
    expect(verdict).not.toBeNull();
    expect(verdict?.label).toBe("项目");
    expect(verdict?.route).toBe("/workspace");
    expect(verdict?.click).toBe("button:has-text('项目')");
  });

  it("真路由不拒（/settings、/workspace、/ 与它们的变体）", () => {
    for (const route of ["/settings", "/settings/", "/workspace", "/workspace#x", "/", ""]) {
      expect(viewNameVerdict(route)).toBeNull();
    }
  });

  it("view id 不分大小写，带不带斜杠都算", () => {
    for (const route of ["history", "/history", "History", "/queue/", "console"]) {
      expect(viewNameVerdict(route)).not.toBeNull();
    }
  });

  it("侧栏标签与「<标签>页」这两种人话写法也认", () => {
    expect(viewNameVerdict("历史")?.click).toBe("button:has-text('历史')");
    expect(viewNameVerdict("历史页")?.label).toBe("历史");
    expect(viewNameVerdict("项目")?.route).toBe("/workspace");
  });

  it("连字符的 view id 照样命中（model-adapters 不是路由）", () => {
    const verdict = viewNameVerdict("model-adapters");
    expect(verdict?.label).toBe("模型适配");
    expect(verdict?.route).toBeNull();
  });

  it("界面里真有的路由形态不误伤（hash 直达那一批）", () => {
    expect(viewNameVerdict("/settings#settings-comfyui")).toBeNull();
    expect(isRegisteredRoute("/workspace")).toBe(true);
    expect(isRegisteredRoute("/works")).toBe(false);
  });

  it("routeKey 归一化：去首尾斜杠 + 小写", () => {
    expect(routeKey("/History/")).toBe("history");
    expect(routeKey("")).toBe("");
  });
});

describe("VIEW_NAMES 与渲染侧 NavItems.tsx 对账（漂了就当场红）", () => {
  const navItems = navItemsFromSource();

  it("登记表里的每个 view id 都在 NavItems 里（没有凭空多出来的名字）", () => {
    for (const id of Object.keys(VIEW_NAMES)) {
      expect(navItems.map((item) => item.id)).toContain(id);
    }
  });

  it("NavItems 里的每个 view 也都在登记表里（新加一屏不漏报）", () => {
    for (const item of navItems) {
      expect(Object.keys(VIEW_NAMES)).toContain(item.id);
    }
  });

  it("登记表的 label 与 NavItems 的同 id label 逐字相同（点击选择器靠它）", () => {
    for (const [id, entry] of Object.entries(VIEW_NAMES)) {
      const label = navItems.find((item) => item.id === id)?.label;
      expect(label, id).toBe(entry.label);
    }
  });
});
