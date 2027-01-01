export function readNote(text: string): string | null {
  const match = /^remember(\s*:\s*|\s+)(.*)$/is.exec(text.trim());
  const note = match?.[2]?.replace(/^that(?:\s+|$)/i, "").trim();
  // Without a colon, a to-do or a question is not a note.
  const unclear = !match?.[1]?.includes(":") && /^(?:to|me)\b|\?$/i.test(note ?? "");
  return note && !unclear ? note : null;
}
