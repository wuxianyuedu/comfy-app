## Fixed

- `WORKSPACE_VIEWS` 白名单漏了六个既有资源库页（ISSUE #5335）：`assets` / `characters` / `style` /
  `face` / `costumes` / `accessories` 存过页签后会被 `parseWorkspaceTabs` 整份丢弃，`navigateTo` 也被静默收敛。
  连同 #5331 新增的 `referenceLibrary` 一并登记（唯一口径即这份表），并补回归用例判七个库页的存盘恢复。\n
