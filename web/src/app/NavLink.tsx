import { useShellMenu } from "./shellMenus";
import { assistantLabel, Face } from "../ui/product/Face";
import { Icon } from "../ui/primitives/Icon";
import { useAssistantIdentity } from "../state/assistantIdentity";
import { Link } from "../state/router";
import type { NavItem } from "../ui/product/navigation";

export function NavLink({ item, contextMenu, className = "nav", onNavigate, badge, collapsed = false }: { item: NavItem; contextMenu?: "lists" | "settings"; className?: string; onNavigate?: () => void; /** The unread count. */ badge?: string; collapsed?: boolean }) {
  const menu = useShellMenu();
  const identity = useAssistantIdentity();
  const assistant = item.path === "/assistant" && identity;
  const name = assistant ? assistantLabel(assistant) : badge ? `${item.label}, ${badge} unread` : item.label;
  return (
    <Link {...(contextMenu && menu(name, contextMenu))} to={item.path} className={className} onClick={onNavigate} title={collapsed ? name : undefined} aria-label={name}>
      {assistant ? <Face {...assistant} /> : <Icon name={item.icon} />}
      <span className={"lbl side-label" + (assistant ? " ap-name" : "")}>{assistant ? assistant.name : item.label}</span>
      {badge && <span className="n side-label">{badge}</span>}
    </Link>
  );
}
