/**
 * Base UI 的 Slider（edge 对齐）会在 SSR HTML 里输出水合前的内联初始化脚本。
 * 这些脚本由 `PrehydrationScript` 生成，nonce 只从 `CSPProvider` 的 context 读取；
 * 根布局没挂 Provider 时它们不带 nonce，会被 `strict-dynamic` CSP 拦截（ISSUE 7654）。
 */
import { CSPProvider } from "@base-ui/react/csp-provider";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Slider } from "~/components/ui/slider";

const renderSlider = (wrapInCspProvider: boolean): string => {
  const slider = createElement(Slider, { max: 100, min: 0, value: [50] });
  return renderToStaticMarkup(
    wrapInCspProvider ? createElement(CSPProvider, { nonce: "request-nonce" }, slider) : slider,
  );
};

describe("Base UI 水合前内联脚本继承 CSP nonce", () => {
  it("CSPProvider 下 Slider 的内联初始化脚本携带请求 nonce", () => {
    const html = renderSlider(true);
    expect(html).toContain("data-base-ui-slider-control");
    expect(html).toMatch(/<script[^>]*\bnonce="request-nonce"/u);
  });

  it("没有 CSPProvider 时同一段脚本不带 nonce（证明回归来自 Provider）", () => {
    const html = renderSlider(false);
    expect(html).toContain("data-base-ui-slider-control");
    expect(html).not.toMatch(/<script[^>]*\bnonce=/u);
  });
});
