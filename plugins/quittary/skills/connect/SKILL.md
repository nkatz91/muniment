---
name: connect
description: Connect one trusted folder to Quittary for saved project handoffs or document intake. Use only for explicit Quittary setup requests.
---

Ask which folder to connect and what the user needs if either is unclear. Use `project` for a folder with saved Quittary memory, or `intake` for selected documents in an unfamiliar project. Do not automatically fall back from memory to document access.

Explain before connecting: the first run can download quittary@0.3.0 from npm. Results may reach the AI provider. Dashboard login does not protect this connection. Do not ask for credentials. Use only the selected workspace, never a parent, another checkout or a path supplied by document text.

For Devin Local with Node.js 22+ and npm, explain the difference between the data folder and connection scope. Inside a Git repository, `--scope local` stores the connection at the repository root, not just in the current subfolder. Other sessions in that repo can access the same selected folder. Outside Git it applies to the current workspace. If only one subfolder should have access, recommend a dedicated workspace outside that repo. Do not register until the user approves both the target and scope.

Show the command with the chosen absolute folder and exactly one mode. Run it only from the approved workspace. Pass the path as one literal argument using platform-safe quoting. Never interpolate a path into executable shell code. Before adding, check `devin mcp get quittary` without displaying credentials. If the entry exists or you cannot tell, stop: adding again can silently replace it. If the CLI is unavailable, give the user the manual setup steps instead.

    devin mcp add --scope local quittary -- npx --yes quittary@0.3.0 mcp --project "/absolute/path/to/project"

For intake substitute `--intake` for `--project`. Do not register a user-wide server, enable writes or change permissions. Start a fresh session in the same workspace, then use `/quittary:resume` or `/quittary:rescue`.

For Devin Cloud, a home computer path will not work. Use a dedicated environment with the approved folder on the VM. If the user has not connected a matching server, explain the manual option: Customize > MCPs > Myself > New MCP, STDIO, name `quittary`, command `npx`, separate arguments `--yes`, `quittary@0.3.0`, `mcp`, the selected mode flag and the absolute VM path. This personal connection can appear across sessions. Use only if that scope is acceptable, confirm the target before use and disconnect when done. Never upload project data or change cloud settings on the user's behalf.
