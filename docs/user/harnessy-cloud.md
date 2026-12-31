# Harnessy Cloud on Desktop

Use **File → Harnessy Cloud** or press **Ctrl+Alt+Shift+C** on Windows. The Cloud window runs separately from your local chats. You can keep using the main window while a task runs.

## Connect a device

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

The desktop client displays English or Simplified Chinese. Other desktop languages use English in Cloud.
