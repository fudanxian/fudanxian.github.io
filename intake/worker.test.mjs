import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { testDb } from "../checkin/test-db.mjs";
import { validate } from "./registration.mjs";
import { handle, reconcile } from "./worker.mjs";
import { openRecord, retentionAdvice } from "./open.mjs";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
const env = {
  EVENT_DB: testDb(),
  ACCEPTING: "yes", REPO_ID: "15", RELEASE_ID: "23", INBOX_TOKEN: "fake",
  INDEX_KEY: randomBytes(32).toString("base64"),
  RECIPIENT_SPKI: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  LIMITER: { limit: async () => ({ success: true }) }
};
const person = { person: "测试甲", affiliation: "yes", channel: "手机", contact: "12345678900" };
const origin = "https://fudanxian.github.io";
function request(data, overrides = {}) {
  return new Request("https://example.invalid/register", {
    method: "POST", body: JSON.stringify(data), headers: {
      Origin: origin, "CF-Connecting-IP": "192.0.2.10", "Content-Type": "application/json", ...overrides
    }
  });
}

function inbox(options = {}) {
  const assets = new Map();
  const target = { full_name: "fudanxian/registration-inbox", private: true, id: 15, visibility: "private" };
  const send = async (url, init) => {
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.Authorization, "Bearer fake");
    assert.equal(url.includes(person.contact), false);
    if (url.endsWith("/registration-inbox")) return Response.json({ ...target, ...options.target });
    if (url.endsWith("/assets?per_page=100&page=1")) return Response.json([...assets.values()].map(asset => asset.meta));
    if (url.endsWith("/releases/23")) return Response.json({
      id: 23, tag_name: "registration-2027", draft: true,
      assets: [...assets.values()].map(asset => asset.meta), ...options.draft
    });
    assert.match(url, /^https:\/\/uploads\.github\.com\/repos\/fudanxian\/registration-inbox\/releases\/23\/assets\?name=[0-9a-f]{64}\.bin$/);
    assert.equal(init.method, "POST");
    const name = new URL(url).searchParams.get("name");
    if (options.failure) return options.failure();
    if (assets.has(name)) return Response.json({ errors: [{ code: "already_exists", field: "name" }] }, { status: 422 });
    const meta = { name, size: init.body.length, state: "uploaded",
      digest: "sha256:" + createHash("sha256").update(init.body).digest("hex") };
    assets.set(name, { meta, data: Buffer.from(init.body).toString() });
    return Response.json(meta, { status: 201 });
  };
  return { assets, send };
}

test("concurrent normalized contacts create one encrypted asset; retry cannot overwrite it", async () => {
  const { assets, send } = inbox();
  const submit = input => handle(request(input), env, send);
  const variants = ["+86 123-4567-8900", "008612345678900", "8612345678900", "12345678900"];
  const replies = await Promise.all(variants.map(contact => submit({ ...person, contact })));
  for (const response of replies) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { status: "received" });
  }
  assert.equal(assets.size, 1);
  const [name, { data, meta }] = [...assets][0];
  assert.ok(!data.includes(person.person) && !data.includes(person.contact));
  const decoded = openRecord(name, JSON.parse(data), privateKey);
  assert.equal(decoded.record.person, person.person);
  assert.throws(() => openRecord("0".repeat(64) + ".bin", JSON.parse(data), privateKey));
  assert.equal((await submit({ ...person, person: "测试乙" })).status, 200);
  assert.equal(assets.get(name).data, data);
  assert.equal((await submit({ ...person, contact: "12345678901" })).status, 200);
  assert.equal(assets.size, 2);
  meta.state = "starter";
  assert.equal((await submit(person)).status, 503);
});

test("email and WeChat normalization; relatives need a relationship and cannot send alumni fields", () => {
  for (const [channel, contact] of [["邮箱", "Guest@Example.invalid"], ["微信", "Demo_ID"]]) {
    const item = { ...person, channel, contact };
    assert.equal(validate(item).identity, validate({ ...item, contact: ` ${contact.toLowerCase()} ` }).identity);
  }
  const guest = { ...person, affiliation: "no", attend: "on", draw: "yes", role: "校友亲属", remarks: "父亲" };
  assert.deepEqual(validate(guest).record, guest);
  for (const item of [{ ...guest, remarks: " " }, { ...guest, major: "测试" }, { ...guest, role: "校友" },
    { ...guest, draw: "maybe" }, { ...person, affiliation: "pending" }, { ...person, person: " " },
    { ...person, contact: "abc" }, { ...person, contact: "" }, { ...person, stage: "x" },
    { ...person, person: "a".repeat(41) }, { ...person, admin: true }, { ...person, draw: "no" }]) {
    assert.equal(validate(item), undefined);
  }
});

test("retention review uses affiliation, never event role or draw choice, and hides personal fields", async () => {
  const attendee = { ...person, attend: "on", role: "特邀嘉宾", draw: "yes" };
  for (const [affiliation, label] of [["yes", "长期保留"], ["no", "活动结束后"], ["pending", "按来宾处理"]]) {
    const data = { ...attendee, affiliation };
    const { send, assets } = inbox();
    assert.equal((await handle(request(data), env, send)).status, 200);
    const [name, asset] = [...assets][0];
    const decoded = openRecord(name, JSON.parse(asset.data), privateKey);
    const advice = retentionAdvice(decoded.record);
    assert.ok(advice.includes(label));
    assert.ok(!advice.includes(person.person) && !advice.includes(person.contact));
  }
  assert.throws(() => retentionAdvice({ ...attendee, affiliation: "unknown" }));
  assert.throws(() => retentionAdvice({ ...attendee, affiliation: "no", role: "校友" }));
});

test("wrong origin, missing limits, invalid data and oversized requests never reach storage", async () => {
  let calls = 0;
  const send = () => { calls++; };
  for (const [req, config, status] of [
    [request(person, { Origin: "https://example.invalid" }), env, 403],
    [request(person, { "Content-Type": "text/plain" }), env, 415],
    [request(person), { ...env, ACCEPTING: "no" }, 503],
    [request(person), { ...env, EVENT_DB: undefined }, 503],
    [request(person), { ...env, INBOX_TOKEN: "" }, 503],
    [request(person), { ...env, LIMITER: undefined }, 503],
    [request(person), { ...env, LIMITER: { limit: () => ({ success: false }) } }, 429],
    [request({ ...person, contact: "" }), env, 400],
    [request({ ...person, person: "x".repeat(8193) }), env, 400]
  ]) assert.equal((await handle(req, config, send)).status, status);
  const preflight = await handle(new Request("https://example.invalid/register", { method: "OPTIONS", headers: { origin } }), env, send);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(calls, 0);
});

test("only the accepted ciphertext supplies desk fields, never a duplicate's changed name or opt-in", async () => {
  const db = testDb();
  const { send, assets } = inbox();
  const submit = data => handle(request(data), { ...env, EVENT_DB: db }, send);
  const attending = { ...person, attend: "on", role: "校友", draw: "yes", employer: "测试单位" };
  const rows = () => db.prepare("SELECT * FROM guests").all().results;
  for (const [i, data] of [person, { ...attending, draw: "no" }, { ...attending, draw: "pending" }].entries()) {
    const contact = "1234567810" + i;
    assert.equal((await submit({ ...data, contact })).status, 200);
    assert.equal((await submit({ ...attending, contact })).status, 200);
  }
  assert.equal(rows().length, 0);
  const replies = await Promise.all(["甲", "乙", "丙"].map(name => submit({ ...attending, person: name })));
  assert.ok(replies.every(r => r.status === 200));
  const [name, original] = [...assets.entries()].at(-1);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].person, openRecord(name, JSON.parse(original.data), privateKey).record.person);
  assert.equal(rows()[0].hint, "手机尾号 8900");
  for (const field of [attending.employer, attending.contact, name]) assert.ok(!JSON.stringify(rows()).includes(field));
  assert.equal(db.prepare("SELECT count(*) AS n FROM pending").first().n, 0);
});

test("lost upload acknowledgement recovers after retry or scheduled reconciliation, never before receipt", async () => {
  for (const retry of [true, false]) {
    const db = testDb();
    const config = { ...env, EVENT_DB: db };
    const { send } = inbox();
    const attending = { ...person, attend: "on", role: "校友", draw: "yes" };
    const lost = async (url, options) => {
      const res = await send(url, options);
      if (res.status === 201) throw new Error("lost");
      return res;
    };
    assert.equal((await handle(request(attending), config, lost)).status, 503);
    assert.equal(db.prepare("SELECT * FROM guests").first(), null);
    if (retry) {
      assert.equal((await handle(request({ ...attending, person: "测试乙" }), config, send)).status, 200);
    } else {
      db.prepare("UPDATE pending SET created=0").run();
      await reconcile(config, send);
    }
    assert.equal(db.prepare("SELECT person FROM guests").first().person, person.person);
    assert.equal(db.prepare("SELECT * FROM pending").first(), null);
  }
});

test("wrong repository, public target, published release or incomplete uploads never succeed", async () => {
  for (const options of [{ target: { id: 99 } }, { target: { private: false } }, { target: { has_pages: true } },
    { draft: { draft: false } }, { draft: { tag_name: "other" } }, { failure: () => new Response(null, { status: 502 }) },
    { failure: () => Response.redirect("https://example.invalid/") },
    { failure: () => Response.json({}, { status: 201 }) }, { failure: () => Response.json({}, { status: 422 }) },
    { failure: () => Response.json({ errors: [{ code: "already_exists", field: "name" }] }, { status: 422 }) }]) {
    const { assets, send } = inbox(options);
    assert.equal((await handle(request(person), env, send)).status, 503);
    assert.equal(assets.size, 0);
  }
});
