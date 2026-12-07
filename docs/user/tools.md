# MCP servers and skills

Open **Settings → MCP Servers** to add a local command or remote URL. Use a display name
such as “Jamil Productions” and a server ID such as `jamil_productions`. The display name appears
in Settings, and agents use the server ID as a tool prefix. Mark an environment variable or HTTP
header as **Secret** to save it in the environment's secret store.

Use **Test connection** to check the saved configuration and open the tool count to search the
tools the server advertises. If the test reports a missing variable or required authentication,
edit the configuration and test again. You can also use **Save & test** while editing.
Changes apply on the next turn in existing sessions as well as new sessions.

On desktop and web, **Import JSON** previews server names and secret fields before adding new
servers. Existing server IDs are skipped. **Copy JSON** exports configuration with environment
variable placeholders for saved secrets.

Choose a project in Settings to add a server for that project or switch an inherited server on or
off. Choose the environment to manage the servers inherited by every project.

## Configuration file

You can also edit the environment's `<t3-home>/userdata/settings.json` (`~/.t3/userdata/settings.json`
by default). T3 Code reloads it when saved. The server log reports invalid configuration.

Servers go under `mcpServers`, keyed by name. A server can also have an optional `label`. A name starts with a lowercase letter and uses only
lowercase letters, digits, `-` and `_`, up to 48 characters. Otherwise the JSON from a server's docs
works as written. Never put a key or token in this file. Name an environment variable instead, as
`${NAME}`, `${NAME:-default}` or `${env:NAME}`:

```json
{
  "mcpServers": {
    "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] },
    "github": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" }
    }
  }
}
```

T3 Code fills in variables when an agent session starts, from the environment T3 Code runs in. On
macOS and Linux it also reads them from your login shell, so an `export` in your shell profile works
for the desktop app too. A server that names a variable that isn't set is left out of the session,
and the server log says which variable.

A key an agent saved shows in the file as an empty value with `"valueRedacted": true`. Leave that
line as it is to keep the key. Rename servers from Settings to carry their saved credentials with
them. Keys typed directly into the file stay in plain text.

Set `"enabled": false` on a server to switch it off without removing it. The names `t3-code` and
`t3-code-direct` are taken by T3 Code's own servers.

These servers come on top of the ones each agent loads from its own config, which T3 Code never
edits. Claude, Codex, Cursor, OpenCode and the ACP agents (such as Grok, Kiro and Antigravity) get
them; an ACP agent that doesn't support URL servers gets only the command ones. OpenCode 1.x gets
them only when T3 Code starts the OpenCode server, not on one set by URL. Muse Code and Pi aren't
supported yet.

## Skills

`"disabledSkills": ["grill-me"]` hides those skills from agents on the environment. Use each skill's
exact name. Only Claude, Codex and OpenCode apply it; other agents have no way to hide one skill, so they
can still use it.

## Per project

Ask an agent to add a server for one project only, or to switch one off there. In the file,
`projectSettingsOverrides`, keyed by project id, changes these for one project:

```json
{
  "projectSettingsOverrides": {
    "<project id>": {
      "mcpServers": {
        "linear": { "enabled": false },
        "tracker": { "command": "tracker-mcp" }
      },
      "disabledSkills": { "grill-me": false, "prepare-pr": true }
    }
  }
}
```

A server with a command or URL is added to the project, replacing an environment server of the same
name. One with only `"enabled"` switches an environment server off or on for the project. Under
`disabledSkills`, `true` hides a skill in the project and `false` brings back one the environment
hides.
