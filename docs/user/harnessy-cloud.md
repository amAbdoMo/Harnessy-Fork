# Harnessy Cloud on Desktop

In a regular Windows chat, open **Local** above the message box to choose an environment. Finish the current turn first. The original **File → Harnessy Cloud** window is also available for temporary gateway connections.

## Choose where to work

- **Local** uses the current project and provider. Choosing it explicitly switches off both WordPress connections for this chat. **Restore project tools** returns to your project's settings.
- **WordPress · Dev** and **WordPress · Live** select the enabled MCP connection for dev.abdom.me or abdom.me and disable the other one for this chat. These use your local host and a provider that supports MCP. Live tools can change the production site. Test in Dev first. The selector does not provide a read-only sandbox.
- **Codex Cloud** uses the Windows npm installation of Codex and its normal sign-in. Use **Add Codex environment** to save a name and environment ID. Start a new task or select a previous task to continue it. Keep the desktop running while it collects the reply.
- **Connect VPS project** accepts a device invitation or token for harnessy.abdom.me. The worker can finish a queued task with the PC off. Reopen the project and choose **Refresh** to see the result. Select **New task** to start another.

**Copy local draft text** copies just the text into the Cloud message box for review. Files, local MCP connections and previous local messages stay on the PC. **Continue in local draft** appends the displayed result to the existing chat draft for you to review and send. For an approved VPS patch, **Apply locally** checks the selected repository, origin, exact base commit and clean Git status before confirmation. It leaves the changes uncommitted.

Saved connections and the last 20 Codex conversations per environment are encrypted on this PC. **Forget** removes a saved profile and its local history. Revoke the device separately on the gateway. The default Codex profile remains available.

## Temporary Cloud window

Choose **File → Harnessy Cloud** or press **Ctrl+Alt+Shift+C** on Windows.

### Connect a device

Enter your gateway HTTPS address without a path and a device token or single-use invitation. A gateway administrator can issue a review-only invitation on the worker, from the active release directory. Replace the device name, project and example address with your own.

```sh
env/bin/python3 gateway.py invite desktop pilot https://cloud.example.org
```

Paste the invitation into Cloud within five minutes. Keep it private. Closing Cloud, choosing **Local** or disconnecting clears the sign-in on this computer. It does not cancel remote work or revoke the grant on the gateway. To remove that grant, run `env/bin/python3 gateway.py revoke desktop` on the worker. Use a fresh invitation to reconnect.

## Review a change

1. Confirm the repository and select the files. If the project has multiple accounts, leave selection automatic or choose one.
2. Click **Get latest commit**, describe the change, then click **Run in Codex Cloud**. Only select files you want to send.
3. Open **View patch** to check the result. If delivery is unclear, refresh and check task history before submitting anything again.
4. Approve the exact patch to save a diff, or reject it. Approval does not change the repository. Creating a draft pull request requires a separate publisher grant and confirmation.

The temporary window displays English or Simplified Chinese. Other desktop languages use English in that window.
