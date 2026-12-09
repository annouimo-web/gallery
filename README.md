# Gallery

Annouimo 陈列室的独立业务后端。公开展示与私人管理前端归 [website](https://github.com/annouimo-web/website)，业务数据由 Cloudflare D1 保存，长期备份归 [gallery-storage](https://github.com/annouimo-web/gallery-storage)。

## 当前主线

新后端已部署至 `annouimo-gallery`，实现日常业务存储、分离的 Worker Service Bindings、原子备份与隔离恢复，以及人工审核的 JSON 修改方案。D1 是权威数据源，GitHub 保存完整业务快照。Website 已完成隔离联调；旧版生产系统继续运行。历史数据已验收并恢复至正式 D1 `gallery-db`，首份标准快照已保存至私有备份仓库；仍待管理端与真实 Worker 备份联调及公开站切换。

- [历史迁移程序与隔离验收](docs/agents/historical-migration-delivery.md)
- [核心业务模型](src/domain/model.ts) · [数据库结构](migrations/0001_initial.sql) · [高层存储操作](src/storage/index.ts) · [公开范围](src/domain/public.ts) · [业务设计](docs/design.md)
- [备份契约](src/backup/model.ts) · [修改方案契约](src/maintenance/model.ts) · [本阶段实现交接](docs/agents/backend-handoff.md)
- [验收、Website 接入与历史迁移待讨论项](docs/agents/backend-delivery.md) · [Worker 入口](src/worker.ts)
- 本地使用 Node.js 24，执行 `npm ci`、`npm run check` 和 `npm test`。测试包含 Wrangler dry-run 构建、隔离 Miniflare D1、Service Binding RPC 和模拟 GitHub。
- [组织级架构](https://github.com/annouimo-web/.github/blob/main/docs/architecture.md) · [协作约定](https://github.com/annouimo-web/.github/blob/main/docs/collaboration.md)
- [GitHub 写入性能实验（历史探索）](docs/agents/github-storage-benchmark/README.md)：验证直接写入的可行性，后续选型已改为 D1 权威存储，复用直接写入能力进行 GitHub 备份。
- [旧实现归档](https://github.com/annouimo-web/gallery/tree/eb2d8862c0d339a9902c7cb9c734740305ec756c)：仅用于按需查阅和迁移，旧 Worker 和 D1 在完成迁移前保留。

`dev` 为新后端的长期开发分支；重要阶段经人工明确批准后才合入 `main`。正式 Worker 名称以 `wrangler.jsonc` 为准。
