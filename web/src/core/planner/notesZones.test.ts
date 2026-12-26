import { expect, it } from "vitest";
import { isNotesContentZone } from "./notesZones";

const id = "33333333-3333-4333-8333-333333333333";

it("recognises every zone Notes owns, including kinds added later", () => {
  for (const zone of ["notes-spaces", `notes-w:${id}`, `notes-j:${id}`, `notes-sync:${id}`, `notes-later:${id}`, `notes-links:${id}`]) expect(isNotesContentZone(zone, false)).toBe(true);
});

it("leaves task links to Planner only in the test build", () => {
  expect(isNotesContentZone(`notes-links:${id}`, true)).toBe(false);
  expect(isNotesContentZone("notes-links:not-a-device", true)).toBe(true);
  expect(isNotesContentZone(`notes-w:${id}`, true)).toBe(true);
});

it("never matches Planner's own zones", () => {
  for (const zone of ["list:inbox", `list:${id}`, `cal:${id}`, "planner-local-note-links-v1", "notes"]) expect(isNotesContentZone(zone, false)).toBe(false);
});
