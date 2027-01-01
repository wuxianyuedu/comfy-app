/* `MediaCompare` 的判据：三档都在、切档换的是**同一对图**；分隔线位置只由键盘/拖动改，
 * 且不会越界；原图候选多于一条时给下拉、只有一条时不给（下拉是切换器不是装饰）。 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { MediaCompare } from "./media-compare";

afterEach(cleanup);

const BEFORE = [
  { label: "原图 1", src: "https://x/a.png" },
  { label: "原图 2", src: "https://x/b.png" },
];
const AFTER = "https://x/out.png";

const handle = () => screen.getByRole("slider", { name: "拖动对比分隔线" });

describe("MediaCompare", () => {
  it("默认分隔线档：位置 50，方向键一步 2 个点", () => {
    render(<MediaCompare after={AFTER} before={BEFORE} />);
    expect(handle().getAttribute("aria-valuenow")).toBe("50");
    fireEvent.keyDown(handle(), { key: "ArrowRight" });
    expect(handle().getAttribute("aria-valuenow")).toBe("52");
    fireEvent.keyDown(handle(), { key: "ArrowLeft" });
    fireEvent.keyDown(handle(), { key: "ArrowLeft" });
    expect(handle().getAttribute("aria-valuenow")).toBe("48");
  });

  it("不越界：连按左键停在 0，连按右键停在 100", () => {
    render(<MediaCompare after={AFTER} before={BEFORE} />);
    for (let i = 0; i < 40; i += 1) {
      fireEvent.keyDown(handle(), { key: "ArrowLeft" });
    }
    expect(handle().getAttribute("aria-valuenow")).toBe("0");
    for (let i = 0; i < 80; i += 1) {
      fireEvent.keyDown(handle(), { key: "ArrowRight" });
    }
    expect(handle().getAttribute("aria-valuenow")).toBe("100");
  });

  it("切「并排」：两张各自成格，分隔线把手整块撤掉", () => {
    render(<MediaCompare after={AFTER} before={BEFORE} />);
    fireEvent.click(screen.getByRole("radio", { name: "并排" }));
    expect(screen.queryByRole("slider", { name: "拖动对比分隔线" })).toBeNull();
    expect(screen.getAllByText("原图").length).toBeGreaterThan(0);
    expect(screen.getAllByText("结果").length).toBeGreaterThan(0);
  });

  it("切「叠合」：给一条不透明度滑杆，不再有分隔线把手", () => {
    render(<MediaCompare after={AFTER} before={BEFORE} />);
    fireEvent.click(screen.getByRole("radio", { name: "叠合" }));
    /* base-ui 的滑杆把 `aria-label` 挂在根（role=group）上，把手在内层 —— 按标签找。 */
    expect(screen.getByLabelText("结果不透明度")).toBeTruthy();
    expect(screen.queryByRole("slider", { name: "拖动对比分隔线" })).toBeNull();
  });

  it("分隔线 / 叠合档：原图与结果图叠在同一绝对定位层，不排队掉出容器", () => {
    render(<MediaCompare after={AFTER} before={BEFORE} />);
    for (const modeName of ["分隔线", "叠合"]) {
      fireEvent.click(screen.getByRole("radio", { name: modeName }));
      const before = screen.getByAltText("原图");
      const after = screen.getByAltText("生成结果");
      expect(before.className).toContain("absolute");
      expect(after.className).toContain("absolute");
      expect(before.className).toContain("inset-0");
      expect(after.className).toContain("inset-0");
      expect(before.parentElement).toBe(after.parentElement);
    }
  });

  it("两条原图候选 ⇒ 给下拉；切到第二条后「原图」那一侧换地址", () => {
    const { container } = render(<MediaCompare after={AFTER} before={BEFORE} />);
    const combo = screen.getByRole("combobox", { name: "选择原图" });
    expect(combo).toBeTruthy();
    fireEvent.click(combo);
    /* 浮层挂在 body 的 portal 上（不在组件子树里），且 base-ui 认的是 pointer 序列。 */
    const second = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].at(1);
    if (!second) {
      throw new Error("下拉没给出第二个选项");
    }
    fireEvent.pointerDown(second, { button: 0 });
    fireEvent.pointerUp(second, { button: 0 });
    fireEvent.click(second);
    expect(container.querySelector('img[alt="原图"]')?.getAttribute("src")).toBe("https://x/b.png");
  });

  it("只有一条原图 ⇒ 不给下拉（没有可切换的余地就别占位）", () => {
    render(<MediaCompare after={AFTER} before={[BEFORE[0] ?? { label: "原图 1", src: "" }]} />);
    expect(screen.queryByRole("combobox", { name: "选择原图" })).toBeNull();
  });
});
