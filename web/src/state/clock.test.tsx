import { act, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ClockProvider, useMinute } from "./clock";

let now: Date;
const drew = vi.fn();
function Shown() {
  const at = useMinute();
  useEffect(() => drew());
  return <p>{`${at.getDate()} at ${at.getHours()}:${at.getMinutes()}`}</p>;
}
function open(at: Date, clock = () => now) {
  now = at;
  render(<ClockProvider value={clock}><Shown /></ClockProvider>);
  drew.mockClear();
}
const lookBack = {
  visible: () => act(() => void document.dispatchEvent(new Event("visibilitychange"))),
  focused: () => act(() => void window.dispatchEvent(new Event("focus"))),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each(["visible", "focused"] as const)("shows the new day when the page is %s again after a sleep in which no timer ran", (how) => {
  open(new Date(2026, 10, 7, 22, 0));
  now = new Date(2026, 10, 8, 7, 30);
  expect(screen.getByText("7 at 22:0")).toBeVisible();
  lookBack[how]();
  expect(screen.getByText("8 at 7:30")).toBeVisible();
});

it("draws nothing when it is looked at in the same minute, or while hidden", () => {
  open(new Date(2026, 10, 7, 22, 0, 5));
  now = new Date(2026, 10, 7, 22, 0, 50);
  lookBack.visible();
  lookBack.focused();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  now = new Date(2026, 10, 7, 22, 9);
  lookBack.visible();
  expect(drew).not.toHaveBeenCalled();
});

it("draws nothing more when it is looked at after a render that already showed the new minute", () => {
  now = new Date(2026, 10, 7, 22, 0);
  const clock = () => now;
  const page = () => <ClockProvider value={clock}><Shown /></ClockProvider>;
  const { rerender } = render(page());
  now = new Date(2026, 10, 7, 22, 5);
  rerender(page());
  expect(screen.getByText("7 at 22:5")).toBeVisible();
  drew.mockClear();
  lookBack.focused();
  expect(drew).not.toHaveBeenCalled();
});

it("waits on when the timer fires just before midnight, and turns every midnight after", async () => {
  vi.setSystemTime(new Date(2026, 10, 7, 23, 59, 30));
  let behind = 0;
  open(new Date(), () => new Date(Date.now() - behind));
  behind = 500; // the clock was set back a little, so the timer comes early
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(screen.getByText("7 at 23:59")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText("8 at 0:0")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(24 * 3_600_000));
  expect(screen.getByText("9 at 0:0")).toBeVisible();
});
