# Quittary for Devin

Take off where your last AI landed. Ask for a handoff, the reason behind a decision or a document-based assessment. No Quittary API key is needed.
**License:** [Quittary Business Source License 1.1](LICENSE). The license covers this plugin as well as the separately installed Quittary software. Check the additional use grant before using it in production, especially on shared or hosted systems. Installation does not grant a commercial license.

## Try it

1. In Devin, use **Customize > Plugins > Add plugin > Upload .zip** with the plugin contents at the ZIP root. For a local checkout run `devin plugins install --local ./plugins/quittary` from the repository root instead.
2. Start a new session in a trusted workspace. Run `/quittary:connect` and choose **one** mode and one absolute folder. Node.js 22+ and npm must be available where Devin runs. The first launch can download `quittary@0.3.0`.
3. Start a fresh session in that workspace. For a folder with Quittary memory, try `/quittary:resume` followed by "What should I avoid repeating?" For an unfamiliar project with a README or work order, try `/quittary:rescue`.

### Manual setup for Devin Local

**Check scope before connecting.** Inside Git, local settings apply to the whole repository, even when added from a subfolder. Outside Git, they apply to the current workspace. The server reads one selected folder, but other sessions in the same scope can ask it about that folder. For separate connections use separate repositories or standalone workspaces.

In the intended workspace, check `devin mcp get quittary` first. If an entry exists or you cannot tell, stop: a second add can silently replace it. Otherwise run **one** of these commands with your absolute path:

    devin mcp add --scope local quittary -- npx --yes quittary@0.3.0 mcp --project "/absolute/path/to/saved-project"

Or, for document intake:

    devin mcp add --scope local quittary -- npx --yes quittary@0.3.0 mcp --intake "/absolute/path/to/document-folder"

The skills are user-wide. Installing the plugin alone gives them no project connection. Keep `.devin/mcp_config.local.json` private. To switch modes or disconnect, remove only the entry you added with `devin mcp remove --scope local quittary`, then reconnect if needed and start a new session. Removing the plugin alone does not remove the connection.

In Cloud, use a folder available on the session VM, not a home computer path. See `/quittary:connect` for personal [custom MCP setup](https://docs.devin.ai/work-with-devin/mcp). A personal server can be available in other sessions. Disconnect it after use.

## What can I ask?

- `/quittary:resume` - Where did we leave off and what is next?
- `/quittary:decisions` - Why did we choose this approach?
- `/quittary:assess` - Is anything missing from our saved plan?
- `/quittary:course-check` - Does this specific action differ from the plan?
- `/quittary:rescue` - What do the documents say this project is for, and what is unfinished?

The first four use saved project mode. Rescue uses intake mode. These workflows do not enroll projects, capture chats, monitor work in the background or authorize actions. Course checks compare exact text and revisions. An assessment is not a code audit. Intake checks citations, not whether the documents are true.

**Privacy:** the server runs under your OS account, not dashboard permissions. Results can reach your AI provider. Screening is best effort. Only connect folders you are authorized to disclose. [Read the data boundaries and tool reference](https://github.com/quittary/quittary/blob/v0.3.0/docs/mcp.md).

## Data and support

This plugin supplies instructions, not a hosted backend. When you connect, npm may contact its registry. Saved project mode returns selected working memory such as goals, decisions and failures. Intake mode sends selected document excerpts to the assistant. Devin and its providers may process or retain those results under your service agreements. Do not connect folders containing secrets, protected health information, payment card data or sensitive personal information. Disconnecting does not erase previous conversations.

[Quittary privacy policy](https://quittary.com/privacy) | [Purchase terms](https://quittary.com/terms) | [Support](https://github.com/quittary/quittary/issues) | [Report a security issue privately](https://github.com/quittary/quittary/security/advisories/new)

Use a synthetic example when reporting a problem. Do not post private project records, tokens or unredacted session transcripts.
