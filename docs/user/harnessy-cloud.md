# Harnessy Cloud

## Work from Android with your PC off

Start a **New thread**. Choose **Codex Cloud** in the project picker, or tap **Local** above the message box and choose **Codex Cloud · VPS project**. Check the project name, type your request and send. Your phone uses its saved project connection even when the PC is off. Local drafts and attachments stay separate.

Tap **+** to choose files or an available account. For projects with one or two allowed files, both are included by default if they fit the project limit. For larger projects, choose files before sending. The worker uses the latest commit. Only files in the connected VPS project are available here.

Each message starts a separate change request. Find it by title alongside your other **Chats** to check progress. If delivery is uncertain, check the history before sending again. For WordPress, choose **Local** and select the enabled Dev or Live site on the paired computer. That computer must be online to run the task.

Tap **View patch** to review a result. Approval records your decision and leaves the repository unchanged. On Windows, connect to the same project with a separate invitation and open the approved patch to **Continue on this PC**.

### Connect a phone once

Open **New thread → Codex Cloud → Scan QR code** and scan the worker invitation inside Harnessy. The phone exchanges it automatically and saves its own project key in secure storage. If camera access is unavailable, paste the code starting with **hi\_** into **Project invitation** and tap **Connect project**. Invitations expire after five minutes and work once. Keep them private.

On the worker, from the active release directory, run the following for the pilot project. Use a new device name for each invitation.

```sh
env/bin/python3 gateway.py invite phone-01 pilot https://harnessy.abdom.me
```

**Disconnect project** removes the key from the phone. To revoke it on the worker, run **env/bin/python3 gateway.py revoke phone-01** with the device name you used. Your desktop pairing is independent. Local chats, files and PC-hosted MCP tools still need a reachable desktop.

## Work on Windows

In a regular Windows chat, open **Local** in the footer beside the branch selector to choose an environment. Finish the current turn first. The original **File → Harnessy Cloud** window is also available for temporary gateway connections.

## Choose where to work

- **Local** uses the current project and provider. Choosing it explicitly switches off both WordPress connections for this chat. **Restore project tools** returns to your project's settings.
- **WordPress · Dev** and **WordPress · Live** select the enabled MCP connection for dev.abdom.me or abdom.me and disable the other one for this chat. These use your local host and a provider that supports MCP. Live tools can change the production site. Test in Dev first. The selector does not provide a read-only sandbox.
- **Codex Cloud** uses the Windows npm installation of Codex and its normal sign-in. Use **Add Codex environment** to save a name and environment ID. Start a new task or select a previous task to continue it. Keep the desktop running while it collects the reply.
- **Connect VPS project** accepts a device invitation or token for harnessy.abdom.me. The worker can finish a queued task with the PC off. Reopen the project and choose **Refresh** to see the result. Select **New task** to start another.

**Copy local draft text** copies just the text into the Cloud message box for review. Files, local MCP connections and previous local messages stay on the PC. **Continue in local draft** appends the displayed result to the existing chat draft for you to review and send.

Saved connections and the last 20 Codex conversations per environment are encrypted on this PC. **Forget** removes a saved profile and its local history. Revoke the device separately on the gateway. The default Codex profile remains available.

## Use Codex Cloud in a thread

Select **Codex Cloud** in a Windows thread and write a message. Press Enter to send or Shift+Enter for a new line. The first successful send from a draft opens a new sidebar thread and keeps any unsent local draft separate. In an existing thread, Cloud exchanges appear alongside the other messages. Use **Return to chat** for local work and **Resume Cloud** for the last linked Cloud conversation. **New task** starts a separate Cloud conversation.

Only the text in the Cloud box goes to Codex. It can use its own previous Cloud turns. Local chat history, attachments and project files stay out of the request. The local provider does not automatically receive the Cloud exchange. Use **Continue in local draft** to share it. Thread titles, including a short excerpt of the first prompt, are regular Harnessy metadata.

### Read Cloud replies on another device

New completed Codex Cloud prompts and replies are saved in the regular thread. Anyone who can read that thread can see them. Open the same thread from a paired client connected to the same Harnessy host. The host must be reachable. The Windows sign-in, environment settings and Cloud task controls stay on the original PC.

For older Windows history or a failed sync, open the thread on the original PC and choose **Sync to this thread**. This adds all remaining local exchanges linked to that thread in saved order, without running Codex again. Windows retains up to 30 exchanges per saved conversation. **Forget** removes the local copy only. Synced messages follow the thread’s normal visibility and retention. Unlinked tasks and VPS project jobs stay in their own task pickers.

### Check usage

Harnessy checks the Windows Codex CLI sign-in when you open Cloud, refresh, and send. That account can differ from the local provider in the sidebar. Reset times use this PC’s clock. An unavailable check or exhausted account blocks submission and keeps your prompt. **Refresh** checks usage and reloads saved tasks on this PC. It cannot retrieve a missing response from Codex.

If delivery is uncertain, check your Codex Cloud history before sending again. Harnessy does not retry automatically or spend a banked reset. A window reset does not guarantee that depleted workspace credits have been replenished. VPS tasks use the worker’s account availability and file selection instead.

## Continue on this PC

Open a completed Codex Cloud task, or open an approved VPS patch. Select **Continue on this PC** to preview the changes. Harnessy checks the active checkout and projects on this PC for a unique GitHub origin and base commit match. If prompted, choose the root of your local checkout. **Choose another folder** lets you change the destination.

Review the folder, base commit and diff. Select **Apply locally** and confirm in the Windows dialog. Harnessy rechecks the patch and working tree before writing. Changes stay unstaged and uncommitted. **Back to Cloud** leaves the review screen without undoing applied changes.

For direct Codex Cloud, include a separate `Repository: owner/repository` line and the full 40-character base commit in the latest request or answer. Ask for one unified Git diff with `diff --git` headers between separate `BEGIN_PATCH` and `END_PATCH` lines. A single fenced diff also works. If a reply has no usable patch, use **Continue in local draft** or request a new diff. Use a clean checkout at the exact commit. Harnessy will not switch branches or stash edits for you.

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
