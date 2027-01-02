import test from "node:test";
import assert from "node:assert/strict";
import { validate } from "../intake/registration.mjs";
import { deskFields, guestId } from "../intake/event.mjs";
import { mergeRoster } from "../host/roster.mjs";

const base = { person: "测试甲", channel: "手机", contact: "12345678900", affiliation: "yes" };
const attendee = { ...base, attend: "on", draw: "yes", role: "校友" };
const guest = { ...attendee, affiliation: "no", role: "校友亲属", remarks: "父亲" };
const fields = data => deskFields(validate(data), "2027-01-01T00:00:00Z");
const empty = { pool: [], rounds: [], withdrawn: [], names: {} };

test("only event + raffle opt-ins are candidates, independent of affiliation", () => {
  assert.equal(fields(base), null);
  assert.equal(fields({ ...attendee, draw: "no" }), null);
  assert.equal(fields({ ...attendee, draw: "pending" }), null);
  assert.deepEqual(fields(guest), { person: guest.person, hint: "手机尾号 8900" });
  assert.equal(fields({ ...guest, affiliation: "pending" }).person, guest.person);
});

test("never copy contact-like names, email addresses or WeChat handles to the desk", () => {
  for (const person of ["123-4567-8900", "姓名 １２３４５６７８９００", "abc@example.invalid"]) {
    assert.equal(fields({ ...attendee, person }).person, "待核对称呼");
  }
  for (const [channel, contact] of [["微信", "Demo_ID"], ["微信", "Demo-ID"], ["邮箱", "Guest@Example.invalid"]]) {
    const row = fields({ ...attendee, channel, contact, person: contact });
    assert.equal(row.person, "待核对称呼");
    assert.ok(row.hint.startsWith(`${channel}登记`));
    assert.ok(!row.hint.includes(contact));
  }
});

test("withdrawn and won identities cannot re-enter; winners keep the original name", async () => {
  const entries = await Promise.all(["甲", "乙", "丙"].map(async name => ({ name, id: await guestId(name) })));
  const [first, second] = entries;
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
