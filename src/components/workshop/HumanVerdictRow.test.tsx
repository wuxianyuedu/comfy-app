// 人工裁决行：角色卡否决时选处理方式（#2623）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { HumanVerdictRow } from "./HumanVerdictRow";

afterEach(cleanup);

const MODE_OPTIONS = [
  { label: "重提取", value: "reextract" },
  { label: "定向改写", value: "rewrite" },
];

describe("HumanVerdictRow 的否决处理方式（#2623）", () => {
  it("默认重提取；切到定向改写后否决，mode 跟着走", async () => {
    const onSubmit = vi.fn(() => Promise.resolve());
    render(<HumanVerdictRow modeOptions={MODE_OPTIONS} onSubmit={onSubmit} verdict={null} />);

    fireEvent.click(screen.getByRole("button", { name: "否决" }));
    await expect.poll(() => onSubmit.mock.calls.at(-1)).toEqual([false, "", "reextract"]);

    await userEvent.click(screen.getByRole("button", { name: "定向改写" }));
    fireEvent.click(screen.getByRole("button", { name: "否决" }));
    await expect.poll(() => onSubmit.mock.calls.at(-1)).toEqual([false, "", "rewrite"]);
  });

  it("人通过时不带 mode", async () => {
    const onSubmit = vi.fn(() => Promise.resolve());
    render(<HumanVerdictRow modeOptions={MODE_OPTIONS} onSubmit={onSubmit} verdict={null} />);
    fireEvent.click(screen.getByRole("button", { name: "通过" }));
    await expect.poll(() => onSubmit.mock.calls.at(-1)).toEqual([true, "", undefined]);
  });
});
