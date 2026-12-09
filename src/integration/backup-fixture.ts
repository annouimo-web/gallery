import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { GitHubBackup } from "../backup/agents/github.ts";
import type { SnapshotFiles } from "../backup/agents/files.ts";

const oid = (content: string) => createHash("sha1").update(content).digest("hex");
const blobId = (content: string) => oid(`blob ${Buffer.byteLength(content)}\0${content}`);

export class GitHubFixture {
    head = oid("initial");
    private files = new Map<string, SnapshotFiles>([[this.head, {}]]);
    commits = 0;
    privateRepository = true;
    branchRef = "refs/heads/snapshots/dev";
    failAt = 0;
    loseResponseAt = 0;
    attempts = 0;
    beforeCommit?: () => Promise<unknown>;

    fetch: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        assert.equal(url.origin, "https://api.github.com");
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-secret");
        assert.equal(init?.redirect, "manual");
        const path = url.pathname.replace(/^\/repos\/example\/private-gallery/, "");
        const respond = (data: unknown) => Response.json(data);
        if (!path) return respond({ private: this.privateRepository, visibility: this.privateRepository ? "private" : "public", full_name: "example/private-gallery" });
        if (path === "/git/ref/heads/snapshots/dev") return respond({ ref: this.branchRef, object: { type: "commit", sha: this.head } });
        const match = path.match(/^\/(git\/(?:commits|trees|blobs)|compare)\/(.+)$/);
        if (match) {
            const [, route, id] = match;
            if (route === "compare") {
                const [base, head] = id.split("...");
                if (this.files.has(base) && this.files.has(head) &&
                    [...this.files.keys()].indexOf(base) < [...this.files.keys()].indexOf(head)) {
                    return respond({ status: "ahead", merge_base_commit: { sha: base } });
                }
            } else if (route === "git/commits" && this.files.has(id)) {
                return respond({ sha: id, tree: { sha: id } });
            } else if (route === "git/trees" && this.files.has(id)) {
                return respond({ truncated: false, tree: Object.entries(this.files.get(id)!).map(([path, text]) =>
                    ({ path, type: "blob", mode: "100644", sha: blobId(text) })) });
            } else if (route === "git/blobs") {
                const contents = [...this.files.values()].flatMap(Object.values).find(text => blobId(text) === id);
                if (contents !== undefined) return respond({ encoding: "base64", content: Buffer.from(contents).toString("base64"), sha: id });
            }
            return new Response(null, { status: 404 });
        }
        assert.equal(path, "/graphql");
        const body = JSON.parse(String(init?.body));
        const { branch, expectedHeadOid, fileChanges } = body.variables.input;
        assert.deepEqual(branch, { repositoryNameWithOwner: "example/private-gallery", branchName: "snapshots/dev" });
        const attempt = ++this.attempts;
        await this.beforeCommit?.();
        if (attempt === this.failAt || expectedHeadOid !== this.head) return respond({ errors: [{ message: "rejected" }] });
        assert.equal(fileChanges.additions.length, 7);
        this.head = oid(this.head + JSON.stringify(fileChanges));
        this.files.set(this.head, Object.fromEntries(fileChanges.additions.map(({ path, contents }: { path: string; contents: string }) =>
            [path, Buffer.from(contents, "base64").toString("utf8")])));
        this.commits++;
        if (attempt === this.loseResponseAt) throw new TypeError("connection lost after GitHub committed");
        return respond({ data: { createCommitOnBranch: { commit: { oid: this.head } } } });
    };

    remote = new GitHubBackup("example/private-gallery", "snapshots/dev", "test-secret", this.fetch);
}
