## Added

- **新判据：`cn()` 静默丢类（硬闸，`check-cn-lost-classes.cjs`）** —— `~/lib/utils` 的
  `cn()` 按**冲突组**合并实参，于是「同一个维度写了两档、后写的赢、前者消失」这件事
  完全静默：不报错、不警告，构建与类型都过，只有盯渲染结果才看得出来。判据逐个
  `<Button>` / `<ButtonLink>` 问一遍「调用处写的这个类，在它该赢的位置上还赢不赢得了」
  —— 对照面取自 `button.tsx` 自己那份 `cva` 表（逐变体拼成「基串 + 该变体 +
  `size: "default"`」），取不到 `cn` 或读不到基元时**退 2**（没有结论，不是「没有违规」）。
  挂 pre-commit 的 D0 档（`--staged`），纯读文件、零网络、零子进程。

## Fixed

- **素材库「新建子目录」行的边框色被自己吃掉（#6230）** ——
  `AssetFolderTree` 那条行同一串里写了 `hover:border-primary-500/40` **和**
  `hover:border-border`，两者落在同一个冲突组、后者赢，于是悬停时高亮边框写了两遍
  只剩一遍（读代码以为有品牌色描边，渲染出来是灰的）。删掉多余的那一档。

## Changed

- **把 `className` 的位置写进过账表（规范 16 §16.2.3.3 / §16.8 + `button.tsx` 文件头）** ——
  `Button` 现在写成 `cn(buttonVariants({ variant, size, className }))`，`className` 是
  `cva()` 的**最后一个实参**，合并序列里排在基串 / 变体 / 尺寸之后，同组时赢的是调用处。
  这条位置**必须留在原处**：改回 `cn(className, buttonVariants(…))` 会让视图层几十处
  `text-2xs` / `px-2` 一类覆盖整片失效，且不报错 —— 新判据守的就是这一格。
