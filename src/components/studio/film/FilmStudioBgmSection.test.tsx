import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { PRESET_TRACKS } from "~/lib/film/bgm-library";
import { FilmStudioBgmSection } from "./FilmStudioBgmSection";

type BgmController = Parameters<typeof FilmStudioBgmSection>[0]["c"];

function controllerWith(overrides: Partial<BgmController> = {}): BgmController {
  return {
    bgmName: "preset:dusk",
    bgmTracks: [...PRESET_TRACKS],
    bgmVolume: 0.35,
    bgmFadeIn: 0,
    bgmFadeOut: 0,
    bgmLoop: true,
    setBgmName: vi.fn(),
    setBgmVolume: vi.fn(),
    setBgmFadeIn: vi.fn(),
    setBgmFadeOut: vi.fn(),
    setBgmLoop: vi.fn(),
    uploadBgmFile: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
}

afterEach(cleanup);

describe("FilmStudioBgmSection", () => {
  it("曲库展示内置预设与循环点，可调音量 / 淡入淡出 / 循环并选择曲目", () => {
    const c = controllerWith();
    render(<FilmStudioBgmSection c={c} />);
    expect(screen.getByText(/背景音乐（曲库）/)).toBeInTheDocument();
    expect(screen.getByText(/80 BPM 温暖和弦循环/)).toBeInTheDocument();
    expect(screen.getByText(/循环点 0s → 12.0s/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("背景音乐音量"), { target: { value: "0.8" } });
    expect(c.setBgmVolume).toHaveBeenCalledWith(0.8);
    fireEvent.change(screen.getByLabelText("背景音乐淡入（秒）"), { target: { value: "1.2" } });
    expect(c.setBgmFadeIn).toHaveBeenCalledWith(1.2);
    fireEvent.change(screen.getByLabelText("背景音乐淡出（秒）"), { target: { value: "2.4" } });
    expect(c.setBgmFadeOut).toHaveBeenCalledWith(2.4);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(c.setBgmLoop).toHaveBeenCalledWith(false);
  });

  it("选了曲库外的旧文件名时仍保留原选择并提示", () => {
    const c = controllerWith({ bgmName: "bgm-old.mp3" });
    render(<FilmStudioBgmSection c={c} />);
    expect(screen.getByText(/曲库找不到/)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "背景音乐曲库" })).toHaveTextContent("bgm-old.mp3");
  });
});
