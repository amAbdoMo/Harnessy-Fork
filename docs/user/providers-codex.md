# Codex

Use your ChatGPT plan or an existing Codex CLI login to run Codex in T3 Code.

## Connect with ChatGPT

Connect during onboarding or in **Settings → Providers** (select your target environment first for remote machines). T3 Code manages the Codex runtime and signs you in via OpenAI.

- Manage shared usage and credits through **Manage usage** in T3 Code.
- **Remote sign-in**: If sign-in doesn't return automatically, paste the full `localhost` redirect URL into the sign-in panel.
- **Speed options**: Fast and Ultrafast speeds are not available through ChatGPT sharing—[use an existing Codex login](#use-an-existing-codex-login) instead.
- Disconnecting stops running threads while preserving history.

## Use an existing Codex login

Run `codex login` on the environment's machine, then add a Codex instance in **Settings → Providers** via **Configure manually**. See [provider setup](./install.md#providers) for installation details.

If provider status checks time out on a slower machine, set `T3CODE_CODEX_PROBE_TIMEOUT_MS=60000` in the server environment and restart. See [Provider check timeouts](./install.md#provider-check-timeouts).

## Use multiple accounts

Open **Provider usage** → **Add account** (or **Settings → Providers**) and choose **Add Codex CLI account**. Enter a name and sign in with your browser or a one-time device code—Harnessy automatically creates an isolated shadow folder for that account's `auth.json` while sharing `~/.codex` sessions, skills, and config so your CLI accounts can continue the same threads and auto-switch cleanly.

You can also configure a custom **CODEX_HOME path** or **Shadow home path** manually:

```bash
mkdir -p ~/.codex_personal
CODEX_HOME=~/.codex_personal codex login
```

| Instance       | CODEX_HOME path | Shadow home path    |
| -------------- | --------------- | ------------------- |
| Codex Work     | `~/.codex`      | _(leave empty)_     |
| Codex Personal | `~/.codex`      | `~/.codex_personal` |

- Both instances must share the same **CODEX_HOME path** to continue the same threads. Shadow homes force file-based credential storage (`auth.json`) so logins stay isolated per account.
- Use a separate **CODEX_HOME path** (no shadow home) if you want completely isolated sessions.
- Managed ChatGPT accounts (`Continue with ChatGPT`) and Codex CLI accounts use different rollout providers, so switching between a managed account and a CLI account uses a context handoff rather than resuming the same native rollout.

To switch accounts mid-thread, pick another compatible Codex instance sharing the same **CODEX_HOME path** from the model picker.

## Account overview in Harnessy

Open **Provider usage** above the sidebar footer to compare usage by account. Use **Add account** for another sign-in and **Manage** to edit or disconnect an existing instance. Select the account for a chat from its model picker. On Windows, for a CLI sign-in with fully separate sessions, set a fresh `CODEX_HOME` in PowerShell with `$env:CODEX_HOME = "$env:USERPROFILE/.codex-work"`, run `codex login`, and enter that directory as the **CODEX_HOME path** when you configure the instance manually. Leave **Shadow home path** empty for separate sessions.

The account cards show the usage windows, reset times, and any banked reset count returned by Codex CLI. Harnessy cannot show 5-hour or weekly limits for a managed ChatGPT connection. Choose **Manage usage** to open usage and credits in ChatGPT, or use a Codex CLI subscription sign-in to see limits in Harnessy.

Enable **Warn near limit** to mark accounts at 95% usage in the sidebar or account popup. Under **Banked resets**, credits appear in expiry order with their date and time. Choose **Use** on the credit you want and confirm its expiry before redeeming it.

Enable **Auto-switch Codex at 95%** in the same popup to consider a different account when you send your next message in an idle chat. Harnessy uses recent quota readings to pick an account below 95% with the most headroom that shares the chat’s Codex home and supports the selected model and options. Running and queued turns keep their original account. Accounts with isolated Codex homes keep their separate chats.

If a turn hits a usage limit, auto-switch can continue it on an eligible account. You can also pick a compatible account and press **Resume**. If the original account still has commands or agents running, Harnessy leaves them running there and passes the conversation history to a separate Codex session in the same chat. Check the existing work before starting a command again.

## Features and options

- **Image generation**: Supported when your Codex version, model, and account allow it. If disabled in Codex config, add `-c features.image_generation=true` to the instance's **Launch arguments** (applies to new sessions).
- **Async questions**: Codex can ask a question while continuing to work; answer in the question panel (steers the active turn or starts a new one) or dismiss it without sending.
- **App access approvals**: Respond to external app access requests directly in chat (one-time, session, or permanent depending on the tool).
- **MCP OAuth sign-in**: Click **Sign in** on the thread notice, approve in your browser, and paste the final redirect URL into **Finish sign-in** (requires provider management permission).
- **Daybreak**: Models with cyber access programs show a **Cyber Access** option (`Standard` or `Daybreak`, initialized from `daybreak = true` in `config.toml`).
- **Usage limits**: Limit stops display the exhausted window, reset time, and (on workspace plans) whether credits or spend limits need adjustment.
- **Feedback to OpenAI**: Send `/feedback <description>` in an existing Codex thread to upload conversation and Codex logs to OpenAI.

## OpenAI Chrome extension

Using your signed-in Chrome profile via [OpenAI's Chrome extension](https://learn.chatgpt.com/docs/chrome-extension) requires a browser connection for the Codex thread. For remote environments, forward the remote page's port or use a reachable URL—T3 Code's built-in preview browser uses its own separate session.
