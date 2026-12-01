/**
 * 局部重绘区域框选（ISSUE #5506 local-redraw）：归一 0~1、不发起 IO、确认前不可用。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ReworkRegionPicker } from "~/components/workshop/ReworkRegionPicker";

afterEach(cleanup);

describe("ReworkRegionPicker", () => {
  it("初始：提示拖动框选，「局部重绘此区域」不可用；取消触发 onCancel", () => {
    let cancelled = 0;
    render(
      <ReworkRegionPicker
        onCancel={() => {
          cancelled += 1;
        }}
        onConfirm={() => undefined}
        src="/api/video/a.mp4"
      />,
    );
    expect(screen.getByRole("application", { name: "拖动框选局部重绘区域" })).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "局部重绘此区域" });
    expect(confirm instanceof HTMLButtonElement && confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(cancelled).toBe(1);
  });
});
