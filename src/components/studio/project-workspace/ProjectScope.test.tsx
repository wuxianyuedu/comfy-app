import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ProjectScopeProvider, useScopedProjectId } from "./ProjectScope";

const Probe = () => {
  return <span>{useScopedProjectId() ?? "none"}</span>;
};

afterEach(cleanup);

describe("ProjectScope", () => {
  it("作用域内返回页签绑定的 projectId", () => {
    render(
      <ProjectScopeProvider projectId="proj-a">
        <Probe />
      </ProjectScopeProvider>,
    );
    expect(screen.getByText("proj-a")).toBeTruthy();
  });

  it("作用域外返回 undefined（调用方自行回落全局活跃项目）", () => {
    render(<Probe />);
    expect(screen.getByText("none")).toBeTruthy();
  });
});
