import { describe, expect, it } from "vite-plus/test";

import { parseAntigravityCliQuota } from "./antigravityCliQuota.ts";

const checkedAt = "2026-12-02T12:00:00.000Z";
const resetsAt = "2026-12-02T15:00:00.000Z";

const report = (groups: ReadonlyArray<{ name: string; buckets: ReadonlyArray<unknown> }>) =>
  JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups } } });

describe("Antigravity CLI quota reports", () => {
  it("keeps model-group windows and converts remaining quota to used quota", () => {
    const limits = parseAntigravityCliQuota(
      report([
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.75, reset_time: resetsAt },
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0 },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [{ id: "3p-5h", window: "5h", remaining_fraction: 1, reset_time: null }],
        },
      ]),
      checkedAt,
    );

    expect(limits).toEqual({
      checkedAt,
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Gemini Models · 5h",
          usedPercent: 25,
          windowDurationMins: 300,
          resetsAt,
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Gemini Models · 7d",
          usedPercent: 100,
          windowDurationMins: 10_080,
        },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT models · 5h",
          usedPercent: 0,
          windowDurationMins: 300,
        },
      ],
    });
  });

  it("discards unsupported or invalid buckets without masking the real limits", () => {
    const output = report([
      {
        name: "Gemini Models",
        buckets: [
          { id: "invalid", window: "5h", remaining_fraction: 2 },
          { id: "other", window: "monthly", remaining_fraction: 0.5 },
          {
            id: "valid",
            window: "5h",
            remaining_fraction: 0.5,
            reset_time: "0001-01-01T00:00:00Z",
          },
        ],
      },
    ]);
    expect(parseAntigravityCliQuota(output, checkedAt)?.windows).toEqual([
      {
        id: "valid",
        kind: "session",
        label: "Gemini Models · 5h",
        usedPercent: 50,
        windowDurationMins: 300,
      },
    ]);
  });

  it.each(["Sign in first", '{"status":"ERROR"}', report([])])(
    "does not turn an empty or failed report into quota bars (%s)",
    (output) => expect(parseAntigravityCliQuota(output, checkedAt)).toBeUndefined(),
  );
});
