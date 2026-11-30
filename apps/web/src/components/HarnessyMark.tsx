import type { ComponentProps } from "react";

export function HarnessyMark(props: Omit<ComponentProps<"img">, "src" | "alt">) {
  return <img {...props} src="/harnessy-mark.png" alt="" />;
}
