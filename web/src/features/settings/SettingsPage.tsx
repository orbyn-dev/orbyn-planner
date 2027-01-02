import { NavigationSettings } from "./NavigationSettings";
import { ModelSettings } from "../assistant";
import { ConnectedApps } from "./ConnectedApps";
import { usePlannerAccountId } from "../../state/account";
import { useOwnerAccount } from "../../state/store";
import { deleteAllChats, useChats } from "../../state/assistantChats";
import { Modal } from "../../ui/primitives/Modal";
import { filterCategories, SETTINGS_ICONS, useSettingsNav } from "./SettingsNav";
import { ShortcutsSettings } from "./ShortcutsSettings";
import { ProtectionSettings } from "../account";
import { useState, useSyncExternalStore } from "react";
import { applyChoice, chooseTheme, currentChoice, readDarkTheme, setDarkTheme, subscribeTheme, type DarkTheme, type ThemeChoice } from "../../ui/theme";
import { usePrefs } from "../../state/prefs";
import { InstallHint } from "../../ui/product/InstallHint";
import { Icon } from "../../ui/primitives/Icon";
import { CalendarForms, CalendarList, UnsupportedRepeats } from "../calendar";
import { AccountSettings } from "../account";
import { NotificationsSettings } from "../notifications";
import { DeleteAccountRow } from "../account";
import { ExportSettings } from "../export";
import { TagsSettings } from "../tasks";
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
/** A settings row is the design's 44px row with a divider under it (Planner Designs settings). */
const SETTING_ROW = { height: "var(--sp-44)", borderBottom: "var(--bw) solid var(--line)" } as const;

export function SettingsPage() {
  const { category, setCategory, inSidebar, wanted } = useSettingsNav();
  const openOwnerAccount = useOwnerAccount();
  const [find, setFind] = useState("");
  const choice = useSyncExternalStore(subscribeTheme, currentChoice);
  const pickedDark = useSyncExternalStore(subscribeTheme, readDarkTheme);
  // The profile menu can pick Dark or Dim while this page is open.
  const darkTheme = choice === "dark" || choice === "dim" ? choice : pickedDark;
  const { prefs, setPrefs } = usePrefs();
  const shown = filterCategories(find);
  const phone = useMediaQuery(PHONE_QUERY);
  const tight = !inSidebar || phone;
  const [listOpen, setListOpen] = useState(() => phone && !wanted.category);

  // The profile menu can request Account without navigating away from this page.
  const [handled, setHandled] = useState(wanted);
  if (wanted.category && wanted !== handled) {
    setHandled(wanted);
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
                  if (c === "Account" && openOwnerAccount) return openOwnerAccount();
                  setCategory(c);
                  setFind("");
                  setListOpen(false);
                }}
              >
                <Icon name={SETTINGS_ICONS[c]} small />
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
      <div className="st-split tight">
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
              {!phone && <NavigationSettings />}
              <InstallHint />
            </>
          ) : category === "Assistant" ? (
            <><ModelSettings /><ChatSettings /></>
          ) : category === "Shortcuts" ? (
            <ShortcutsSettings />
          ) : category === "Account" ? (
            <AccountSettings />
          ) : category === "Connected apps" ? (
            <ConnectedApps />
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

function ChatSettings() {
  const account = usePlannerAccountId();
  const { chats, ready, saved } = useChats(account);
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState(false);
  const count = chats.length;
  return (
    <>
      <div className="bh"><b>Chat history</b></div>
      <div className="card">
        <div className="ap-line"><span>Saved chats <small>Kept on this device</small></span>{ready && count}</div>
        <div className="ap-line">
          <span>Delete chat history</span>
          <button className="ghost red" aria-label="Delete chat history" disabled={!count} onClick={() => setConfirm(true)}>Delete</button>
        </div>
        {(!saved || failure) && <p className="red-text" role="alert">{failure ? "Couldn’t delete chats." : "This chat isn’t saved on this device."}</p>}
      </div>
      {confirm && <Modal label="Delete chat history" onClose={() => setConfirm(false)}>
        <p>Delete all {count} {count === 1 ? "chat" : "chats"}? This cannot be undone.</p>
        <div className="ap-actions">
          <button className="ghost" onClick={() => setConfirm(false)}>Cancel</button>
          <button className="danger" onClick={async () => {
            setConfirm(false);
            setFailure(false);
            try { await deleteAllChats(account); } catch { setFailure(true); }
          }}>Delete</button>
        </div>
      </Modal>}
    </>
  );
}
