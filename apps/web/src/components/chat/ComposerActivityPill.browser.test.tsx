import { EnvironmentId, RuntimeRequestId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { ComposerActivityPill } from "./ComposerActivityPill";
import { ComposerSurface } from "./ComposerSurface";
import "../../index.css";

const ENV_ID = EnvironmentId.make("env-local");
const FIXED_TIMESTAMP = "2026-12-24T12:00:00.000Z";

describe("ComposerActivityPill", () => {
  it("floats the Working pill cleanly above the composer surface instead of inside it", async () => {
    await using screen = await render(
      <div className="p-24">
        <div data-chat-composer-stack="true" className="relative mx-auto w-[640px]">
          <ComposerActivityPill
            environmentId={ENV_ID}
            working
            startedAt={FIXED_TIMESTAMP}
            question={null}
            approval={null}
            secret={null}
          />
          <ComposerSurface.Shell>
            <ComposerSurface.Host>
              <ComposerSurface.Main>
                <div data-testid="composer-box" className="h-24 w-full" />
              </ComposerSurface.Main>
            </ComposerSurface.Host>
          </ComposerSurface.Shell>
        </div>
      </div>,
    );

    const pillFrame = screen.container.querySelector<HTMLElement>('[data-activity="frame"]');
    const composerHost = screen.container.querySelector<HTMLElement>('[data-slot="composer-host"]');
    const spinner = screen.container.querySelector<HTMLElement>('[data-activity="spark"]');
    expect(pillFrame).not.toBeNull();
    expect(composerHost).not.toBeNull();
    expect(spinner).not.toBeNull();

    const pillRect = pillFrame!.getBoundingClientRect();
    const hostRect = composerHost!.getBoundingClientRect();
    // Pill must float cleanly above the composer box with ~8px gap, never inside its border.
    expect(pillRect.bottom).toBeLessThanOrEqual(hostRect.top - 4);
    expect(pillFrame!.textContent).toContain("Working");
  });

  it("floats pending command approval above the composer with Decline and Approve buttons", async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    await using screen = await render(
      <div className="p-48">
        <div data-chat-composer-stack="true" className="relative mx-auto w-[640px]">
          <ComposerActivityPill
            environmentId={ENV_ID}
            working
            startedAt={FIXED_TIMESTAMP}
            question={null}
            approval={{
              approval: {
                requestId: RuntimeRequestId.make("req-1"),
                requestKind: "command",
                detail: "npm run db:reset -- --env test",
                createdAt: FIXED_TIMESTAMP,
                responseCapability: "live",
              },
              pendingCount: 1,
              disabled: false,
              isResponding: false,
              onRespondToApproval: onRespond,
            }}
            secret={null}
          />
          <ComposerSurface.Shell>
            <ComposerSurface.Host>
              <ComposerSurface.Main>
                <div data-testid="composer-box" className="h-24 w-full" />
              </ComposerSurface.Main>
            </ComposerSurface.Host>
          </ComposerSurface.Shell>
        </div>
      </div>,
    );

    const pillFrame = screen.container.querySelector<HTMLElement>('[data-activity="frame"]');
    const composerHost = screen.container.querySelector<HTMLElement>('[data-slot="composer-host"]');
    expect(pillFrame).not.toBeNull();
    expect(composerHost).not.toBeNull();

    const pillRect = pillFrame!.getBoundingClientRect();
    const hostRect = composerHost!.getBoundingClientRect();
    expect(pillRect.bottom).toBeLessThanOrEqual(hostRect.top - 4);
    expect(pillFrame!.textContent).toContain("Command approval");
    expect(pillFrame!.textContent).toContain("npm run db:reset -- --env test");
    await screen.getByRole("button", { name: "Approve" }).click();
    expect(onRespond).toHaveBeenCalledWith(RuntimeRequestId.make("req-1"), "accept");
  });

  it("floats active voice recording cleanly above the composer surface", async () => {
    const onStop = vi.fn();
    const onCancel = vi.fn();
    await using screen = await render(
      <div className="p-24">
        <div data-chat-composer-stack="true" className="relative mx-auto w-[640px]">
          <ComposerActivityPill
            environmentId={ENV_ID}
            working={false}
            startedAt={null}
            question={null}
            approval={null}
            secret={null}
            voice={{
              state: { phase: "recording", error: null, errorAction: null },
              level: 0.4,
              recordingStartedAt: Date.parse(FIXED_TIMESTAMP),
              disabled: false,
              onStart: vi.fn(),
              onStop,
              onCancel,
              onSkipPostProcessing: vi.fn(),
            }}
          />
          <ComposerSurface.Shell>
            <ComposerSurface.Host>
              <ComposerSurface.Main>
                <div data-testid="composer-box" className="h-24 w-full" />
              </ComposerSurface.Main>
            </ComposerSurface.Host>
          </ComposerSurface.Shell>
        </div>
      </div>,
    );

    const pillFrame = screen.container.querySelector<HTMLElement>('[data-activity="frame"]');
    const composerHost = screen.container.querySelector<HTMLElement>('[data-slot="composer-host"]');
    expect(pillFrame).not.toBeNull();
    expect(composerHost).not.toBeNull();
    expect(pillFrame!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      composerHost!.getBoundingClientRect().top - 4,
    );
    await screen.getByRole("button", { name: "Finish voice input" }).click();
    expect(onStop).toHaveBeenCalledTimes(1);
    await screen.getByRole("button", { name: "Cancel voice input" }).click();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
