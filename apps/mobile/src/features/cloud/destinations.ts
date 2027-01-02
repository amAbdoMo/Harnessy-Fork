export type Site = "abdo_mohamed" | "dev_abdom_me";
export type Destination = "local" | "cloud" | Site;
export type SiteServers = Readonly<Record<string, { readonly enabled: boolean }>>;

export function isSite(value: Destination): value is Site {
  return value === "abdo_mohamed" || value === "dev_abdom_me";
}

export function hasWordPressSites(servers: SiteServers): boolean {
  return Boolean(servers.abdo_mohamed?.enabled || servers.dev_abdom_me?.enabled);
}

export function resolveDestination(
  target:
    | {
        readonly key: string | null;
        readonly projectKey: string | null;
        readonly value: Destination;
      }
    | undefined,
  draftKey: string | null,
  projectKey: string | null,
  servers: SiteServers,
): Destination {
  if (!target || target.key !== draftKey) return "local";
  if (!isSite(target.value)) return target.value;
  if (target.projectKey !== projectKey) return "local";
  return servers[target.value]?.enabled ? target.value : "local";
}

export function siteOverrides(site: Site | null, servers?: SiteServers) {
  if (site === null) {
    if (!servers || !hasWordPressSites(servers)) return undefined;
    return { mcpServers: { abdo_mohamed: false, dev_abdom_me: false } };
  }
  return {
    mcpServers: { abdo_mohamed: site === "abdo_mohamed", dev_abdom_me: site === "dev_abdom_me" },
  };
}
