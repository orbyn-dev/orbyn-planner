import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

export type IconButtonSize = "sm" | "md";

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "aria-label"> {
  /** The accessible name; an icon alone is not read out. */
  label: string;
  icon: ReactNode;
  size?: IconButtonSize;
  type?: "button" | "submit" | "reset";
}

/** A quiet native icon button: 28 px (24 px small), a 6 px corner, and `aria-pressed` shown as the soft selected fill. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, size = "md", type = "button", className, disabled, ...rest },
  ref,
) {
  const classes = ["native-icon-btn", `native-icon-btn-${size}`, className].filter(Boolean).join(" ");
  return (
    <button ref={ref} type={type} className={classes} aria-label={label} disabled={disabled} {...rest}>
      <span className="native-icon-btn-glyph" aria-hidden="true">{icon}</span>
    </button>
  );
});

