import { describe, expect, it } from "vite-plus/test";
import { hasWordPressSites, resolveDestination, siteOverrides } from "./destinations";

describe("WordPress and local destination overrides", () => {
  const bothSites = { abdo_mohamed: { enabled: true }, dev_abdom_me: { enabled: true } };
  const devOnly = { dev_abdom_me: { enabled: true } };
  const disabledSites = { abdo_mohamed: { enabled: false }, dev_abdom_me: { enabled: false } };

  it("explicitly disables both WordPress servers for Local when WordPress is configured", () => {
    expect(hasWordPressSites(bothSites)).toBe(true);
    expect(hasWordPressSites(devOnly)).toBe(true);
    expect(hasWordPressSites(disabledSites)).toBe(false);
    expect(hasWordPressSites({})).toBe(false);

    expect(siteOverrides(null, bothSites)).toEqual({
      mcpServers: { abdo_mohamed: false, dev_abdom_me: false },
    });
    expect(siteOverrides(null, devOnly)).toEqual({
      mcpServers: { abdo_mohamed: false, dev_abdom_me: false },
    });
    expect(siteOverrides(null, disabledSites)).toBeUndefined();
    expect(siteOverrides(null, {})).toBeUndefined();
  });

  it("enables only the selected WordPress server and disables the other", () => {
    expect(siteOverrides("abdo_mohamed", bothSites)).toEqual({
      mcpServers: { abdo_mohamed: true, dev_abdom_me: false },
    });
    expect(siteOverrides("dev_abdom_me", bothSites)).toEqual({
      mcpServers: { abdo_mohamed: false, dev_abdom_me: true },
    });
    expect(siteOverrides("dev_abdom_me")).toEqual({
      mcpServers: { abdo_mohamed: false, dev_abdom_me: true },
    });
  });

  it("resets a stale WordPress site when project, environment, draft, or server availability changes", () => {
    const selected = {
      key: "draft-1",
      projectKey: "env-a:proj-1",
      value: "dev_abdom_me" as const,
    };
    expect(resolveDestination(selected, "draft-1", "env-a:proj-1", bothSites)).toBe("dev_abdom_me");
    // Same draft retargeted to a different project or environment resets stale WP site to Local.
    expect(resolveDestination(selected, "draft-1", "env-a:proj-2", bothSites)).toBe("local");
    expect(resolveDestination(selected, "draft-1", "env-b:proj-1", bothSites)).toBe("local");
    // Selected WP site disabled in server config resets to Local so send is not silently disabled.
    expect(resolveDestination(selected, "draft-1", "env-a:proj-1", disabledSites)).toBe("local");
    expect(resolveDestination(selected, "draft-1", "env-a:proj-1", {})).toBe("local");
    // Different draft resets to Local.
    expect(resolveDestination(selected, "draft-2", "env-a:proj-1", bothSites)).toBe("local");
    // Cloud selection survives across same draft even with no WP servers.
    expect(
      resolveDestination(
        { key: "draft-1", projectKey: "env-a:proj-1", value: "cloud" },
        "draft-1",
        "env-a:proj-1",
        {},
      ),
    ).toBe("cloud");
  });
});
