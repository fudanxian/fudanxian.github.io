import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { seal, validate } from "../intake/registration.mjs";
import { mergeRoster } from "../host/site/roster.js";
import { candidate, createReader } from "./inbox.mjs";
import { Desk } from "./desk.mjs";

const base = { person: "测试甲", channel: "手机", contact: "12345678900", affiliation: "yes" };
const attendee = { ...base, attend: "on", draw: "yes", role: "校友" };
const guest = { ...attendee, affiliation: "no", role: "校友亲属", remarks: "父亲" };
const row = (key, record = attendee, version = 1) => candidate(key, version, {
  record, receivedAt: "2027-01-01T00:00:00Z"
});
const first = row("one");
const second = row("two", guest);
const empty = { pool: [], rounds: [], withdrawn: [], names: {} };
const submit = (desk, id, name) => desk.confirm({ id, name, revision: desk.view().revision, confirmed: true });

test("only event + raffle opt-ins are candidates, independent of affiliation", () => {
  assert.equal(row("a", base), null);
  assert.equal(row("b", { ...attendee, draw: "no" }), null);
  assert.equal(row("c", { ...attendee, draw: "pending" }), null);
  assert.equal(second.person, guest.person);
  assert.equal(row("d", { ...guest, affiliation: "pending" }).person, guest.person);
  assert.throws(() => row("e", { ...attendee, contact: "" }));
  assert.ok(!JSON.stringify(first).includes(base.contact));
});

test("explicit confirmation, unique labels, stale edits and revocation", async () => {
  const desk = new Desk(() => [first, second]);
  const { revision } = await desk.refresh();
  assert.deepEqual(desk.roster(), []);
  assert.throws(() => desk.confirm({ id: first.id, revision, name: "测试甲" }));
  for (const value of ["", "微信", "FD-0001", "test@example.invalid", base.contact]) {
    assert.throws(() => submit(desk, first.id, value));
  }
  submit(desk, first.id, "测试甲");
  assert.throws(() => submit(desk, first.id, "重复"));
  assert.throws(() => desk.confirm({ id: second.id, revision, name: "新名称", confirmed: true }));
  assert.throws(() => submit(desk, second.id, "测试 甲"));
  submit(desk, second.id, "甲同学");
  submit(desk, first.id, null);
  assert.deepEqual(desk.roster(), [{ id: second.id, name: "甲同学" }]);
});

test("refresh is atomic; preserve check-in across additions but not replacement or removal", async () => {
  let rows = [first];
  const desk = new Desk(() => rows);
  await desk.refresh();
  submit(desk, first.id, "测试甲");
  rows = [second, second];
  await assert.rejects(desk.refresh());
  assert.throws(() => desk.roster());
  assert.throws(() => submit(desk, first.id, null));
  rows = [first, second];
  await desk.refresh();
  assert.deepEqual(desk.roster(), [{ id: first.id, name: "测试甲" }]);
  submit(desk, second.id, "甲同学");
  rows = [row("one", attendee, 2)];
  await desk.refresh();
  assert.deepEqual(desk.roster(), []);
  assert.equal(desk.view().rows[0].id, first.id);
});

test("withdrawn and won identities cannot re-enter; winners keep the original name", () => {
  const entries = [first, second, row("three")].map(({ id }, i) => ({ id, name: ["甲", "乙", "丙"][i] }));
  const state = { ...mergeRoster(empty, entries), pool: [], withdrawn: [second.id],
    rounds: [{ prize: "幸运奖", tickets: [first.id] }] };
  const updated = mergeRoster(state, [{ id: first.id, name: "新称呼" }, ...entries.slice(1)]);
  assert.deepEqual(updated.pool, [entries[2].id]);
  assert.equal(updated.names[first.id], "甲");
  assert.equal(updated.names[second.id], undefined);
  assert.deepEqual(mergeRoster(updated, []), { ...state, names: { [first.id]: "甲" } });
  assert.throws(() => mergeRoster(state, [{ id: entries[2].id, name: "甲" }]));
  assert.throws(() => mergeRoster(empty, [entries[0], entries[0]]));
  assert.throws(() => mergeRoster(empty, [{ id: "row-1", name: "甲" }]));
  assert.throws(() => mergeRoster(empty, Array(501).fill(entries[0])));
});

test("read encrypted draft pages, reuse unchanged assets, never send GitHub auth to downloads", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const keys = { INDEX_KEY: randomBytes(32).toString("base64"),
    RECIPIENT_SPKI: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
  const assets = [];
  const files = new Map();
  for (let id = 1; id <= 101; id++) {
    const { name, body } = await seal(validate({ ...guest, contact: String(12345678000 + id) }), keys);
    files.set(id, body);
    assets.push({ id, name, size: body.length, state: "uploaded", updated_at: "2027-01-01" });
  }
  const target = { full_name: "fudanxian/registration-inbox", private: true, visibility: "private", id: 15 };
  const draft = { id: 23, draft: true, tag_name: "registration-2027" };
  const config = { REPO_ID: "15", RELEASE_ID: "23", INBOX_READ_TOKEN: "fake" };
  let downloads = 0;
  let location = "https://release-assets.githubusercontent.com/example";
  const read = createReader(config, privateKey, async (url, options) => {
    assert.equal(options.redirect, "manual");
    assert.equal(options.method, undefined);
    if (url === location) {
      assert.equal(options.headers, undefined);
      return new Response(files.get(1));
    }
    assert.equal(options.headers.Authorization, "Bearer fake");
    assert.ok(url.startsWith(`https://api.github.com/repos/${target.full_name}`));
    if (url.endsWith(target.full_name)) return Response.json(target);
    if (url.endsWith("/releases/23")) return Response.json(draft);
    if (url.endsWith("/assets?per_page=100&page=1")) return Response.json(assets.slice(0, 100));
    if (url.endsWith("/assets?per_page=100&page=2")) return Response.json(assets.slice(100));
    const id = Number(url.split("/").at(-1));
    assert.equal(options.headers.Accept, "application/octet-stream");
    downloads++;
    return id === 1 ? Response.redirect(location, 302) : new Response(files.get(id));
  });
  assert.equal((await read()).length, 101);
  assert.equal((await read()).length, 101);
  assert.equal(downloads, 101);
  target.private = false;
  await assert.rejects(read());
  target.private = true;
  draft.draft = false;
  await assert.rejects(read());
  draft.draft = true;
  assets[0].updated_at = "2027-01-02";
  location = "https://example.invalid/bad";
  await assert.rejects(read());
  assets[0].state = "starter";
  await assert.rejects(read());
  assets[0].state = "uploaded";
  location = "https://release-assets.githubusercontent.com/example";
  files.set(1, new Uint8Array(assets[0].size));
  await assert.rejects(read());
});
