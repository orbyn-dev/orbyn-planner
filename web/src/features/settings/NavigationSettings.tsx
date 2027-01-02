import { useState } from "react";
import { DEFAULT_SIDEBAR_PAGES, type MovablePage } from "../../core/navigation";
import { readSidebarPages, usePrefs } from "../../state/prefs";
import { useAssistantIdentity } from "../../state/assistantIdentity";
import { Face } from "../../ui/product/Face";
import { Icon } from "../../ui/primitives/Icon";
import { PAGE_ITEMS } from "../../ui/product/navigation";

export function NavigationSettings() {
  const { prefs: { sidebarPages }, setPrefs } = usePrefs();
  const identity = useAssistantIdentity();
  const [announcement, setAnnouncement] = useState("");
  const atDefault = PAGE_ITEMS.every(({ path }) => sidebarPages.includes(path) === DEFAULT_SIDEBAR_PAGES.includes(path));

  function move(path: MovablePage, label: string, sidebar: boolean) {
    setPrefs({ sidebarPages: sidebar ? readSidebarPages([...sidebarPages, path]) : sidebarPages.filter((page) => page !== path) });
    setAnnouncement(label + " moved to the " + (sidebar ? "sidebar" : "top bar"));
  }

  function reset() {
    if (atDefault) return;
    setPrefs({ sidebarPages: DEFAULT_SIDEBAR_PAGES });
    setAnnouncement("Navigation is back to the default");
  }

  return (
    <>
      <div className="bh navigation-heading">
        <b role="heading" aria-level={3}>Navigation</b>
        <button type="button" aria-disabled={atDefault} onClick={reset}>Reset to default</button>
      </div>
      <div className="card">
        {PAGE_ITEMS.map((item) => {
          const { path } = item;
          const assistant = path === "/assistant";
          const label = assistant ? identity.name : item.label;
          return (
            <div className="kv" key={path}>
              <span className="navigation-label">{assistant ? <><Face {...identity} /><span className="ap-name">{label}</span></> : <><Icon name={item.icon} />{label}</>}</span>
              <div className="navigation-choice" role="radiogroup" aria-label={"Where " + label + " appears"}>
                {[false, true].map((sidebar) => (
                  <label key={String(sidebar)}>
                    <input type="radio" name={"navigation" + path} checked={sidebarPages.includes(path) === sidebar} onChange={() => move(path, label, sidebar)} />
                    {sidebar ? "Sidebar" : "Top bar"}
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="st-note">Pages in the sidebar show when you leave Settings.</p>
      <span className="sr-only" aria-live="polite">{announcement}</span>
    </>
  );
}
