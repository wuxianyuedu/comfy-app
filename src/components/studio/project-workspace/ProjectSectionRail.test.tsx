/**
 * 项目左侧阶段栏的「数据不可用」契约（#6038）：读取中 / 读失败时不冒充
 * 「进行中」，副标题与编号都显示占位；数据可用后恢复真实阶段。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { deriveProjectOverview } from "~/lib/production/project-home";
import { DEFAULT_PRODUCTION_PROGRESS } from "~/lib/production/progress";
import { toRunView } from "~/lib/production/run-types";

import { ProjectSectionRail } from "./ProjectSectionRail";

afterEach(cleanup);

const overview = deriveProjectOverview(toRunView(null), DEFAULT_PRODUCTION_PROGRESS);

describe("ProjectSectionRail 的状态不可用分支（#6038）", () => {
  it("不可用时阶段副标题显示占位，且不出现「进行中」与编号", () => {
    render(
      <ProjectSectionRail
        current="overview"
        onDelete={vi.fn()}
        onSelect={vi.fn()}
        overview={overview}
        unavailable
      />,
    );
    expect(screen.queryByText("进行中")).toBeNull();
    expect(screen.queryByText("1")).toBeNull();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("数据可用后恢复真实阶段状态", () => {
    render(
      <ProjectSectionRail
        current="overview"
        onDelete={vi.fn()}
        onSelect={vi.fn()}
        overview={overview}
        unavailable={false}
      />,
    );
    expect(screen.getAllByText("进行中").length).toBeGreaterThan(0);
  });
});
