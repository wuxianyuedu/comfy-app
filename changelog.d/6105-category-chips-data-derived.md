## Fixed

- 装饰库分类 chip 与数据对齐：`ACCESSORY_CATEGORIES` 从 `ACCESSORY_PRESETS` 的 `tags[0]` 派生，不手写常量；`groupOf` 取 `accessoryCategoryOf`；108 条每类都能 chip 点到，18 条「头饰/耳饰/臂饰/胸饰」不再孤儿；搜索 placeholder 与 chip 名同步。正式支持 10 类（原 6 → 10）。
- 脸库补 `groupOf` + `groups`：`FACE_GROUPS` 5 类（脸型眼型 / 表情瞳色 / 发型 / 气质题材 / 代表形象），`faceGroupOf` 按 `FacePreset` id 前缀归类；分类 chip 可按类筛，`useFaceLibrary.selectVisible` + `FaceLibrary.selectVisible` 让「全选本类」生效。
- 服饰库 `COSTUME_CATEGORIES` 从 `COSTUME_PRESETS.map(costumeCategoryOf)` 派生；`TAG_TO_CATEGORY` 细类→粗类（日式/韩式→日韩、科幻→奇幻）；行内 `presetDetails` 显示 `粗类 …`，选「日韩」能看到日式/韩式行；搜索提示 `日韩（日式 + 韩式）`。
