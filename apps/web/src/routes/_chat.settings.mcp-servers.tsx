import { createFileRoute } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { McpServersSettings } from "../components/settings/McpServersSettings";
import { SettingsPageContainer } from "../components/settings/settingsLayout";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";

function SettingsMcpServersRoute() {
  const gt = useGT();
  const { targets } = useSettingsScope();
  return (
    <SettingsPageContainer>
      {targets.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {gt("Connect an environment to manage MCP servers.")}
        </p>
      ) : (
        targets.map(({ environmentId, projectId, label }) => (
          <McpServersSettings
            key={JSON.stringify([environmentId, projectId])}
            environmentId={environmentId}
            projectId={projectId ?? undefined}
            label={targets.length > 1 ? label : undefined}
          />
        ))
      )}
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/_chat/settings/mcp-servers")({
  component: SettingsMcpServersRoute,
});
