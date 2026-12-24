import { observeResize } from "~/lib/observeResize";
import "./ComposerActivityPill.css";

/** The pill's working spinner. Only its transform animates. */
export function ActivitySpinner() {
  return (
    <span aria-hidden data-activity="spark">
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} style={{ transform: `rotate(${i * 36}deg)`, opacity: 0.22 + i * 0.086 }} />
      ))}
    </span>
  );
}

// Measure the natural content, never the animated frame. Its bottom stays pinned to the composer.
export function measurePill(content: HTMLDivElement | null) {
  const frame = content?.parentElement;
  if (!content || !frame) return;
  const stack = frame.closest<HTMLElement>("[data-chat-composer-stack]");
  const measure = () => {
    frame.style.width = `${content.offsetWidth}px`;
    frame.style.height = `${content.offsetHeight}px`;
    const headline = stack?.querySelector<HTMLElement>("[data-draft-headline]");
    if (headline) {
      const stash = content.querySelector<HTMLElement>("[data-composer-stash-drawer]");
      headline.style.setProperty("--stash-height", `${stash?.offsetHeight ?? 0}px`);
    }
  };
  measure();
  return observeResize(content, measure);
}
