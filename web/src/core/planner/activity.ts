import type { EngineeringLinks, WorkItem } from "./engineeringWork";

export function activityOf(items: readonly WorkItem[], links: EngineeringLinks) {
  const linked = items.filter(i => links.items[i.key] || links.projects[i.projectId]);
  return {
    needsYou: linked.filter(i => i.state === "needs_you" || i.state === "failed")
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    running: linked.filter(i => i.state === "running"),
  };
}
