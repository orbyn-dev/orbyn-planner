// Execute production adapters directly, without a running app or a profile.
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
registerHooks({
  resolve(name, context, next) {
    return next(name.startsWith(".") && !name.endsWith(".ts") ? name + ".ts" : name, context);
  },
});
const { viewOf, storedOf, applyFields } = await import("../src/core/planner/records.ts");
const { stampFields, sanitizeFields } = await import("../src/core/sync/mapping.ts");
const { occurrences, splitAt } = await import("../src/core/planner/repeat.ts");
const { keyBetween } = await import("../src/core/planner/order.ts");
const { reminderTime } = await import("../src/core/planner/reminderSchedule.ts");
const { zonedInstant } = await import("../src/core/planner/zones.ts");
const fixture = JSON.parse(readFileSync(new URL("../../compatibility/records.json", import.meta.url)));
const views = fixture.records.map(([type, raw]) => viewOf(type, sanitizeFields(type, raw)));
const [task, copy, project, tag, calendar, event, override] = views;
assert.deepEqual(task.tags, [tag.id]);
assert.equal(task.sectionId, project.sections[0].id);
assert.equal(copy.overrideOf.id, task.id);
assert.equal(override.overrideOf.id, event.id);
assert.equal(event.calendarId, calendar.id);
const fields = fixture.records.map(([type, raw], i) => {
  const stored = storedOf(type, views[i]);
  assert.deepEqual(stored, raw);
  if (raw.repeat) {
    assert.deepEqual(storedOf(type, applyFields(type, views[i], { repeat: raw.repeat })), raw);
  }
  return stampFields(stored, fixture.stamp);
});
const series = [task, event].map(({ repeat }, i) => ({
  days: occurrences(repeat, repeat.start, "2029-01-01"),
  split: splitAt(repeat, fixture.split[i]).map(part => {
    assert.deepEqual(part.extension, repeat.extension);
    const { start, repeat: rule, skipped } = part;
    return { start, repeat: rule, skipped };
  }),
}));
console.log(JSON.stringify({
  fields, series, key: keyBetween(...task.checklist.map(step => step.order)),
  instants: fixture.walls.map(wall => zonedInstant(fixture.zone, ...wall.split(/[-T:]/).map(Number)).getTime()),
  reminders: [task, { ...task, due: "2028-03-12", reminder: 1440 }].map(t => reminderTime(t).getTime()),
}));
