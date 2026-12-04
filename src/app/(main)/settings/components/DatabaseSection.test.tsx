/**
 * 数据库分区的主操作、状态查询失败与在途层级（#5965）。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/components/studio/logs/RuntimeLogBox", () => ({
  RuntimeLogBox: () => null,
}));

import { DatabaseSection } from "./DatabaseSection";

afterEach(cleanup);

type DatabaseController = Parameters<typeof DatabaseSection>[0]["c"];

function controller(overrides: Partial<DatabaseController> = {}): DatabaseController {
  return {
    dbStudioLog: {
      active: false,
      refresh: () => Promise.resolve(),
      segments: [],
      selectSession: () => undefined,
      sessionId: null,
      sessions: [],
      text: "",
      total: 0,
      truncated: false,
      windowed: false,
    },
    dbStudioOpening: false,
    dbStudioStarting: false,
    dbStudioStatus: { port: 4983, starting: false, up: false },
    dbStudioStatusError: null,
    dbStudioStopping: false,
    openDbStudio: vi.fn(() => Promise.resolve()),
    retryDbStudioStatus: vi.fn(),
    startDbStudio: vi.fn(() => Promise.resolve()),
    stopDbStudio: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
}

function hasSolidClass(el: HTMLElement): boolean {
  return el.className.split(/\s+/).includes("bg-primary-500");
}

describe("DatabaseSection 的主操作（#5965）", () => {
  it("运行时「打开查看」是唯一 primary-solid，「关闭」降为次要", () => {
    render(
      <DatabaseSection
        c={controller({ dbStudioStatus: { port: 4983, starting: false, up: true } })}
      />,
    );
    const open = screen.getByRole("button", { name: "打开查看" });
    const close = screen.getByRole("button", { name: "关闭 Drizzle Studio" });
    expect(hasSolidClass(open)).toBe(true);
    expect(hasSolidClass(close)).toBe(false);
  });

  it("未运行时「启动」是 primary-solid，「打开 / 关闭」不是", () => {
    render(<DatabaseSection c={controller()} />);
    expect(hasSolidClass(screen.getByRole("button", { name: "启动 Drizzle Studio" }))).toBe(true);
    expect(hasSolidClass(screen.getByRole("button", { name: "打开查看" }))).toBe(false);
    expect(hasSolidClass(screen.getByRole("button", { name: "关闭 Drizzle Studio" }))).toBe(false);
  });

  it("启动中实心降为软底，不再只靠 disabled 透明度", () => {
    render(<DatabaseSection c={controller({ dbStudioStarting: true })} />);
    expect(hasSolidClass(screen.getByRole("button", { name: "启动中…" }))).toBe(false);
  });

  it("状态查询失败时显示原因与重试，启动仍可点", () => {
    const retry = vi.fn();
    render(
      <DatabaseSection
        c={controller({
          dbStudioStatus: null,
          dbStudioStatusError: "探测崩溃",
          retryDbStudioStatus: retry,
        })}
      />,
    );
    expect(screen.getByText(/状态读取失败：探测崩溃/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试查询" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(hasSolidClass(screen.getByRole("button", { name: "启动 Drizzle Studio" }))).toBe(true);
  });
});
