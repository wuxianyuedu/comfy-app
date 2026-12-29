"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { FieldLabel } from "~/components/ui/field";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import { Hint } from "~/components/ui/hint";
import { Input } from "~/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "~/components/ui/select";
import { registerUserFont } from "~/lib/appearance";
import type { FontTier } from "~/lib/appearance";
import { runAsyncAction } from "~/lib/async/async-action";
import {
  currentFontPlatform,
  describeFontPart,
  fontGroupsOf,
  fontPartInView,
  fontPlatformViewOptions,
  fontRoleNote,
  normalizeFontStack,
  slotInputValue,
  stackWithSlotFont,
} from "./appearance-font-helpers";
import type { FontPlatformView, RuntimePlatform } from "./appearance-font-helpers";

export const FontFileLoader = ({
  onLoaded,
  tier,
}: {
  onLoaded: (family: string) => void;
  tier: FontTier;
}) => {
  const busyAction = useBusyAction();
  const { busy } = busyAction;
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handleFile = async (file: File) => {
    setError(null);
    await busyAction.run(() =>
      runAsyncAction(
        async () => {
          onLoaded((await registerUserFont(file, tier)).family);
        },
        {
          failureText: "原因未知",
          report: (kind, detail) => {
            if (kind === "err") {
              setError(
                `字体文件无法加载（${detail}）：请换一个 .ttf / .otf / .woff / .woff2 文件，或确认文件未损坏。`,
              );
            }
          },
        },
      ),
    );
  };
  const picker = useFilePicker({
    accept: ".ttf,.otf,.woff,.woff2",
    onPick: (file) => {
      handleFile(file).catch(() => undefined);
    },
  });
  return (
    <div className="mt-2">
      <div
        className={
          dragOver
            ? "border-primary bg-primary/10 flex items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs"
            : "border-border flex items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs"
        }
        onDragLeave={() => {
          setDragOver(false);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files[0];
          if (file) {
            handleFile(file).catch(() => undefined);
          }
        }}
      >
        <span className="text-ink-muted">拖入字体文件，或</span>
        <Button
          disabled={busy}
          onClick={() => {
            picker.open();
          }}
          size="sm"
          variant="outline"
        >
          {busy ? (
            <>
              <Spinner />
              加载中…
            </>
          ) : (
            "选择文件"
          )}
        </Button>
        <FilePicker
          {...(picker.inputProps.accept === undefined ? {} : { accept: picker.inputProps.accept })}
          {...(picker.inputProps.inputProps === undefined
            ? {}
            : { inputProps: picker.inputProps.inputProps })}
          {...(picker.inputProps.multiple === undefined
            ? {}
            : { multiple: picker.inputProps.multiple })}
          handleRef={picker.inputProps.handleRef}
          onPick={picker.inputProps.onPick}
        />
      </div>
      {error === null ? null : <p className="text-danger-strong mt-1 text-xs">{error}</p>}
    </div>
  );
};

export const FontRow = ({
  label,
  hint,
  value,
  defaultValue,
  onChange,
  onReset,
  tier,
}: {
  defaultValue: string;
  hint: string;
  label: string;
  onChange: (value: string) => void;
  onReset: () => void;
  tier: FontTier;
  value: string;
}) => {
  const isDefault = normalizeFontStack(value) === normalizeFontStack(defaultValue);
  /* 按部分分组陈列 + 每部分一种字体的输入（相关记录与补充意见）：
     默认栈里有哪些字体、各排在第几位一眼可见；每个可配部分各填一种。 */
  const groups = useMemo(() => fontGroupsOf(value, tier), [value, tier]);
  /* 平台视图（相关记录）：栈给各平台各留了回退项，陈列默认只显示运行平台
     会用到的字面，其他平台经下拉切换查看。平台在挂载后判（SSR 无 navigator），
     挂载前不滤 —— 服务端与客户端首帧一致，避免水合错位。 */
  const [platform, setPlatform] = useState<RuntimePlatform | null>(null);
  const [platformView, setPlatformView] = useState<FontPlatformView>("current");
  useEffect(() => {
    /* 延到 effect 之外同步 setState（与上面 prefs 读取同一做法）：effect 体内同步
       setState 会触发级联渲染，也是 react/set-state-in-effect 的命中点。 */
    const t = setTimeout(() => {
      setPlatform(currentFontPlatform());
    }, 0);
    return () => {
      clearTimeout(t);
    };
  }, []);
  const platformOptions = fontPlatformViewOptions(platform);
  const visibleGroups = useMemo(
    () =>
      groups.map((group) => ({
        ...group,
        items:
          platform === null
            ? group.items
            : group.items.filter((item) => fontPartInView(item, platformView, platform)),
      })),
    [groups, platform, platformView],
  );
  return (
    <div className="mt-5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <FieldLabel className="text-ink text-sm font-semibold" htmlFor={`font-${label}`}>
          {label}
        </FieldLabel>
        <Badge variant={isDefault ? "secondary" : "outline"}>
          {isDefault ? "默认字体" : "自定义字体"}
        </Badge>
        <span className="text-ink-soft text-xs">{hint}</span>
      </div>
      {/* 当前栈按部分陈列：每一项都带「什么时候在用」的说明（相关记录补充意见）——
          首项优先使用，其余是各平台缺字时的回退。陈列默认按运行平台过滤（相关记录）：
          本平台 + 内置 + 通用回退直接可见，其他平台用输入行下方的下拉切换查看。 */}
      <div className="border-border bg-surface-row mb-3 flex flex-col gap-1.5 rounded-lg border p-3 text-xs">
        {visibleGroups
          .filter((group) => group.items.length > 0)
          .map((group) => (
            <div className="flex flex-wrap items-start gap-1.5" key={group.slot}>
              <span className="text-ink-muted min-w-24 shrink-0">{group.label}</span>
              <div className="flex flex-wrap gap-1">
                {group.items.map((item, i) => (
                  <Hint key={`${group.slot}-${item}-${i}`} label={item}>
                    <span className="bg-surface-2 text-ink inline-flex items-center gap-1.5 rounded px-1.5 py-0.5">
                      {describeFontPart(item)}
                      <span className="text-ink-muted">{fontRoleNote(item, i === 0)}</span>
                    </span>
                  </Hint>
                ))}
              </div>
            </div>
          ))}
      </div>
      {/* 每个可配部分一个单行输入：每部分一种字体，留空 = 该部分用默认（默认是哪一种
          就写在占位符里，相关记录补充意见）。 */}
      <div className="flex flex-col gap-2">
        {groups
          .filter((group) => group.editable)
          .map((group) => {
            const defaultFirst =
              fontGroupsOf(defaultValue, tier)
                .find((g) => g.slot === group.slot)
                ?.items.find((item) => !item.startsWith("var(")) ?? "";
            const defaultNote = defaultFirst.replaceAll(/^['"]|['"]$/gu, "");
            return (
              <div className="flex items-center gap-2" key={`input-${group.slot}`}>
                <FieldLabel
                  className="text-ink w-24 shrink-0 text-xs"
                  htmlFor={`font-${label}-${group.slot}`}
                >
                  {group.label}
                </FieldLabel>
                <Input
                  aria-label={`${label} · ${group.label}`}
                  className="min-w-0 flex-1"
                  id={`font-${label}-${group.slot}`}
                  onChange={(e) => {
                    const family = e.target.value.trim();
                    onChange(
                      stackWithSlotFont(value, tier, group.slot, family.length > 0 ? family : null),
                    );
                  }}
                  placeholder={
                    defaultNote.length > 0 ? `留空 = 默认（${defaultNote}）` : "留空 = 默认"
                  }
                  value={slotInputValue(value, tier, group.slot)}
                />
              </div>
            );
          })}
      </div>
      {/* 平台切换是「只读陈列」的查看过滤，放到字体输入之后：改字体不必先回答平台。 */}
      <div className="mt-2 flex items-center justify-end gap-2 text-xs">
        <span className="text-ink-muted">查看其他平台</span>
        <Select
          onValueChange={(next) => {
            const found = platformOptions.find((option) => option.value === next);
            if (found !== undefined) {
              setPlatformView(found.value);
            }
          }}
          value={platformView}
        >
          <SelectTrigger aria-label={`${label}陈列平台`} className="min-w-0 text-xs" size="sm">
            {/* base-ui 的 Select.Value 渲染的是 value 本身（`ui/select.test.tsx` 钉过），
                触发器要显示人话就得在这里自己映射成 label。 */}
            {platformOptions.find((option) => option.value === platformView)?.label}
          </SelectTrigger>
          <SelectContent>
            {platformOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-2 md:flex-row md:items-start">
        <Button
          aria-label={`${label}恢复默认`}
          className="shrink-0"
          onClick={onReset}
          size="sm"
          variant="outline"
        >
          恢复默认
        </Button>
      </div>
      <FontFileLoader
        onLoaded={(family) => {
          const firstEditable = fontGroupsOf(value, tier).find((group) => group.editable);
          if (firstEditable) {
            onChange(stackWithSlotFont(value, tier, firstEditable.slot, family));
          }
        }}
        tier={tier}
      />
    </div>
  );
};
