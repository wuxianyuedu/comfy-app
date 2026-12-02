import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ModelTestJsonIssues } from "./ModelTestJsonIssues";
import type { JsonApplyIssue } from "./hooks/use-model-test-json";

afterEach(cleanup);

const ISSUES: Array<JsonApplyIssue> = [
  { key: "seede", reason: "unknown" },
  { key: "duration", reason: "unsupported" },
  { key: "seed", reason: "invalid-type" },
  { key: "negative", reason: "empty" },
];

const JSON_TEXT = JSON.stringify(
  { inputs: { prompt: "p", seede: "1", duration: "5", seed: 42, negative: "" } },
  null,
  2,
);

describe("ModelTestJsonIssues（#5710）", () => {
  it("逐键列出原因，点键名定位回 JSON 文本框的对应位置", () => {
    render(
      <>
        <textarea defaultValue={JSON_TEXT} id="model-test-json" />
        <ModelTestJsonIssues
          confirmLabel="仍按已识别参数生成"
          issues={ISSUES}
          jsonText={JSON_TEXT}
          onConfirm={vi.fn()}
          onDismiss={vi.fn()}
        />
      </>,
    );

    expect(screen.getByText("4 个键不会生效")).toBeTruthy();
    expect(screen.getByText(/未知参数/)).toBeTruthy();
    expect(screen.getByText(/当前模式不支持/)).toBeTruthy();
    expect(screen.getByText(/类型不符/)).toBeTruthy();
    expect(screen.getByText(/空值未生效/)).toBeTruthy();

    const textarea = screen.getByRole("textbox");
    expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
    if (!(textarea instanceof HTMLTextAreaElement)) {
      throw new Error("JSON 文本框不存在");
    }
    fireEvent.click(screen.getByRole("button", { name: "seede" }));
    expect(document.activeElement).toBe(textarea);
    const index = JSON_TEXT.indexOf('"seede"');
    expect(textarea.selectionStart).toBe(index);
    expect(textarea.selectionEnd).toBe(index + '"seede"'.length);
  });

  it("确认 / 返回修正两个出口各自回调", () => {
    const onConfirm = vi.fn();
    const onDismiss = vi.fn();
    render(
      <ModelTestJsonIssues
        confirmLabel="仍按已识别参数生成"
        issues={ISSUES}
        jsonText={JSON_TEXT}
        onConfirm={onConfirm}
        onDismiss={onDismiss}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "仍按已识别参数生成" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "返回修正" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("没有可继续的值时只给「返回修正」，不摆确认按钮", () => {
    render(
      <ModelTestJsonIssues
        issues={ISSUES}
        jsonText={JSON_TEXT}
        onConfirm={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "返回修正" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /仍按已识别参数/ })).toBeNull();
  });
});
