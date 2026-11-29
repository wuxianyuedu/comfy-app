/**
 * 生成选段分区（ISSUE #5328）：选段增删改、第一段采用标识与边界校验的接线契约。
 */
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ShotSegmentsSection } from "./ShotSegmentsSection";

describe("ShotSegmentsSection", () => {
  it("无选段给整段说明与添加入口；添加写回第一段", () => {
    const onChange = vi.fn();
    render(<ShotSegmentsSection onChange={onChange} segments={[]} />);
    expect(screen.getByText(/成片使用整段/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /添加选段/ }));
    expect(onChange).toHaveBeenCalledWith([{ end: 2, purpose: "", start: 0 }]);
    cleanup();
  });

  it("多段时第一段标为成片采用，终点≤起点给提示，移除写回剩余", () => {
    const onChange = vi.fn();
    const segments = [
      { end: 3, purpose: "开场", start: 0 },
      { end: 1, purpose: "挂断", start: 2 },
    ];
    render(<ShotSegmentsSection onChange={onChange} segments={segments} />);
    expect(screen.getByText("成片采用此段")).toBeTruthy();
    expect(screen.getByText("终点必须大于起点")).toBeTruthy();
    const remove = screen.getAllByRole("button", { name: "移除" });
    fireEvent.click(remove[0]!);
    expect(onChange).toHaveBeenCalledWith([{ end: 1, purpose: "挂断", start: 2 }]);
  });
});
