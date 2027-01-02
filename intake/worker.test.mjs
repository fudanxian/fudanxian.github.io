import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { testDb } from "../checkin/test-db.mjs";
import { validate } from "./registration.mjs";
import { guestId } from "./event.mjs";
import { handle, reconcile } from "./worker.mjs";
import { openRecord, retentionAdvice } from "./open.mjs";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
const person = { person: "测试甲", affiliation: "yes", channel: "手机", contact: "12345678900" };
const attending = { ...person, attend: "on", role: "校友", draw: "yes", employer: "测试单位" };
const origin = "https://fudanxian.github.io";

function request(data, overrides = {}) {
  return new Request("https://example.invalid/register", {
    method: "POST", body: JSON.stringify(data), headers: {
      Origin: origin, "CF-Connecting-IP": "192.0.2.10", "Content-Type": "application/json", ...overrides
    }
  });
}

function setup() {
  const env = {
    ALUMNI_DB: testDb("../intake/schema.sql"), EVENT_DB: testDb(), ACCEPTING: "yes",
    INDEX_KEY: randomBytes(32).toString("base64"), SYNC_KEY: randomBytes(32).toString("base64"),
    RECIPIENT_SPKI: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    LIMITER: { limit: async () => ({ success: true }) }
  };
  return {
    env, submit: (record, overrides) => handle(request(record), { ...env, ...overrides }),
    archives: () => env.ALUMNI_DB.prepare("SELECT * FROM registrations ORDER BY rowid").all().results,
    guests: () => env.EVENT_DB.prepare("SELECT * FROM guests").all().results
  };
}

function offline(db, afterCommit = false) {
  return { ...db, batch(queries) {
    if (afterCommit) db.batch(queries);
    throw new Error("D1 unavailable");
  } };
}

test("concurrent normalized contacts commit one encrypted D1 row and no external request", async t => {
  const external = t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected network"); });
  const { submit, archives, guests } = setup();
  const variants = ["+86 123-4567-8900", "008612345678900", "8612345678900", "12345678900"];
  const replies = await Promise.all(variants.map((contact, i) => submit({ ...attending, contact, person: "甲乙丙丁"[i] })));
  for (const response of replies) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { status: "received" });
  }
  assert.equal(archives().length, 1);
  const [row] = archives();
  assert.match(row.id, /^[0-9a-f]{64}$/);
  assert.equal(row.desk_packet, null);
  const { record } = openRecord(row, privateKey);
  assert.equal(record.employer, attending.employer);
  assert.throws(() => openRecord({ ...row, id: "0".repeat(64) }, privateKey));
  assert.equal(guests().length, 1);
  assert.equal(guests()[0].person, record.person);
  assert.equal(guests()[0].id, await guestId(row.id));
  assert.equal(guests()[0].hint, "手机尾号 8900");
  for (const field of [record.person, record.contact, record.employer]) assert.ok(!JSON.stringify(row).includes(field));
  for (const field of [row.id, record.contact, record.employer]) assert.ok(!JSON.stringify(guests()).includes(field));
  assert.equal((await submit({ ...person, person: "测试乙" })).status, 200);
  assert.deepEqual(archives(), [row]);
  assert.equal((await submit({ ...person, contact: "12345678901" })).status, 200);
  assert.equal(archives().length, 2);
  assert.equal(external.mock.callCount(), 0);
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

test("offline review uses affiliation, never event role or draw choice, and hides personal fields", async () => {
  const attendee = { ...person, attend: "on", role: "特邀嘉宾", draw: "yes" };
  for (const [affiliation, label] of [["yes", "长期保留"], ["no", "活动结束后"], ["pending", "按来宾处理"]]) {
    const { submit, archives } = setup();
    assert.equal((await submit({ ...attendee, affiliation })).status, 200);
    const advice = retentionAdvice(openRecord(archives()[0], privateKey).record);
    assert.ok(advice.includes(label));
    assert.ok(!advice.includes(person.person) && !advice.includes(person.contact));
  }
  assert.throws(() => retentionAdvice({ ...attendee, affiliation: "unknown" }));
  assert.throws(() => retentionAdvice({ ...attendee, affiliation: "no", role: "校友" }));
});

test("wrong origin, missing bindings, invalid keys, limits and malformed requests fail closed", async () => {
  const { env, archives, guests } = setup();
  for (const [req, config, status] of [
    [request(person, { Origin: "https://example.invalid" }), env, 403],
    [request(person, { "Content-Type": "text/plain" }), env, 415],
    [request(person), { ...env, ACCEPTING: "no" }, 503],
    [request(person), { ...env, EVENT_DB: undefined }, 503],
    [request(person), { ...env, ALUMNI_DB: undefined }, 503],
    [request(person), { ...env, EVENT_DB: env.ALUMNI_DB }, 503],
    [request(person), { ...env, EVENT_DB: env.ALUMNI_DB, ALUMNI_DB: env.EVENT_DB }, 503],
    [request(person), { ...env, SYNC_KEY: env.INDEX_KEY }, 503],
    [request(person), { ...env, SYNC_KEY: "" }, 503],
    [request(person), { ...env, INDEX_KEY: "AA==" }, 503],
    [request(person), { ...env, RECIPIENT_SPKI: "AA==" }, 503],
    [request(person), { ...env, LIMITER: undefined }, 503],
    [request(person), { ...env, LIMITER: { limit: () => ({ success: false }) } }, 429],
    [request({ ...person, contact: "" }), env, 400],
    [request({ ...person, person: "x".repeat(8193) }), env, 400]
  ]) assert.equal((await handle(req, config)).status, status);
  const preflight = await handle(new Request("https://example.invalid/register", { method: "OPTIONS", headers: { origin } }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.deepEqual(archives(), []);
  assert.deepEqual(guests(), []);
});

test("a retry cannot change a first opt-out into a desk entry", async () => {
  const { submit, guests, archives } = setup();
  for (const [i, data] of [person, { ...attending, draw: "no" }, { ...attending, draw: "pending" }].entries()) {
    const contact = "1234567810" + i;
    assert.equal((await submit({ ...data, contact })).status, 200);
    assert.equal((await submit({ ...attending, contact })).status, 200);
  }
  assert.deepEqual(guests(), []);
  assert.equal(archives().length, 3);
  assert.ok(archives().every(row => row.desk_packet === null));
});

test("archive failure creates no desk entry; a lost archive receipt is recoverable without re-entry", async () => {
  const { env, submit, archives, guests } = setup();
  assert.equal((await submit(attending, { ALUMNI_DB: offline(env.ALUMNI_DB) })).status, 503);
  assert.deepEqual(archives(), []);
  assert.deepEqual(guests(), []);
  assert.equal((await submit(attending, { ALUMNI_DB: offline(env.ALUMNI_DB, true) })).status, 503);
  assert.equal(archives().length, 1);
  assert.ok(archives()[0].desk_packet);
  assert.deepEqual(guests(), []);
  await reconcile({ ...env, ACCEPTING: "no" });
  assert.deepEqual(guests(), []);
  await reconcile(env);
  assert.equal(guests()[0].person, person.person);
  assert.equal(archives()[0].desk_packet, null);
});

test("desk outage never loses a registration or discloses a plaintext packet; retry uses original fields", async () => {
  const { env, submit, archives, guests } = setup();
  const response = await submit(attending, { EVENT_DB: offline(env.EVENT_DB) });
  assert.deepEqual(await response.json(), { status: "received" });
  assert.deepEqual(guests(), []);
  const [row] = archives();
  assert.ok(row.desk_packet);
  assert.doesNotMatch(JSON.stringify(row), /测试甲|测试单位|手机尾号|12345678900/);
  assert.deepEqual(openRecord(row, privateKey).record, attending);
  assert.equal((await submit({ ...person, person: "测试乙" })).status, 200);
  assert.equal(guests()[0].person, person.person);
  assert.equal(archives()[0].envelope, row.envelope);
  assert.equal(archives()[0].desk_packet, null);
});

test("lost desk receipt and concurrent retries preserve check-in and withdrawal state", async () => {
  const { env, submit, archives, guests } = setup();
  assert.equal((await submit(attending, { EVENT_DB: offline(env.EVENT_DB, true) })).status, 200);
  assert.ok(archives()[0].desk_packet);
  env.EVENT_DB.prepare("UPDATE guests SET name='甲',label='甲',version=1,withdrawn=1").run();
  const before = guests();
  assert.equal(before.length, 1);
  await Promise.all([reconcile(env), reconcile(env), submit({ ...attending, person: "测试乙" })]);
  assert.deepEqual(guests(), before);
  assert.equal(env.EVENT_DB.prepare("SELECT revision FROM event").first().revision, 1);
  assert.equal(archives()[0].desk_packet, null);
});

test("never publish to rehearsal or accept another registration's packet; bad rows do not block others", async () => {
  const { env, submit, archives, guests } = setup();
  env.EVENT_DB.prepare("UPDATE event SET rehearsal=1").run();
  await submit(attending);
  await submit({ ...attending, contact: "12345678901", person: "测试乙" });
  assert.deepEqual(guests(), []);
  const [one, two] = archives();
  assert.ok(one.desk_packet && two.desk_packet);
  env.EVENT_DB.prepare("UPDATE event SET rehearsal=0").run();
  env.ALUMNI_DB.prepare("UPDATE registrations SET desk_packet=? WHERE id=?").bind(two.desk_packet, one.id).run();
  await assert.rejects(reconcile(env), /Desk sync incomplete/);
  assert.equal(guests().length, 1);
  assert.equal(guests()[0].person, "测试乙");
  assert.ok(archives()[0].desk_packet);
  assert.ok(archives()[0].retry_at > one.retry_at);
  assert.equal(archives()[1].desk_packet, null);
});

test("scheduled batches drain a backlog without duplicate guests", async () => {
  const { env, submit, archives, guests } = setup();
  for (let i = 0; i < 15; i++) {
    await submit({ ...attending, contact: String(12345678900 + i) }, { EVENT_DB: offline(env.EVENT_DB) });
  }
  await reconcile(env);
  assert.equal(guests().length, 12);
  await reconcile(env);
  await reconcile(env);
  assert.equal(guests().length, 15);
  assert.ok(archives().every(row => row.desk_packet === null));
});
