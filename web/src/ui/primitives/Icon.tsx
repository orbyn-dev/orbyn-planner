import { ICONS, type IconName } from "./icons";

export function Icon({ name, small = false, size }: { name: IconName; small?: boolean; size?: number }) {
  const Glyph = ICONS[name];
  return (
    <Glyph
      className={small ? "ic sm" : "ic"}
      style={size ? { width: size, height: size } : undefined}
      aria-hidden="true"
    />
  );
}
