## Fixed

- **状态徽标收敛到四档语义色**（ISSUE #6106）：角色库卡片的「生成中」不再借品牌紫
  （改 info），原型徽标与特征标签改走 `Badge variant="secondary"`（与详情弹窗一致），
  成片镜头行的 `STATUS_BADGE` 排队改 warning、生成中改 info，消息中心「更新」改 info、
  「信息」退到中性灰。品牌紫只留给「选中 / 强调」。
