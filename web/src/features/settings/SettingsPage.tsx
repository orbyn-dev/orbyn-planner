import { hasMacShortcuts } from "../../state/shortcuts";
import { ShortcutsSettings } from "./ShortcutsSettings";
import { consumeSettingsTarget, peekSettingsTarget, subscribeSettingsTarget } from "../../state/settingsTarget";
import { ProtectionSettings } from "../account";
import { useEffect, useState, useSyncExternalStore } from "react";
import { applyChoice, chooseTheme, currentChoice, readDarkTheme, setDarkTheme, subscribeTheme, type DarkTheme, type ThemeChoice } from "../../ui/theme";
import { usePrefs } from "../../state/prefs";
import { InstallHint } from "../../ui/product/InstallHint";
import { Icon } from "../../ui/primitives/Icon";
import type { IconName } from "../../ui/primitives/icons";
import { CalendarForms, CalendarList, UnsupportedRepeats } from "../calendar";
import { AccountSettings } from "../account";
import { NotificationsSettings } from "../notifications";
import { DeleteAccountRow } from "../account";
import { ExportSettings } from "../export";
import { TagsSettings } from "../tasks";
import { useContentFlags } from "../../lib/contentWidth";
import { PHONE_QUERY, useMediaQuery } from "../../ui/primitives/useMediaQuery";
import { OptionMenu, type MenuOption } from "../../ui/primitives/OptionMenu";
import { PopoverRow } from "../../ui/primitives/PopoverRow";
import type { WeekStart } from "../../core/planner/dates";

const THEME_ROWS = [["system", "System"], ["light", "Light"], ["dark", "Dark"]] as const;
const DARK_ROWS = [["dark", "Dark"], ["dim", "Dim"]] as const;
const WEEK_START_ROWS = [["mon", "Monday"], ["sun", "Sunday"], ["sat", "Saturday"]] as const;
const WEEK_START_OPTIONS: readonly MenuOption<WeekStart>[] = WEEK_START_ROWS.map(([value, label]) => ({ value, label }));
const WEEK_DAYS_OPTIONS: readonly MenuOption<5 | 7>[] = [{ value: 5, label: "5 days" }, { value: 7, label: "7 days" }];
const THEME_OPTIONS: readonly MenuOption<ThemeChoice>[] = THEME_ROWS.map(([value, label]) => ({ value, label }));
const DARK_OPTIONS: readonly MenuOption<DarkTheme>[] = DARK_ROWS.map(([value, label]) => ({ value, label }));
/** The Theme row says Dark for either dark theme; the Dark theme row says which one (Planner Designs settings). */
const themeValue = (choice: ThemeChoice) => (choice === "dark" || choice === "dim" ? "Dark" : choice === "light" ? "Light" : "System");
const CATEGORIES = ["Account", "Planning", "Shortcuts", "Notifications", "Connected apps", "Calendars", "Tags", "Privacy"] as const;
/** The category column icons (nf-settings-*): user, clock, keyboard, bell, link, calendar, tag, shield. */
const CATEGORY_ICON: Record<(typeof CATEGORIES)[number], IconName> = { Account: "user", Planning: "clock", Shortcuts: "keyboard", Notifications: "bell", "Connected apps": "link", Calendars: "cal", Tags: "tag", Privacy: "shield" };
/** A settings row is the design's 44px row with a divider under it (Planner Designs settings). */
const SETTING_ROW = { height: "var(--sp-44)", borderBottom: "var(--bw) solid var(--line)" } as const;

export function SettingsPage() {
  const categories = CATEGORIES.filter((c) => c !== "Shortcuts" || hasMacShortcuts());
  const wanted = useSyncExternalStore(subscribeSettingsTarget, peekSettingsTarget);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>(() => categories.find((c) => c === wanted.category) ?? "Planning");
  useEffect(() => consumeSettingsTarget(wanted), [wanted]);
  const [find, setFind] = useState("");
  const choice = useSyncExternalStore(subscribeTheme, currentChoice);
  const pickedDark = useSyncExternalStore(subscribeTheme, readDarkTheme);
  // The profile menu can pick Dark or Dim while this page is open.
  const darkTheme = choice === "dark" || choice === "dim" ? choice : pickedDark;
  const { prefs, setPrefs } = usePrefs();
  const shown = categories.filter((c) => c.toLowerCase().includes(find.trim().toLowerCase()));
  // Under 560 px the category column becomes one "Category" row above the page, and the row opens the list (Planner Designs v69 p-narrow-settings-480).
  const flags = useContentFlags();
  // On a phone the category column becomes the list (nf-phone-settings), opened by the Category row for a detail page.
  const phone = useMediaQuery(PHONE_QUERY);
  const tight = flags.tight || phone;
  const [listOpen, setListOpen] = useState(() => phone && !wanted.category);

  // The profile menu can request Account without navigating away from this page.
  const [handled, setHandled] = useState(wanted);
  if (wanted.category && wanted !== handled) {
    setHandled(wanted);
    setCategory(categories.find((c) => c === wanted.category) ?? "Planning");
    setFind("");
    setListOpen(false);
  }

  if (tight && listOpen) {
    return (
      <div className="pg">
        <div className="ps-list" role="region" aria-label="Settings">
          <h1 className="ps-title">Settings</h1>
          <label className="search ps-search">
            <Icon name="search" small />
            <input placeholder="Find a setting" aria-label="Find a setting" value={find} onChange={(e) => setFind(e.target.value)} />
          </label>
          <div className="catlist ps-cats">
            {shown.map((c) => (
              <button
                key={c}
                type="button"
                className={c === category ? "ps-cat on" : "ps-cat"}
                aria-current={c === category ? "true" : undefined}
                onClick={() => {
                  setCategory(c);
                  setFind("");
                  setListOpen(false);
                }}
              >
                <Icon name={CATEGORY_ICON[c]} small />
                <span className="lbl">{c}</span>
                <Icon name="right" small />
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pg">
      <div className={tight ? "st-split tight" : "st-split"}>
      {!tight && <div className="l st-nav">
        <label className="search st-search">
          <Icon name="search" small />
          <input placeholder="Find a setting" aria-label="Find a setting" value={find} onChange={(e) => setFind(e.target.value)} />
        </label>
        {shown.map((c) => (
          <button key={c} type="button" className={c === category ? "nav st-navitem on" : "nav st-navitem"} aria-current={c === category ? "true" : undefined} onClick={() => setCategory(c)}>
            <Icon name={CATEGORY_ICON[c]} />
            <span className="lbl">{c}</span>
          </button>
        ))}
      </div>}
      <div className={tight ? "r st-main tight" : "r st-main"}>
        <h1 className="sr-only">Settings</h1>
        <div className="ph st-ph">
          <h2 className="st-title">{phone ? "Settings" : category}</h2>
        </div>
        <div className="pad st-pad">
          {tight && (
            <button type="button" className="ps-catrow" aria-haspopup="true" onClick={() => setListOpen(true)}>
              <span className="lbl">Category</span>
              <span className="val">
                {category} <Icon name="right" small />
              </span>
            </button>
          )}
          {category === "Planning" ? (
            <>
              <div className="bh"><b>Your week</b><span></span></div>
              <div className="card" style={{ gap: 0, padding: "0 var(--sp-14)" }}>
                <PopoverRow
                  label="Week starts on"
                  value={WEEK_START_ROWS.find(([d]) => d === prefs.weekStart)![1]}
                  rowStyle={SETTING_ROW}
                  note={false}
                >
                  {({ close }) => (
                    <OptionMenu label="Week starts on" options={WEEK_START_OPTIONS} selected={prefs.weekStart} onPick={(d) => { setPrefs({ weekStart: d }); close(); }} />
                  )}
                </PopoverRow>
                <PopoverRow
                  label="Days in the week view"
                  value={`${prefs.weekDays} days`}
                  rowStyle={{ ...SETTING_ROW, borderBottom: undefined }}
                  note={false}
                >
                  {({ close }) => (
                    <OptionMenu label="Days in the week view" options={WEEK_DAYS_OPTIONS} selected={prefs.weekDays} onPick={(n) => { setPrefs({ weekDays: n }); close(); }} />
                  )}
                </PopoverRow>
              </div>
              <div className="bh"><b>Appearance</b><span></span></div>
              <div className="card" style={{ gap: 0, padding: "0 var(--sp-14)" }}>
                <PopoverRow label="Theme" value={themeValue(choice)} rowStyle={SETTING_ROW} note={false}>
                  {({ close }) => (
                    <OptionMenu
                      label="Theme"
                      options={THEME_OPTIONS}
                      selected={choice === "dim" ? "dark" : choice}
                      onPick={(c) => {
                        // Dark uses the dark theme chosen below.
                        const next: ThemeChoice = c === "dark" ? darkTheme : c;
                        chooseTheme(next);
                        close();
                      }}
                    />
                  )}
                </PopoverRow>
                {/* The frame names both dark themes rather than the chosen one (Planner Designs settings); the menu marks the choice. */}
                <PopoverRow label="Dark theme" value="Dark · Dim" rowStyle={{ ...SETTING_ROW, borderBottom: undefined }} note={false}>
                  {({ close }) => (
                    <OptionMenu
                      label="Dark theme"
                      options={DARK_OPTIONS}
                      selected={darkTheme}
                      onPick={(d) => {
                        setDarkTheme(d);
                        // Chosen Dark now follows it; System follows it when the system is dark.
                        if (choice === "dark" || choice === "dim") {
                          chooseTheme(d);
                        } else applyChoice(choice);
                        close();
                      }}
                    />
                  )}
                </PopoverRow>
              </div>
              <InstallHint />
            </>
          ) : category === "Shortcuts" ? (
            <ShortcutsSettings />
          ) : category === "Account" ? (
            <AccountSettings />
          ) : category === "Notifications" ? (
            <NotificationsSettings />
          ) : category === "Calendars" ? (
            <>
              <div className="bh"><b>Your calendars</b><span></span></div>
              <div className="card" style={{ gap: 0, padding: "0 var(--sp-14)" }}>
                <CalendarList />
              </div>
              <CalendarForms />
              <UnsupportedRepeats />
              <span className="t3" style={{ fontSize: "var(--fs-12-5)" }}>
                Subscribed calendars are read from their link in this browser, once an hour while Orbyn Planner is open. Some servers don’t allow that yet.
              </span>
            </>
          ) : category === "Privacy" ? (
            <>
              <ProtectionSettings onReviewDevices={() => setCategory("Account")} />
              <ExportSettings>
                <DeleteAccountRow />
              </ExportSettings>
            </>
          ) : category === "Tags" ? (
            <TagsSettings />
          ) : (
            <p className="quiet">Nothing to set here yet.</p>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
