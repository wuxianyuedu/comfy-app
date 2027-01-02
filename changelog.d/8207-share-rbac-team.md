## Fixed

- 分享预览水印显式解析并传入 CJK 字体（优先 `COMFYAPP_WATERMARK_FONT`，其次各平台系统中文字体），缺少字体时记录错误并给出可读提示，不再在 Windows 静默渲染豆腐块；新增真实 ffmpeg 中文渲染冒烟测试。
- 分享导出评审包统一要求项目 `edit` 权限，`share.create` 按 `objectType` 归属到项目/镜头对象作用域，阻止只有项目查看权的成员通过分享接口导出整项目评审包，并记录 `permission_denied` 审计。
- 分享链接基址改读独立配置 `SHARE_PUBLIC_BASE_URL`，兼容非环回请求 `Origin`，都不可用时返回相对 `/share/<token>`，不再把桌面独立运行注入的环回 `BETTER_AUTH_URL` 当作分享地址。
- `share.revoke` 归入 `edit` 动作并按分享链接归属校验：创建者可撤销自己的链接，项目管理员可按项目权限撤销，其他成员越权撤销被拒绝并写审计。
- 团队协作的数据读取按项目行定位：项目成员可操作运行控制、提交与审批变更单、导入评审包，变更单与审计可按项目查看全部成员记录，生产行仍保持项目 owner 归属。
- `teamRoleAssignment` 增加 `(userId, scopeType, scopeId)` 唯一索引与存量重复清洗，`assignRole` 改为原子 upsert，`revokeRole` 按三元组清干净，鉴权读取按更新时间排序并去重。
