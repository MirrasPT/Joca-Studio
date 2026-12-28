# Permission modes

Permission modes control when an agent must ask for your approval before running commands or editing files. Set the mode per thread from the composer (`mod+shift+a` or the model picker's **Permissions** menu).

Configure the default for new threads in **Settings → Threads → New threads → Permissions** (default: **Full access**; projects can override). Administrators can cap available modes with a [managed policy](./managed-policy.md#permission-modes).

| Mode                  | Behavior                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------- |
| **Supervised**        | Requests approval for commands and file changes.                                          |
| **Auto-accept edits** | Approves file edits automatically; commands and other actions may still ask.              |
| **Auto**              | Uses the provider's automatic review to approve routine actions and ask about risky ones. |
| **Full access**       | Runs commands and edits without approval prompts.                                         |

Permission modes never stop an agent from asking clarifying questions. Subagent approval requests appear in the parent conversation with the subagent's name so you can approve without switching threads.

## YOLO mode

**YOLO** sits beside the other modes in the picker of a chat that already exists. While it is on, that chat only asks you about payments and purchases. Publishing, sending to a main branch and deleting go ahead without asking, so turn it on where you would say yes anyway.

- Turn it on or off at any time, also while the agent works. Turning it on approves what the chat is already waiting for, except payments. Picking any other mode turns it off.
- It covers the bots and subagents that chat starts, for as long as it is on there. New chats and routines never start in it.
- When another chat, a routine or another machine writes to it, a card asks you once whether you confirm that order, before the first action that would need approval. **Confirm this order** counts for that message only; **No** refuses those actions, and the agent can still read.
- What is refused in the other modes stays refused, such as reading password files or changing the agent's own permissions.
- Only you can turn it on. Agents and linked machines cannot.
- **Settings → Rules** (on mobile, the GitHub settings) lists the chats in YOLO mode, and what ran because of it is in the record of what was done.

## Always allowing one kind of action in a chat

When a card asks for approval, **Always allow in this chat** lets the same kind of action go ahead from then on, in that chat and that project folder. The card says what it covers. Publishing, deleting without a copy, paying, secrets and permissions are asked every time, and their cards only offer a single yes.

Take an approval back in **Settings → Rules → Always allowed in a chat** (on mobile, in the GitHub settings).

## Remembering Joca Studio tool approvals

When Codex asks to run a built-in Joca Studio tool, such as starting a delegate, choose **Always allow in this project** to remember your approval for that tool and Codex instance. New threads in the same project use the saved approval.

Open **Settings → Tools → Joca Studio tools** to revoke an approval. On mobile, open **Settings → Threads → Joca Studio tools**. **Reset all** clears the approvals shown by your current filters.

## Git push hooks below Full access

When an agent below **Full access** opens a PR using Joca Studio's built-in pull request tool and the push would execute local Git hooks (`pre-push`, `reference-transaction`, or `hook.<name>.command`), Joca Studio prompts you every time—naming the branch and hook files/commands—before pushing.

- Declining cancels the push. There is no "always allow" option, and Plan mode prompts too.
- Providers that can't show this prompt push without running hooks and inform the agent.
- Direct shell commands (`git push`, `gh pr create`) follow the provider's normal command approval rules instead.

## Private places agents send to without asking

Agents ask before they send to a main branch. For a private repository of your own, such as a copy of your notes on another machine, add its exact address and branch in **Settings → Rules → Where agents send without asking** (on mobile, in the GitHub settings).

- Only new work on that branch goes through. Deleting it, replacing its history, tags and other branches still ask.
- The address has to be the one the project itself uses. If the project's Git settings rewrite it, you are asked.
- Public repositories cannot be added, and agents cannot change the list.

## Provider differences

Providers enforce permissions differently, and some read-only actions proceed even in **Supervised**:

- **Auto mode**: Supported by Codex, Claude, Grok Build, Antigravity (account-dependent; falls back to Supervised if unavailable), Muse Code, and fx. Providers without an equivalent (including OpenCode) fall back to asking.
- **Claude**: In **Auto**, asks about actions its review leaves open (unavailable if disabled in Claude settings or by the model). In **Full access**, Claude's own settings can still require approval or block dangerous removals. While an approval is pending, typing a reply declines it with feedback directly to that agent or subagent.
- **Codex**: In **Full access**, skips dangerous-command prompts, though managed network restrictions can still prompt unless commands were allowed for the session.
  Codex offers only the modes your organization's `requirements.toml` or device management allows. If it rules out `danger-full-access`, **Full access** is unavailable and a thread already set to it runs in **Supervised**; if it also rules out `read-only`, pick a mode Codex offers. This covers sandbox requirements only, not approval-policy requirements, and when Codex can't report its requirements every mode stays offered.
- **Grok Build**: Restricted modes enable the SDK sandbox where supported. See the [Windows permission limits](./providers-grok.md#capabilities-and-limits).
- **fx**: No **Auto-accept edits**; **Full access** requires fx 0.0.14+ (otherwise falls back to Supervised).
- **Muse Code**: No **Auto-accept edits** (falls back to Supervised).
- **Kiro**: Only **Supervised** and **Full access** (other modes fall back to Supervised). In Supervised, Kiro also asks you to review turn file changes; see [Kiro](./providers-kiro.md#permission-modes).
- **Antigravity**: May still send native approval prompts in **Full access**.
- **ACP Registry agents**: Joca Studio answers their approval requests according to the selected mode; see [ACP Registry permissions](./providers-acp.md#permissions-and-terminals).

See the [provider guides](./install.md#providers) for provider-specific setup and limits.
