import { useShellMenu } from "./shellMenus";
import { Icon } from "../ui/primitives/Icon";
import { Link } from "../state/router";
import type { NavItem } from "../ui/product/navigation";

export function NavLink({ item, contextMenu, className = "nav", onNavigate, badge, collapsed = false }: { item: NavItem; contextMenu?: "lists" | "settings"; className?: string; onNavigate?: () => void; /** The unread count. */ badge?: string; collapsed?: boolean }) {
  const menu = useShellMenu();
  const name = badge ? `${item.label}, ${badge} unread` : item.label;
  return (
    <Link {...(contextMenu && menu(name, contextMenu))} to={item.path} className={className} onClick={onNavigate} title={collapsed ? name : undefined} aria-label={name}>
      <Icon name={item.icon} />
      <span className="lbl side-label">{item.label}</span>
      {badge && <span className="n side-label">{badge}</span>}
    </Link>
  );
}
