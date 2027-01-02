import type { Project } from "../core/planner/types";

const names: Record<string, string> = {
  "/today": "Today",
  "/tasks": "Tasks",
  "/calendar": "Calendar",
  "/lists": "Lists",
  "/projects": "Projects",
  "/assistant": "Assistant",
  "/progress": "Progress",
  "/notifications": "Notifications",
  "/completed": "Completed and deleted",
  "/settings": "Settings",
};

export function pageName(path: string, { projects }: { projects: readonly Pick<Project, "id" | "name">[] }, assistant?: string): string {
  if (path === "/assistant" && assistant) return assistant;
  const project = /^\/projects\/([^/]+)$/.exec(path);
  if (!project) return names[path] ?? "Today";
  try {
    const id = decodeURIComponent(project[1]!);
    return projects.find((item) => item.id === id)?.name ?? "Project";
  } catch {
    return "Project";
  }
}
