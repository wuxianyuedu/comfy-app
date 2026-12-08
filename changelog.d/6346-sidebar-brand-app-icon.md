## Changed

- **侧栏左上角的品牌位改成矩形，里面换成应用图标本身**（#6346）：以前那一格躺的是
  一张带 `COMFY` 字样的宽扁字标，与任务栏 / 托盘 / 安装包上的图标是两个东西，用户
  得猜「哪个才是这个应用」。现在外框是 `h-12 w-full` 的矩形（图居中、不撑高框子，
  折叠成图标轨时退到 `size-8`），位里那张图取自 `src-tauri/icons/icon.png` 的 128px
  下采样（`public/app-icon.png`，新增判据 `tests/app-icon-source-of-truth.test.ts`
  钉住两边同源）。旧的 `public/brand-logo.svg` 退役；「设置 → 外观 → 品牌图」的自定义
  与恢复默认行为不变。

重新生成 `public/app-icon.png`（换了壳图标就必须跑一次）：

```bash
python3 -c "from PIL import Image; \
  Image.open('src-tauri/icons/icon.png').convert('RGBA') \
    .resize((128,128), Image.LANCZOS).save('public/app-icon.png', optimize=True)"
```
