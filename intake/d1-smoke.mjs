// Local workerd + two ephemeral D1 databases. No deployment credentials or live bindings.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { eventAction } from "../host/event.mjs";
import { openRecord } from "./open.mjs";

const { Miniflare, convertV4MiniflareOptions } = createRequire(import.meta.url)("miniflare");
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
const options = {
  modules: ["worker", "registration", "event"].map(name => ({ type: "ESModule", path: `intake/${name}.mjs` })),
  compatibilityDate: "2026-01-01",
  d1Databases: ["ALUMNI_DB", "EVENT_DB"],
  ratelimits: { LIMITER: { namespace_id: "2027", simple: { limit: 10, period: 60 } } },
  bindings: {
    ACCEPTING: "yes", INDEX_KEY: randomBytes(32).toString("base64"), SYNC_KEY: randomBytes(32).toString("base64"),
    RECIPIENT_SPKI: publicKey.export({ type: "spki", format: "der" }).toString("base64")
  }
};
const mf = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);

async function initialize(db, source) {
  // Let SQLite split the schema into statements without breaking multiline triggers.
  const schema = new DatabaseSync(":memory:");
  schema.exec(readFileSync(source, "utf8"));
  for (const row of schema.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid").all()) {
    await db.prepare(row.sql).run();
  }
  schema.close();
}

function register(person, contact, draw = "yes") {
  return mf.dispatchFetch("https://example.invalid/register", {
    method: "POST", headers: {
      Origin: "https://fudanxian.github.io", "CF-Connecting-IP": "192.0.2.10", "Content-Type": "application/json"
    },
    body: JSON.stringify({ person, draw, affiliation: "yes", attend: "on", role: "校友", channel: "手机", contact })
  });
}

try {
  const archive = await mf.getD1Database("ALUMNI_DB");
  const event = await mf.getD1Database("EVENT_DB");
  await initialize(archive, "intake/schema.sql");
  await initialize(event, "checkin/schema.sql");
  await event.prepare("INSERT INTO event(day) VALUES ('2027-01-10')").run();
  const responses = await Promise.all([
    register("虚构甲", "12345678900"), register("虚构乙", "+86 12345678900"), register("虚构丙", "12345678901", "no")
  ]);
  assert.deepEqual(responses.map(r => r.status), [200, 200, 200]);
  const rows = await archive.prepare("SELECT * FROM registrations").all();
  assert.equal(rows.results.length, 2);
  assert.ok(rows.results.every(row => row.desk_packet === null));
  const attendee = rows.results.map(row => openRecord(row, privateKey)).find(r => r.record.draw === "yes");
  const { body: { rows: guests } } = await eventAction(event, "/api/desk", {});
  assert.equal(guests.length, 1);
  assert.equal(guests[0].person, attendee.record.person);
  const confirm = { id: guests[0].id, name: "虚构甲", version: 0, confirmed: true };
  assert.equal((await eventAction(event, "/api/confirm", confirm)).status, 200);
  const round = await eventAction(event, "/api/draw", {
    prize: "幸运奖", count: 1, revision: 1, requestId: crypto.randomUUID()
  });
  assert.equal(round.status, 200);
  assert.equal(round.body.pool.length, 0);
  assert.deepEqual(round.body.rounds[0].tickets, [confirm.id]);
  console.log("D1: 3 submissions, 2 archives, 1 eligible, 1 check-in, 1 winner.");
} finally {
  await mf.dispose();
}
