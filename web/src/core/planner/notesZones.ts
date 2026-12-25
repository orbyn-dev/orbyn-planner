import { isNoteLinkZone } from "./noteLinks";

/**
 * A zone whose records belong to Orbyn Notes. Planner passes its keys on and replaces them when a device
 * is removed, but never fetches, uploads or reports it. Task links are Planner's too in the test build.
 */
export function isNotesContentZone(zone: string, noteLinks: boolean): boolean {
  return zone.startsWith("notes-") && !(noteLinks && isNoteLinkZone(zone));
}
