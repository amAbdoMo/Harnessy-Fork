export function graphemeCutIndex(characters: readonly string[], end: number): number {
  let index = Math.max(0, Math.min(Math.trunc(end), characters.length));
  while (
    index > 0 &&
    (/\p{M}/u.test(characters[index] ?? "") ||
      characters[index] === "\u200d" ||
      characters[index] === "\ufe0e" ||
      characters[index] === "\ufe0f" ||
      characters[index - 1] === "\u200d")
  ) {
    index -= 1;
  }
  // Regional indicators pair up from the start of their run, so an odd count
  // before the cut means it would split a flag.
  if (/\p{RI}/u.test(characters[index] ?? "")) {
    let pairedIndicators = 0;
    while (/\p{RI}/u.test(characters[index - 1 - pairedIndicators] ?? "")) {
      pairedIndicators += 1;
    }
    index -= pairedIndicators % 2;
  }
  return index;
}

export function truncate(text: string, maxLength = 50): string {
  const trimmed = text.trim();
  const characters = Array.from(trimmed);
  if (characters.length <= maxLength) {
    return trimmed;
  }

  const end = graphemeCutIndex(characters, maxLength);
  return `${characters.slice(0, end).join("").trimEnd()}...`;
}
