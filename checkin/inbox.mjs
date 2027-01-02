import { createHash } from "node:crypto";
import { openRecord } from "../intake/open.mjs";
import { validate } from "../intake/registration.mjs";

const repo = "fudanxian/registration-inbox";
const api = `https://api.github.com/repos/${repo}`;
const maxSize = 32768;

export function candidate(name, version, { record, receivedAt }) {
  const checked = validate(record);
  if (!checked || !Number.isFinite(Date.parse(receivedAt))) throw new Error("Invalid registration");
  if (record.attend !== "on" || record.draw !== "yes") return null;
  // The inbox name is already keyed. Do not expose the attachment identifier
  // or hash a phone number directly. Replacement requires fresh confirmation.
  const id = "guest-" + createHash("sha256").update(`draw-2027:${name}`).digest("hex");
  const hint = record.channel === "手机"
    ? `手机尾号 ${checked.identity.slice(-4)}`
    : `${record.channel}登记 · ${new Date(receivedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`;
  return { id, version, person: checked.record.person, hint };
}

export function createReader({ REPO_ID, RELEASE_ID, INBOX_READ_TOKEN }, privateKey, send = fetch) {
  if (!/^[1-9]\d*$/.test(REPO_ID) || !/^[1-9]\d*$/.test(RELEASE_ID) || !INBOX_READ_TOKEN || !privateKey) {
    throw new Error("Missing inbox configuration");
  }
  const release = `/releases/${RELEASE_ID}`;
  let cache = new Map();
  async function read(path, binary = false) {
    const options = { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(20000) };
    let res = await send(api + path, { ...options, headers: {
      Authorization: `Bearer ${INBOX_READ_TOKEN}`, "User-Agent": "alumni-checkin",
      Accept: binary ? "application/octet-stream" : "application/vnd.github+json"
    } });
    if (binary && res.status === 302) {
      const url = new URL(res.headers.get("location"));
      if (url.origin !== "https://release-assets.githubusercontent.com" || url.username || url.password) {
        throw new Error("Unexpected download location");
      }
      // Follow only the signed asset URL, never forward repository credentials.
      res = await send(url.href, options);
    }
    if (res.status !== 200) throw new Error("Inbox unavailable");
    return res;
  }
  async function validateTarget() {
    const target = await (await read("")).json();
    if (target.full_name !== repo || target.private !== true || target.visibility !== "private" ||
        String(target.id) !== REPO_ID || target.has_pages || target.fork || target.archived) throw new Error("Wrong inbox");
    const draft = await (await read(release)).json();
    if (draft.draft !== true || draft.tag_name !== "registration-2027" || String(draft.id) !== RELEASE_ID) {
      throw new Error("Wrong draft");
    }
  }
  return async function refresh() {
    await validateTarget();
    const next = new Map();
    const ids = new Set();
    for (let page = 1; ; page++) {
      const assets = await (await read(`${release}/assets?per_page=100&page=${page}`)).json();
      if (!Array.isArray(assets) || assets.length > 100) throw new Error("Invalid page");
      for (const { name, id, size, state, updated_at } of assets) {
        if (!Number.isSafeInteger(id) || id < 1 || !/^[a-f0-9]{64}\.bin$/.test(name) ||
            state !== "uploaded" || !Number.isInteger(size) || size < 1 || size > maxSize ||
            ids.has(id) || next.has(name)) throw new Error("Invalid attachment");
        ids.add(id);
        const version = `${id}:${size}:${updated_at}`;
        let item = cache.get(name);
        if (item?.version !== version) {
          const res = await read(`/releases/assets/${id}`, true);
          const body = Buffer.from(await res.arrayBuffer());
          if (body.length !== size) throw new Error("Incomplete attachment");
          const message = openRecord(name, JSON.parse(body.toString("utf8")), privateKey);
          item = { version, row: candidate(name, version, message) };
        }
        next.set(name, item);
      }
      if (assets.length < 100) break;
    }
    cache = next;
    return Array.from(cache.values(), item => item.row).filter(Boolean);
  };
}
