import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ModelTestUnencapsulatedNotice } from "./ModelTestUnencapsulatedNotice";

afterEach(cleanup);

describe("ModelTestUnencapsulatedNotice（#5713）", () => {
  it("列出未封装条数与直达入口，点击把工作流 id 交回调用方", () => {
    const onOpen = vi.fn();
    render(
      <ModelTestUnencapsulatedNotice
        onOpen={onOpen}
        workflows={[
          { id: "wf-1", name: "z-image" },
          { id: "wf-2", name: "agnes-image" },
        ]}
      />,
    );

    expect(screen.getByText("2 个工作流未完成工坊封装，暂不可测")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "z-image · 去封装" }));
    expect(onOpen).toHaveBeenCalledWith("wf-1");
  });

  it("超过 3 条只铺前 3 个入口，并给出总数提示", () => {
    render(
      <ModelTestUnencapsulatedNotice
        onOpen={vi.fn()}
        workflows={[
          { id: "wf-1", name: "a" },
          { id: "wf-2", name: "b" },
          { id: "wf-3", name: "c" },
          { id: "wf-4", name: "d" },
        ]}
      />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(screen.getByText("等 4 个，其余在库内查看")).toBeTruthy();
  });

  it("没有未封装工作流时不渲染", () => {
    const { container } = render(<ModelTestUnencapsulatedNotice onOpen={vi.fn()} workflows={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
