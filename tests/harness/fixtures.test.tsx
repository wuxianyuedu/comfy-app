import { describe, expect } from "vitest";

import { useToast } from "~/components/studio/panels/ToastProvider";

import { test } from "./fixtures";

const ToastProbe = () => {
  const toast = useToast();
  return (
    <button onClick={() => toast.success("已保存")} type="button">
      ok
    </button>
  );
};

test("harness fixture 提供 fakeIds / fakeClock / tempRepo / renderFeature", ({
  fakeClock,
  fakeIds,
  renderFeature,
  tempRepo,
}) => {
  expect(fakeIds.next()).toBe("id-1");
  expect(fakeClock.advance(1000).toISOString()).toBe("2026-01-01T00:00:01.000Z");
  tempRepo.write("note.txt", "hello\n");
  expect(tempRepo.read("note.txt")).toBe("hello\n");
  const rendered = renderFeature(<ToastProbe />);
  expect(rendered.getByRole("button", { name: "ok" })).toBeTruthy();
});

test("renderFeature 默认包真实 ToastProvider，组件能消费 useToast", ({ renderFeature }) => {
  const rendered = renderFeature(<ToastProbe />);
  expect(rendered.getByText("ok")).toBeTruthy();
});

describe("harness test fixture 可继续派生", () => {
  const custom = test.extend<{ answer: number }>({
    // oxlint-disable-next-line no-empty-pattern -- vitest fixture 签名要求空模式解构占位
    answer: async ({}, provide) => {
      await provide(42);
    },
  });
  custom("派生 fixture 可用", ({ answer, fakeIds }) => {
    expect(answer).toBe(42);
    expect(fakeIds.next()).toBe("id-1");
  });
});
