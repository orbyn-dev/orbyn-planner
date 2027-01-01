import { expect, it } from "vitest";
import { readNote } from "./notes";

it("reads a note", () => {
  for (const ask of ["Remember: no calls before 10", "remember that no calls before 10", "  REMEMBER no calls before 10  "]) {
    expect(readNote(ask)).toBe("no calls before 10");
  }
  for (const ask of ["Do you remember Sam?", "Remember", "Remember: ", "remember that", "remember me",
    "remember to call Sam", "remembering Sam", "Add remember Sam", "Remember what I said about Sam?"]) {
    expect(readNote(ask)).toBeNull();
  }
  expect(readNote("Remember: me and Ana are off on Fridays")).toBe("me and Ana are off on Fridays");
});
