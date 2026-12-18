/** A fresh object distinguishes two requests for the same category, even across interrupted renders. */
type SettingsTarget = { readonly category: string | null };
let target: SettingsTarget = { category: null };
const listeners = new Set<() => void>();

export function subscribeSettingsTarget(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const peekSettingsTarget = () => target;

function publish(category: string | null): void {
  target = { category };
  listeners.forEach((listener) => listener());
}

export const setSettingsTarget = (category: string) => publish(category);

export function takeSettingsTarget(): string | null {
  const { category } = target;
  if (category !== null) publish(null);
  return category;
}

/** Only a committed render may consume the request it observed. */
export function consumeSettingsTarget(expected: SettingsTarget): void {
  if (target === expected) takeSettingsTarget();
}
