import test from "node:test";
import assert from "node:assert/strict";
import { testDb } from "../checkin/test-db.mjs";
import { eventAction } from "./event.mjs";

const id = n => "guest-" + n.toString(16).padStart(64, "0");
const names = ["甲", "乙", "丙", "丁"];
const draw = (revision, count = 1) => ({ revision, count, requestId: crypto.randomUUID(), prize: "幸运奖" });

function demo(size = 4) {
  const db = testDb();
  for (let i = 0; i < size; i++) {
    db.prepare("INSERT INTO guests(id,person,hint) VALUES (?,?,?)").bind(id(i), "登记人", "手机尾号 8900").run();
  }
  const call = (path, body = {}) => eventAction(db, "/api/" + path, body);
  const confirm = (i, name = names[i], version = 0) => call("confirm", { id: id(i), name, version, confirmed: true });
  const state = async () => (await call("roster")).body;
  return { db, call, confirm, state };
}

test("per-guest optimistic updates, unique display names, no registration fields on stage", async () => {
  const { call, confirm, state } = demo();
  assert.equal((await call("confirm", { id: id(0), name: "甲", version: 0 })).status, 400);
  for (const name of ["邮箱", "12345678900", "FD-0001", "x@y.com", ""]) assert.equal((await confirm(0, name)).status, 400);
  const edits = await Promise.all([confirm(0), confirm(0), confirm(1)]);
  assert.deepEqual(edits.map(r => r.status), [200, 409, 200]);
  assert.equal((await confirm(2, " 甲 ")).status, 409);
  assert.equal((await confirm(0, null)).status, 409);
  assert.equal((await confirm(0, null, 1)).status, 200);
  assert.equal((await confirm(0)).status, 409);
  const roster = await state();
  assert.deepEqual(roster.pool, [id(1)]);
  assert.doesNotMatch(JSON.stringify(roster), /尾号|8900|登记人|person|hint/);
});

test("stale confirmation, client choices, excessive count, concurrent rounds and retries", async () => {
  const { call, confirm, state } = demo();
  await confirm(0);
  const old = await state();
  await confirm(1);
  assert.equal((await call("draw", draw(old.revision))).status, 409);
  const { revision } = await state();
  for (const invalid of [draw(revision, 0), draw(revision, 11), draw(revision, 1.5),
    { ...draw(revision), tickets: [id(0)] }, { ...draw(revision), prize: "其他" }]) {
    assert.equal((await call("draw", invalid)).status, 400);
  }
  assert.equal((await call("draw", draw(revision, 3))).status, 409);
  const attempts = [draw(revision, 2), draw(revision)];
  const replies = await Promise.all(attempts.map(d => call("draw", d)));
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409]);
  const after = await state();
  assert.equal(after.rounds.length, 1);
  const first = attempts.find(a => a.requestId === after.rounds[0].requestId);
  assert.equal(after.rounds[0].tickets.length, first.count);
  assert.equal((await call("draw", first)).status, 200);
  assert.deepEqual(await state(), after);
  assert.equal((await call("reset", { revision: after.revision, confirmed: true })).status, 409);
  assert.deepEqual(await state(), after);
});

test("revoking a winner or a withdrawal cannot undo either, even with a different name", async () => {
  const { db, call, confirm, state } = demo();
  await confirm(0);
  await call("draw", draw((await state()).revision));
  await confirm(0, null, 1);
  assert.equal((await confirm(1, "甲")).status, 409);
  await confirm(0, "改称呼", 2);
  await confirm(1);
  await call("withdraw", { id: id(1), revision: (await state()).revision });
  await confirm(1, null, 1);
  await confirm(1, "另一个称呼", 2);
  const current = await state();
  assert.deepEqual(current.pool, []);
  assert.equal(current.names[id(0)], "甲");
  assert.deepEqual(current.withdrawn, [id(1)]);
  db.prepare("UPDATE event SET rehearsal=1").run();
  assert.equal((await call("reset", { revision: current.revision, confirmed: true })).status, 200);
  assert.equal((await state()).pool.length, 2);
});

test("batch rollback leaves no partial draw or new revision if one winner cannot be saved", async () => {
  const { db, call, confirm, state } = demo();
  await confirm(0);
  await confirm(1);
  const before = await state();
  db.prepare(`CREATE TRIGGER fail BEFORE INSERT ON winners WHEN NEW.position=1
    BEGIN SELECT RAISE(ABORT,'test failure'); END`).run();
  await assert.rejects(call("draw", draw(before.revision, 2)));
  assert.deepEqual(await state(), before);
});

test("500-person cap and ten winners per round, no repeats", async () => {
  const { call, confirm, state } = demo(501);
  for (let i = 0; i < 501; i++) {
    const reply = await confirm(i, "测试" + String.fromCodePoint(0x4e00 + i));
    assert.equal(reply.status, i < 500 ? 200 : 409);
  }
  let next = await state();
  for (let i = 0; i < 50; i++) next = (await call("draw", draw(next.revision, 10))).body;
  assert.equal(next.pool.length, 0);
  assert.equal(new Set(next.rounds.flatMap(r => r.tickets)).size, 500);
});
