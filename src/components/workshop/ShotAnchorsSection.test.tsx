/**
 * 跨镜五锚分区（ISSUE #5329）：五字段输入、相邻镜漂移提示与一键复制的接线契约。
 */
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ShotAnchorsSection } from "./ShotAnchorsSection";

describe("ShotAnchorsSection", () => {
  it("无上一镜时不给复制入口，输入写回五锚字段", () => {
    const onChange = vi.fn();
    render(<ShotAnchorsSection allShots={[{}]} anchors={{}} index={0} onChange={onChange} />);
    expect(screen.queryByRole("button", { name: /从上一镜复制/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("光照"), { target: { value: "暖光左打" } });
    expect(onChange).toHaveBeenCalledWith({ light: "暖光左打" });
    cleanup();
  });

  it("上一镜有锚时给复制入口，当前镜同锚不同给漂移提示", () => {
    const onChange = vi.fn();
    render(
      <ShotAnchorsSection
        allShots={[{ anchors: { light: "暖光左打" } }, {}]}
        anchors={{ light: "冷光右打" }}
        index={1}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("button", { name: /从上一镜复制/ })).toBeTruthy();
    expect(screen.getByText(/与上一镜不一致/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /从上一镜复制/ }));
    expect(onChange).toHaveBeenCalledWith({ light: "暖光左打" });
  });
});
