export type Site = "abdo_mohamed" | "dev_abdom_me";

export function siteOverrides(site: Site) {
  return {
    mcpServers: { abdo_mohamed: site === "abdo_mohamed", dev_abdom_me: site === "dev_abdom_me" },
  };
}
