import { SNAPSHOT_FILES } from "../model.ts";
import type { SnapshotFiles } from "./files.ts";

export interface BackupRemote {
    head(): Promise<string>;
    read(commit: string, known?: SnapshotFiles): Promise<SnapshotFiles>;
    assertAncestor(commit: string, head: string): Promise<void>;
    commit(expectedHead: string, files: SnapshotFiles): Promise<string>;
}

class GitHubHttpError extends Error {
    readonly status: number;
    constructor(status: number) {
        super(`GitHub 备份请求失败（HTTP ${status}）`);
        this.status = status;
    }
}

export class BackupCommitNotFound extends Error {}

const paths = Object.values(SNAPSHOT_FILES);
const hash = /^[a-f0-9]{40}$/;
const sha = (value: unknown) => {
    if (typeof value !== "string" || !hash.test(value)) throw new Error("GitHub 未返回有效提交哈希");
    return value;
};
const encode = (text: string) => {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
};

async function gitBlobHash(text: string) {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(text);
    const header = encoder.encode(`blob ${bytes.length}\0`);
    const blob = new Uint8Array(header.length + bytes.length);
    blob.set(header);
    blob.set(bytes, header.length);
    const digest = await crypto.subtle.digest("SHA-1", blob);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export class GitHubBackup implements BackupRemote {
    private readonly endpoint: string;
    private readonly repository: string;
    private readonly branch: string;
    private readonly token: string;
    private readonly request: typeof fetch;

    constructor(repository: string, branch: string, token: string, request: typeof fetch = fetch) {
        this.repository = repository;
        this.branch = branch;
        this.token = token;
        this.request = request;
        this.endpoint = `/repos/${repository}`;
    }

    private async api<T>(path: string, body?: object): Promise<T> {
        const response = await (0, this.request)(`https://api.github.com${path}`, {
            method: body ? "POST" : "GET",
            redirect: "manual",
            signal: AbortSignal.timeout(15000),
            headers: {
                Authorization: `Bearer ${this.token}`,
                Accept: "application/vnd.github+json",
                "Content-Type": "application/json",
                "X-GitHub-Api-Version": "2022-11-28",
                "Cache-Control": "no-cache",
                "User-Agent": "annouimo-gallery",
            },
            body: body && JSON.stringify(body),
        });
        if (!response.ok) throw new GitHubHttpError(response.status);
        return await response.json() as T;
    }

    private async requirePrivate() {
        if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i.test(this.repository) || /\/\.{1,2}$/.test(this.repository) ||
            !/^[\w-]+(?:[./-][\w-]+)*$/.test(this.branch) || !this.token) {
            throw new Error("备份仓库、分支或凭证配置无效");
        }
        const repo = await this.api<{ private: boolean; visibility: string; full_name: string }>(this.endpoint);
        if (repo.private !== true || repo.visibility !== "private" || repo.full_name.toLowerCase() !== this.repository.toLowerCase()) {
            throw new Error("备份目标未确认为指定私有仓库");
        }
    }

    async head() {
        await this.requirePrivate();
        const ref = await this.api<{ ref: string; object: { type: string; sha: string } }>(
            `${this.endpoint}/git/ref/heads/${this.branch.split("/").map(encodeURIComponent).join("/")}`,
        );
        if (ref.ref !== `refs/heads/${this.branch}` || ref.object.type !== "commit") throw new Error("备份分支引用无效");
        return sha(ref.object.sha);
    }

    async assertAncestor(commit: string, head: string) {
        if (sha(commit) === sha(head)) return;
        try {
            const comparison = await this.api<{ status: string; merge_base_commit: { sha: string } }>(
                `${this.endpoint}/compare/${commit}...${head}?page=1&per_page=1`,
            );
            if (comparison.status !== "ahead" || comparison.merge_base_commit.sha !== commit) {
                throw new BackupCommitNotFound("基础提交不在授权备份分支的历史中");
            }
        } catch (error) {
            if (error instanceof GitHubHttpError && error.status === 404) {
                throw new BackupCommitNotFound("基础提交不存在于授权备份分支");
            }
            throw error;
        }
    }

    async read(commit: string, known: SnapshotFiles = {}) {
        const data = await this.api<{ sha: string; tree: { sha: string } }>(`${this.endpoint}/git/commits/${sha(commit)}`);
        if (data.sha !== commit) throw new Error("GitHub 未返回指定提交");
        const tree = await this.api<{ truncated: boolean; tree: { path: string; type: string; mode: string; sha: string }[] }>(
            `${this.endpoint}/git/trees/${sha(data.tree.sha)}`,
        );
        if (tree.truncated) throw new Error("备份根目录不完整");
        const entries = await Promise.all(tree.tree.filter(entry => paths.includes(entry.path as typeof paths[number])).map(async entry => {
            if (entry.type !== "blob" || entry.mode !== "100644") throw new Error("快照路径必须是普通文件");
            const knownContents = known[entry.path];
            // Git tree IDs confirm exact bytes without downloading a blob already in memory.
            if (knownContents !== undefined && await gitBlobHash(knownContents) === entry.sha) {
                return [entry.path, knownContents];
            }
            const blob = await this.api<{ encoding: string; content: string; sha: string }>(`${this.endpoint}/git/blobs/${sha(entry.sha)}`);
            if (blob.encoding !== "base64" || blob.sha !== entry.sha) throw new Error("GitHub 快照文件编码或哈希无效");
            const bytes = Uint8Array.from(atob(blob.content), character => character.charCodeAt(0));
            return [entry.path, new TextDecoder("utf-8", { fatal: true }).decode(bytes)];
        }));
        return Object.fromEntries(entries);
    }

    async commit(expectedHead: string, files: SnapshotFiles) {
        await this.requirePrivate();
        const result = await this.api<{ errors?: unknown[]; data?: { createCommitOnBranch: { commit: { oid: string } } } }>("/graphql", {
            query: `mutation Backup($input: CreateCommitOnBranchInput!) {
                createCommitOnBranch(input: $input) { commit { oid } }
            }`,
            variables: { input: {
                branch: { repositoryNameWithOwner: this.repository, branchName: this.branch },
                expectedHeadOid: sha(expectedHead),
                message: { headline: "Back up Gallery business data" },
                fileChanges: { additions: paths.map(path => ({ path, contents: encode(files[path]) })) },
            } },
        });
        if (result.errors?.length || !result.data) throw new Error("GitHub 未确认快照提交");
        return sha(result.data.createCommitOnBranch.commit.oid);
    }
}
