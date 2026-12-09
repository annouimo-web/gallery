# Gallery

Annouimo 陈列室的独立业务后端。公开展示与私人管理前端归 [website](https://github.com/annouimo-web/website)，业务数据由 Cloudflare D1 保存，长期备份归 [gallery-storage](https://github.com/annouimo-web/gallery-storage)。

## 当前主线

重新研究数据模型和核心业务规则，以 D1 为唯一权威数据源，使用 GitHub 保存完整业务数据的 JSON 快照。Gallery Worker 统一直接备份，日常读写与备份分离。AI 集中维护采用受限脚本，由人提交和确认，执行前自动备份。已开始以核心业务代码记录共识；已确定独立经历、统一数值进度、开始与完成事实、手动维护清单及最小作品元数据；不建设评价功能。核心业务模型及公开边界已基本确定。Website 的第一轮模拟前端已通过人工审核和浏览器测试；计量方式归属作品，开始及再次开始自动加入首页。下一阶段集中建设 Gallery 后端，以 D1 表结构、业务操作和分离的公开/私人接口为主，随后完善备份恢复、受限维护及历史迁移；后端验证后再回到 Website 联调。尚未建设正式后端、接口或迁移程序，导入导出及脚本机制待定。

- [核心业务模型](src/domain/model.ts) · [状态推导](src/domain/state.ts) · [公开范围](src/domain/public.ts) · [业务设计](docs/design.md)
- [组织级架构](https://github.com/annouimo-web/.github/blob/main/docs/architecture.md) · [协作约定](https://github.com/annouimo-web/.github/blob/main/docs/collaboration.md)
- [GitHub 写入性能实验（历史探索）](docs/agents/github-storage-benchmark/README.md)：验证直接写入的可行性，后续选型已改为 D1 权威存储，复用直接写入能力进行 GitHub 备份。
- [旧实现归档](https://github.com/annouimo-web/gallery/tree/eb2d8862c0d339a9902c7cb9c734740305ec756c)：仅用于按需查阅和迁移，旧 Worker 和 D1 在完成迁移前保留。

`dev` 为新后端的长期开发分支；重要阶段经人工明确批准后才合入 `main`。当前 main 为旧实现归档，不代表新后端已上线。
