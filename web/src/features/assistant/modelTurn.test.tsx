import { describe, it } from "vitest";

// Planned tests from #326. Turn each into a real test before writing the code it covers.
describe("model turn", () => {
  it.todo("the starters never use the model");
  it.todo("sends only this chat and what the tools return");
  it.todo("shows an answer as plain text");
  it.todo("stop keeps what was written");
  it.todo("an answer never lands in another chat");
  it.todo("keeps the message when the key is refused, and tries again");
  it.todo("says a limit was reached");
  it.todo("says the provider could not be reached");
  it.todo("says the model is not available");
  it.todo("says the key could not be read on this computer");
  it.todo("says the provider couldn't answer");
  it.todo("shows no model on the Assistant page");
  it.todo("says to use the computer in a browser");
});
