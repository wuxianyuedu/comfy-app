/**
 * 参考图职责与禁带分区（ISSUE #5327）：逐槽职责、禁带文案与注解预览的接线契约。
 */
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ShotReferenceRolesSection } from "./ShotReferenceRolesSection";

describe("ShotReferenceRolesSection", () => {
  it("无参考图时给引导", () => {
    render(<ShotReferenceRolesSection images={[]} onChange={vi.fn()} rawRoles={[]} />);
    expect(screen.getByText(/先在「参考图与职责」上传/)).toBeTruthy();
  });

  it("逐槽选职责写回列表，并显示该职责禁带项与注解", () => {
    const onChange = vi.fn();
    render(
      <ShotReferenceRolesSection
        images={["a.png", "b.png"]}
        onChange={onChange}
        rawRoles={["identity", "texture"]}
      />,
    );
    // 两槽各五个职责按钮；把第 2 槽改成背景
    const all = screen.getAllByText("背景");
    expect(all.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(all[1]!);
    expect(onChange).toHaveBeenCalledWith(["identity", "background"]);
    expect(
      screen.getAllByText((_, element) =>
        (element?.textContent ?? "").includes("人物、场景布局与形状"),
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText(/@image_1=identity/)).toBeTruthy();
    cleanup();
  });
});
