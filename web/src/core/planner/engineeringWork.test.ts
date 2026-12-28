import { describe, it } from "vitest";

// Planned tests from #326. Turn each into a real test before writing the code it covers.
describe("Engineering work", () => {
  it.todo("ticks a task when its pull request merges");
  it.todo("does not tick it again after it is reopened");
  it.todo("does not count a closed pull request as done");
  it.todo("keeps finished unplanned work out of the counts");
  it.todo("refuses an unknown version");
});
