# 陈列室正式上线与维护交接

2026-12-09 完成正式发布，2026-12-10 收尾。集中建设结束，后续以真实使用需求为主，不继续无明确收益的性能优化。

## 正式环境

- `annouimo-gallery` 无公网入口，通过 `GalleryPublic` / `GalleryAdmin` 分离 RPC；`gallery-db` 是唯一权威数据源。公开站和管理端由 Website 独立部署。
- 私有 `annouimo-web/gallery-storage` 保存完整业务快照。定时备份 UTC 04:00（北京时间 12:00），日常可手动备份，集中维护执行前后自动备份。
- 旧陈列室 Worker、旧域名 Worker 绑定、旧 Access 应用、迁移测试 D1 已清理；旧 D1 `media-tracker-db` 暂保留，不作为业务数据源。历史源码保留 Git 历史；原始历史导出保留在备份仓库的 [legacy-archive 固定提交](https://github.com/annouimo-web/gallery-storage/commit/f3211a919c1e8ef7eedd71da6d21fb4d4e2ecc3b)。删除旧 D1 须另经人工确认。

## 已验证

- 历史数据隔离恢复、正式迁移及标准备份读回已验证，见 [历史迁移交付](historical-migration-delivery.md)。
- 后端 [正式运行代码基线](https://github.com/annouimo-web/gallery/commit/b7fbc12d912d841072ad6de0465155145461cf5b)；Website [集成版本](https://github.com/annouimo-web/website/commit/343ab6a21ed61319723363406fbd861959ffce19)。隔离联调及发布检查通过。正式管理端按页面范围读取，静态资源缓存与加载时序优化后由用户实际体验验收。
- 正式 AI 修改方案导入青年成长书单，新增 3 种类型、57 部作品、1 份清单，复用 2 部作品。执行前 [b98ee5c](https://github.com/annouimo-web/gallery-storage/commit/b98ee5c007dd576b8b848c6749e440116bcd2a70)，执行后 [6c5aa184](https://github.com/annouimo-web/gallery-storage/commit/6c5aa1844d1848c1253b59faa4c893ca9477c375)。前后对象差异符合方案，正式 D1 六类业务数据与最新快照的双重校验值一致，外键检查无错误；共 6 种类型、632 部作品、265 段经历、1041 条进度、2 个首页作品、1 份清单。以上为验收时点，不是实时统计。
- 公开站 [首次陈列室正式发布提交](https://github.com/annouimo-web/website/commit/bb028309f99e0b17fe5fb6b78bf9f5715058eea8) 构建成功，生产版本承接全部流量，公开 RPC 绑定正确，用户确认页面正常。

## 日常维护与尚未单独验证的事项

- 人在管理端完成日常记录；AI 读取固定备份提交、查阅资料并生成声明式 JSON 修改方案，由人预览差异并确认执行。使用最新已确认备份作为 baseCommit；新增对象使用 UUID，不新增无明确用途的类型，不虚构经历。
- 图书记录原著首次出版年份；清单忠实记录推荐版本与原文格式，元数据可独立核实补齐。具体规则见 [业务设计](../design.md)。
- 正式定时备份独立触发结果、公开 API 实际响应内容的独立线上核验尚未单独确认；隔离联调已验证公开投影及权限，正式页面由用户验收。日常使用中按需核验，不以此为由新增设施。
- 恢复先使用隔离数据库验证，生产数据、凭证和 Cloudflare 资源变更由管理员授权。旧 D1 的最终删除不属于本次收尾。
