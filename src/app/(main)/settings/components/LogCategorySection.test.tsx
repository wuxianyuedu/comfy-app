/**
 * 日志分类分区的分组标题（#5970）：来源 / 行距 / 元信息列三组都能先定位再拨。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LOG_CATEGORY_FILTERS } from "~/components/studio/logs/log-types";

import { LogCategorySection } from "./LogCategorySection";

afterEach(cleanup);

describe("LogCategorySection 的分组（#5970）", () => {
  it("三组各有组标题，七个来源开关与一枚元信息开关都在", () => {
    render(<LogCategorySection />);
    for (const title of ["显示的日志来源", "日志行距", "显示元信息列"]) {
      expect(screen.getByText(title, { exact: true })).toBeInTheDocument();
    }
    expect(screen.getAllByRole("switch")).toHaveLength(LOG_CATEGORY_FILTERS.length + 1);
  });
});
