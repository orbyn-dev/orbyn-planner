// Keep shell navigation eager and the SettingsPage route lazy.
export { SettingsNavProvider, SettingsSidebar } from "./SettingsNav";
export const loadSettingsPage = () => import("./SettingsPage");
