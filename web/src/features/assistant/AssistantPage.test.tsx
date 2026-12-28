import { describe, it } from "vitest";

// Planned tests from #326. Turn each into a real test before writing the code it covers.
describe("Assistant page", () => {
  it.todo("shows the ask state");
  it.todo("shows the plan state");
  it.todo("shows the saved state");
  it.todo("shows the progress state");
  it.todo("shows the review state");
  it.todo("shows the empty state");
  it.todo("ticking a row in an answer updates the panel and the Progress page");
  it.todo("pressing Apply twice saves once");
  it.todo("discard changes nothing");
  it.todo("apply then undo restores the day");
  it.todo("says reminders are off");
  it.todo("does not say saved when saving failed");
  it.todo("keeps today's Left after planning tomorrow");
  it.todo("keeps the conversation while changing pages, and clears it on sign-out");
});
