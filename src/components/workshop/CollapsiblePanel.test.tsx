import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CollapsiblePanel } from "./CollapsiblePanel";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// #6608：测试模型页日志 / 运行记录 / 进度区块可折叠，默认展开、状态持久化。
describe("CollapsiblePanel", () => {
  it("默认展开，标题行是可折叠开关", () => {
    render(
      <CollapsiblePanel storageKey="k-open" title="执行日志">
        <p>正文内容</p>
      </CollapsiblePanel>,
    );
    const trigger = screen.getByRole("button", { name: /执行日志/ });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("正文内容")).toBeTruthy();
  });

  it("点标题折叠 → 面板收起（hidden），并把 open=false 写进 localStorage", () => {
    render(
      <CollapsiblePanel dataTestId="logs-card" storageKey="k-collapse" title="运行记录">
        <p>正文内容</p>
      </CollapsiblePanel>,
    );
    fireEvent.click(screen.getByRole("button", { name: /运行记录/ }));
    const trigger = screen.getByRole("button", { name: /运行记录/ });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("logs-card")).toBeTruthy();
    expect(localStorage.getItem("k-collapse")).toBe("false");
  });

  it("记住上次选择：重挂载时按 localStorage 初值恢复折叠态", () => {
    localStorage.setItem("k-memo", JSON.stringify(false));
    render(
      <CollapsiblePanel storageKey="k-memo" title="生成进度">
        <p>正文内容</p>
      </CollapsiblePanel>,
    );
    expect(screen.getByRole("button", { name: /生成进度/ }).getAttribute("aria-expanded")).toBe(
      "false",
    );
  });

  it("坏数据（非布尔）回落默认展开，不炸", () => {
    localStorage.setItem("k-bad", JSON.stringify("nope"));
    render(
      <CollapsiblePanel storageKey="k-bad" title="执行日志">
        <p>正文内容</p>
      </CollapsiblePanel>,
    );
    expect(screen.getByRole("button", { name: /执行日志/ }).getAttribute("aria-expanded")).toBe(
      "true",
    );
  });
});
