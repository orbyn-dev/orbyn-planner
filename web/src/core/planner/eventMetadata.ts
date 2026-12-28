import { LIST_COLOURS, type ListColour } from "./types";

/** Invalid remote metadata is ignored; callers may retain the last valid value. */
export function eventMetadataFields(fields: Record<string, unknown>): Record<string, unknown> {
  const result = { ...fields };
  if ("profile" in result) {
    if (typeof result.profile !== "string" || result.profile.trim().length > 80) delete result.profile;
    else result.profile = result.profile.trim();
  }
  if ("colour" in result && result.colour !== null && !LIST_COLOURS.includes(result.colour as ListColour)) delete result.colour;
  return result;
}

/** Reject invalid local edits before any record or outbox entry is written. */
export function validateEventMetadata(fields: Record<string, unknown>): Record<string, unknown> {
  const cleaned = eventMetadataFields(fields);
  for (const key of ["profile", "colour"]) {
    if (key in fields && !(key in cleaned)) throw new Error(`Invalid event ${key}`);
  }
  return cleaned;
}
