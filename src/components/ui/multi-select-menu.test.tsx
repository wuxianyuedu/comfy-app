// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MultiSelectMenu } from "./multi-select-menu";

const OPTIONS = [
  { label: "磁盘", value: "disk" },
  { label: "官方", value: "official" },
  { label: "云端", value: "cloud" },
];
const COUNTS = { cloud: 7, disk: 3, official: 1 };

function open(label: string) {
  // 触发器的可访问名是 aria-label（覆盖可见文案），按它定位再点开。
  fireEvent.click(screen.getByRole("button", { name: label }));
}

afterEach(cleanup);

describe("MultiSelectMenu", () => {
  it("全勾显示 allLabel；部分显示「已选 N 项」；空显示「未选」", () => {
    const { rerender } = render(
      <MultiSelectMenu
        allLabel="全部来源"
        aria-label="按来源筛选"
        onChange={() => undefined}
        options={OPTIONS}
        selected={["disk", "official", "cloud"]}
      />,
    );
    expect(screen.getByRole("button", { name: "按来源筛选" })).toHaveTextContent("全部来源");

    rerender(
      <MultiSelectMenu
        allLabel="全部来源"
        aria-label="按来源筛选"
        onChange={() => undefined}
        options={OPTIONS}
        selected={["disk"]}
      />,
    );
    expect(screen.getByRole("button", { name: "按来源筛选" })).toHaveTextContent("已选 1 项");

    rerender(
      <MultiSelectMenu
        allLabel="全部来源"
        aria-label="按来源筛选"
        onChange={() => undefined}
        options={OPTIONS}
        selected={[]}
      />,
    );
    expect(screen.getByRole("button", { name: "按来源筛选" })).toHaveTextContent(
      "全部来源（未选）",
    );
  });

  it("取消勾选某项 → onChange 收到按 options 顺序的剩余集合", () => {
    const onChange = vi.fn();
    render(
      <MultiSelectMenu
        allLabel="全部类型"
        aria-label="按类型筛选"
        onChange={onChange}
        options={OPTIONS}
        selected={["disk", "official", "cloud"]}
      />,
    );
    open("按类型筛选");
    fireEvent.click(screen.getByRole("checkbox", { name: /官方/ }));
    expect(onChange).toHaveBeenCalledWith(["disk", "cloud"]);
  });

  it("勾回未选项 → 追加并保持 options 顺序", () => {
    const onChange = vi.fn();
    render(
      <MultiSelectMenu
        allLabel="全部类型"
        aria-label="按类型筛选"
        onChange={onChange}
        options={OPTIONS}
        selected={["disk"]}
      />,
    );
    open("按类型筛选");
    fireEvent.click(screen.getByRole("checkbox", { name: /云端/ }));
    expect(onChange).toHaveBeenCalledWith(["disk", "cloud"]);
  });

  it("部分选中时「全选」把所有值回传", () => {
    const onChange = vi.fn();
    render(
      <MultiSelectMenu
        allLabel="全部类型"
        aria-label="按类型筛选"
        onChange={onChange}
        options={OPTIONS}
        selected={["disk"]}
      />,
    );
    open("按类型筛选");
    fireEvent.click(screen.getByRole("button", { name: "全选" }));
    expect(onChange).toHaveBeenLastCalledWith(["disk", "official", "cloud"]);
  });

  it("计数徽标随选项渲染", () => {
    render(
      <MultiSelectMenu
        allLabel="全部来源"
        aria-label="按来源筛选"
        counts={COUNTS}
        onChange={() => undefined}
        options={OPTIONS}
        selected={["disk"]}
      />,
    );
    open("按来源筛选");
    expect(screen.getByRole("checkbox", { name: /云端/ })).toHaveTextContent("7");
  });
});
