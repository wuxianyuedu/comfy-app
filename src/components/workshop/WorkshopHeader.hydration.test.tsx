/**
 * 工坊顶栏项目名 hydration 一致性（ISSUE #5348）：SSR 首帧与 CSR hydration 首帧
 * 必须渲染同一个文本（默认名），挂载后才切到真实草稿名。
 */
import { renderToString } from "react-dom/server";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { WorkshopHeader } from "./WorkshopHeader";
import type { HealthRow } from "./stage-config";

afterEach(cleanup);

function renderWithTitle(title: string) {
  const props = { health: [] as Array<HealthRow>, progressPct: 0, title };
  return { props, html: renderToString(<WorkshopHeader {...props} />) };
}

describe("WorkshopHeader 项目名 hydration（ISSUE #5348）", () => {
  it("服务端首帧固定渲染默认名，不含来自 localStorage 的真实名", () => {
    const { html } = renderWithTitle("小满的漫剧");
    expect(html).toContain("未命名项目");
    expect(html).not.toContain("小满的漫剧");
  });

  it("客户端挂载后切到真实名", () => {
    render(<WorkshopHeader health={[]} progressPct={0} title="小满的漫剧" />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("小满的漫剧");
  });
});
