// 陈列室的核心业务对象。这里只表达业务认识，不绑定 D1 表、API 或页面。
// 当前为研究中的模型；进度值和日期的具体表示尚未定稿。

/** 作品类型由后端维护，前端读取；不限定为图书、教材、动画。 */
export interface WorkType {
    id: string;
    name: string;
}

/** 作品是被收录的对象，不因尚未阅读而具有“想读”状态。 */
export interface Work {
    id: string;
    title: string;
    typeId: string;
}

/** 一次独立的接触经历；重读时建立新经历，不覆盖原来的经历。 */
export interface Experience {
    id: string;
    workId: string;
    startedAt: string | null; // 历史开始日期可能未知；日期精度待定。
    endedAt: string | null;   // 当前草稿：null 表示尚未结束。
}

/** 保存某次活动时的进度快照，而非覆盖旧进度。 */
export interface ProgressRecord {
    id: string;
    experienceId: string;
    occurredAt: string | null;
    progress: number; // 暂用数值表达；单位、总量及精度仍待研究。
}

/** 清单独立组织作品，可同时收录同一作品，不改变经历。 */
export interface Collection {
    id: string;
    name: string;
    workIds: string[];
}
