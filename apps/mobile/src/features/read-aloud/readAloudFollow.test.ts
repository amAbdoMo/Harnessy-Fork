import { expect, it, vi } from "vite-plus/test";
import {
  followReadAloud,
  getReadAloudAway,
  markReadAloudUserScroll,
  readAloudFeedScrolled,
  registerReadAloudFeed,
  scrollToReadAloud,
  type ReadAloudSpan,
} from "./readAloudFollow";

it("ignores a late layout callback from a thread that has lost focus", () => {
  const callbacks: Array<(view: ReadAloudSpan) => void> = [];
  const scrollBy = vi.fn();
  const leave = registerReadAloudFeed({
    measure: (callback) => callbacks.push(callback),
    offset: () => 0,
    scrollBy,
  });
  followReadAloud("old", { top: 860, height: 20 });
  const leaveNext = registerReadAloudFeed({
    measure: (callback) => callback({ top: 0, height: 500 }),
    offset: () => 0,
    scrollBy,
  });
  try {
    leave();
    followReadAloud("new", { top: 220, height: 20 });
    callbacks[0]!({ top: 0, height: 500 });
    expect(scrollBy).not.toHaveBeenCalled();
    expect(getReadAloudAway()).toBeNull();
  } finally {
    leaveNext();
  }
});

it("lets the reader scroll away and jump back to the spoken line", () => {
  let offset = 0;
  const leave = registerReadAloudFeed({
    measure: (callback) => callback({ top: 0, height: 500 }),
    offset: () => offset,
    scrollBy: (delta) => {
      offset += delta;
    },
  });
  try {
    followReadAloud("reply", { top: 220, height: 20 });
    markReadAloudUserScroll();
    offset = 500;
    readAloudFeedScrolled();
    expect(getReadAloudAway()).toEqual({ id: "reply", side: "above" });
    scrollToReadAloud();
    readAloudFeedScrolled();
    expect(offset).toBe(20);
    expect(getReadAloudAway()).toBeNull();
  } finally {
    leave();
  }
});
