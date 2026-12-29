"use client";

/**
 * 外观主题分区（规范 17 §17.2 第③层）：深色 / 浅色二选一，切换即保存。
 *
 * 纯展示：只消费 controller 的 `theme` 与 `setTheme`。
 */

import { useEffect, useState } from "react";

import { Moon, Sun } from "lucide-react";

import { Button } from "~/components/ui/button";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { RadioGroup, RadioGroupItem } from "~/components/ui/radio-group";
import {
  DEFAULT_APPEARANCE,
  DEFAULT_BRAND_LOGO,
  DEFAULT_CODE_FONT,
  DEFAULT_INTERFACE_FONT,
  DEFAULT_TERMINAL_FONT,
  FONT_SCALE_STEPS,
  RADIUS_STEPS,
  readAppearance,
  readBrandLogo,
  restoreBrandLogo,
  saveAppearance,
  saveBrandLogo,
  type AppearancePrefs,
  type AppearanceStep,
} from "~/lib/appearance";
import { subscribeAppEvent } from "~/lib/app-events";
import { readFileAsDataUrl } from "~/lib/file-io";

import { SettingsCard } from "~/components/ui/settings-card";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";
import { FontRow } from "./AppearanceSectionParts";

/** 子分区标题：一行标题 + 一句作用范围，让用户先知道这一组改什么。 */
const GroupHeading = ({ title, description }: { description: string; title: string }) => {
  return (
    <div className="mb-3">
      <h3 className="text-ink text-sm font-semibold">{title}</h3>
      <p className="text-ink-soft mt-1 text-xs leading-relaxed">{description}</p>
    </div>
  );
};
/** 一横向的可选档位（沿用主题那排的 radiogroup 语义，只是尺寸收紧）。 */
const StepRow = ({
  label,
  hint,
  steps,
  value,
  onChange,
}: {
  hint: string;
  label: string;
  onChange: (id: string) => void;
  steps: Array<AppearanceStep>;
  value: string;
}) => {
  return (
    <div className="mt-5">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <span className="text-ink text-sm font-semibold">{label}</span>
        <span className="text-ink-soft text-xs">{hint}</span>
      </div>
      {/* 同主题卡：单选组的方向键契约由 `RadioGroup` 基元给（见上面那段注释）。 */}
      <RadioGroup
        aria-label={label}
        className="flex flex-wrap gap-2"
        onValueChange={onChange}
        value={value}
      >
        {steps.map((step) => (
          <RadioGroupItem
            key={step.id}
            nativeButton
            render={
              <Button
                /* 同主题卡：小圆点选中指示器在药丸形态只会叠在文字上，隐藏。 */
                className="data-checked:border-primary data-checked:bg-primary-soft data-checked:text-primary-strong data-checked:hover:border-primary data-checked:hover:bg-primary-soft data-checked:hover:text-primary-strong data-unchecked:border-border data-unchecked:text-ink-muted data-unchecked:hover:border-border-strong data-unchecked:hover:text-ink aspect-auto! size-auto! rounded-lg border px-3 py-1.5 text-xs **:data-[slot=radio-group-indicator]:hidden"
                size="sm"
                variant="ghost"
              />
            }
            value={step.id}
          >
            {step.label}
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </div>
  );
};

function brandPickerPropsOf(input: ReturnType<typeof useFilePicker>["inputProps"]) {
  return {
    ...(input.accept === undefined ? {} : { accept: input.accept }),
    ...(input.inputProps === undefined ? {} : { inputProps: input.inputProps }),
    ...(input.multiple === undefined ? {} : { multiple: input.multiple }),
    handleRef: input.handleRef,
    onPick: input.onPick,
  };
}

export const AppearanceSection = ({ c }: { c: ReadySettingsPageController }) => {
  /* 已保存的外观偏好。读取放在挂载之后：localStorage 在 SSR 阶段不存在，直接当
     useState 初值会让服务端与首帧不一致（选中态跳变）。 */
  const [prefs, setPrefs] = useState<AppearancePrefs>(DEFAULT_APPEARANCE);
  const [notPersisted, setNotPersisted] = useState(false);
  useEffect(() => {
    /* 延到提交之后（与 `TopBar` / `workspace/page.tsx` 同一做法）：effect 体内同步
       setState 会触发级联渲染。 */
    const t = setTimeout(() => {
      setPrefs(readAppearance());
    }, 0);
    return () => {
      clearTimeout(t);
    };
  }, []);

  /* 品牌图与其余偏好分开存续（data URL 可能很大，不进 appearance 那份 JSON）。
     首帧用内置图，挂载后读本机；侧栏那边换图时经应用事件同步到这里。 */
  const [brandLogo, setBrandLogo] = useState<string>(DEFAULT_BRAND_LOGO);
  const [brandNotPersisted, setBrandNotPersisted] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      setBrandLogo(readBrandLogo());
    }, 0);
    const off = subscribeAppEvent("comfyapp:brand-logo-changed", () => {
      setBrandLogo(readBrandLogo());
    });
    return () => {
      clearTimeout(t);
      off();
    };
  }, []);

  const onPickBrandLogo = (file: File) => {
    void readFileAsDataUrl(file).then((dataUrl) => {
      setBrandLogo(dataUrl);
      setBrandNotPersisted(!saveBrandLogo(dataUrl));
    });
  };
  const brandPicker = useFilePicker({ accept: "image/*", onPick: onPickBrandLogo });
  const onRestoreBrandLogo = () => {
    setBrandLogo(DEFAULT_BRAND_LOGO);
    setBrandNotPersisted(!restoreBrandLogo());
  };

  const update = (patch: Partial<AppearancePrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    /* 写不进存储（隐私模式等）时变量仍然生效，只是下次打开回到默认 ——
       这件事必须让用户看见，不能静默。 */
    setNotPersisted(!saveAppearance(next));
  };
  return (
    <SettingsCard>
      <section className="border-border-subtle border-t pt-5 first:border-t-0 first:pt-0">
        <GroupHeading
          description="选择深色或浅色；切换即时生效并自动保存，也可从顶部导航栏的太阳 / 月亮按钮切换。"
          title="主题"
        />
        {/* role/方向键契约/roving tabindex 由 `RadioGroup` 基元下发，不手写。
          选中档必须自带与常态同值的 `data-checked:hover:`（规范 16 §16.2.4.75）：
          `data-checked:*` 经 `:where()` 是零特异性 (0,1,0)，输给 `ghost` 无条件的
          `hover:bg-muted` (0,2,0)，已选中项悬停会被改回「未选中」。
          修法就地钉而不是换 `SelectChip`：那会丢掉 RadioGroup 的方向键契约。 */}
        <RadioGroup
          aria-label="主题外观"
          className="grid max-w-md grid-cols-2 gap-3"
          onValueChange={(raw) => {
            /* 基元的 `onValueChange` 出参是 `any`：先落 `unknown`，再按字面量收窄。 */
            const v: unknown = raw;
            if (v === "dark" || v === "light") {
              c.setTheme(v);
            }
          }}
          value={c.theme}
        >
          {(
            [
              {
                value: "dark",
                label: "深色",
                Icon: Moon,
                hint: "适合低光环境",
              },
              {
                value: "light",
                label: "浅色",
                Icon: Sun,
                hint: "明亮、高对比",
              },
            ] as const
          ).map(({ value, label, Icon, hint }) => (
            <RadioGroupItem
              key={value}
              /* 整卡可点选项：基元尺寸全部归还调用处 —— 基类是小圆点形态（`size-4`+`aspect-square`），
               必须连宽度与宽高比一起还（`size-auto!`/`aspect-auto!`），否则宽度仍 16px、卡片被压竖排。
               基元的中心圆点指示器是小圆点形态用的；此处选中态已由边框+底色表达，圆点隐藏
               （选中实心底自 ISSUE #3553 起已下沉到 Indicator 层，卡片形态不再被基元根的
               `data-checked:bg-primary` 填紫，调用方无需再写覆盖 hack）。 */
              nativeButton
              render={
                <Button
                  className="data-checked:border-primary data-checked:bg-primary-soft data-checked:text-ink data-checked:hover:border-primary data-checked:hover:bg-primary-soft data-checked:hover:text-ink data-unchecked:border-border data-unchecked:bg-surface-row data-unchecked:text-ink-muted data-unchecked:hover:border-border-strong data-unchecked:hover:text-ink aspect-auto! size-auto! flex-col items-start justify-start gap-1.5 rounded-xl border p-4 text-left whitespace-normal transition-colors **:data-[slot=radio-group-indicator]:hidden"
                  variant="ghost"
                />
              }
              value={value}
            >
              <span className="flex items-center gap-2 text-sm font-semibold">
                <Icon className="text-primary" size={20} />
                {label}
              </span>
              <span className="text-xs">{hint}</span>
            </RadioGroupItem>
          ))}
        </RadioGroup>
      </section>

      {/* 侧栏顶部的品牌图（#4813 复评）：换图入口从侧栏图标挪到这里。
          图片存本机 localStorage（与圆角/字体分开存续），不上传、不入库。
          默认那张是**应用图标本身**（#6346），与任务栏 / 托盘上那一枚同源。 */}
      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading
          description="侧栏左上角的图片（默认就是应用图标），点击可回主页；只存本机，不上传、不入库。"
          title="品牌图"
        />
        <div className="flex flex-wrap items-center gap-3">
          <MediaThumbnail
            alt="当前品牌图"
            as="image"
            className="border-border bg-background size-12 rounded-lg border object-contain"
            fallback="none"
            src={brandLogo}
          />
          <Button onClick={brandPicker.open} size="sm" type="button" variant="outline">
            选择图片
          </Button>
          <Button onClick={onRestoreBrandLogo} size="sm" type="button" variant="ghost">
            恢复默认
          </Button>
          <FilePicker {...brandPickerPropsOf(brandPicker.inputProps)} />
        </div>
      </section>

      {/* 圆角与标题字阶各只改一个全局 CSS 变量（--radius / --font-scale）；
          具体数值留在 globals.css 一处，这里不重复定义基准。 */}
      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading
          description="统一调整圆角与标题字号；正文与小号文字不随标题字阶变化。"
          title="字号与圆角"
        />
        <StepRow
          hint="影响卡片、按钮、输入框等所有圆角。"
          label="圆角"
          onChange={(id) => {
            update({ radius: id });
          }}
          steps={RADIUS_STEPS}
          value={prefs.radius}
        />
        <StepRow
          hint="只影响各级标题；正文与小号文字保持原尺寸，不随这一档变化。"
          label="标题字阶"
          onChange={(id) => {
            update({ fontScale: id });
          }}
          steps={FONT_SCALE_STEPS}
          value={prefs.fontScale}
        />
      </section>

      {/* 字体三档按 #3784 的口径：**每档只配一种字体**（单行输入框），整条栈 =
          这一种 + 固定回退尾（中文回退等不需要用户操心）。每档各带「恢复默认」：
          把该档回落到 globals.css 的原值。 */}
      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading
          description="界面 / 代码 / 终端三档各配一种字体；每档只影响对应区域，系统回退固定。"
          title="字体"
        />
        <FontRow
          defaultValue={DEFAULT_INTERFACE_FONT}
          hint="自定义整个界面使用的字体。西文 / 中文两个部分各配一种；系统回退固定。"
          label="界面字体"
          onChange={(value) => {
            update({ interfaceFont: value });
          }}
          onReset={() => {
            update({ interfaceFont: DEFAULT_INTERFACE_FONT });
          }}
          tier="interface"
          value={prefs.interfaceFont}
        />
        <FontRow
          defaultValue={DEFAULT_CODE_FONT}
          hint="自定义代码块使用的字体。等宽首选配一种；通用回退固定。"
          label="代码字体"
          onChange={(value) => {
            update({ codeFont: value });
          }}
          onReset={() => {
            update({ codeFont: DEFAULT_CODE_FONT });
          }}
          tier="code"
          value={prefs.codeFont}
        />
        <FontRow
          defaultValue={DEFAULT_TERMINAL_FONT}
          hint="自定义终端使用的字体（等宽展示）。等宽首选 / 中文字体各配一种；通用回退固定。"
          label="终端字体"
          onChange={(value) => {
            update({ terminalFont: value });
          }}
          onReset={() => {
            update({ terminalFont: DEFAULT_TERMINAL_FONT });
          }}
          tier="terminal"
          value={prefs.terminalFont}
        />
      </section>
      {(notPersisted || brandNotPersisted) && (
        <p className="text-warning-strong mt-3 text-xs">
          浏览器拒绝了本地存储：本次设置立即生效，但下次打开会回到默认值。
        </p>
      )}
    </SettingsCard>
  );
};
