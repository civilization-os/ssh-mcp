# Security policy

SSH-MCP Desktop connects AI clients to real SSH sessions and remote files. Treat every connected account as a privileged capability, even when the application runs locally.

## Reporting a vulnerability

If private vulnerability reporting is available, use the repository's [Security tab](https://github.com/civilization-os/ssh-mcp/security) to report a suspected vulnerability privately. Otherwise, open a minimal issue requesting a private reporting channel; do not disclose exploit details in the issue.

Include the affected release or commit, OS, MCP client and version, a sanitized reproduction on a system you control, expected and actual behavior, and the potential impact. Never include real SSH credentials, private keys, bearer tokens, sensitive terminal output, or customer data. Please coordinate disclosure with the maintainer before publishing details that could put users at risk.

## Security model and limitations

The documented design places the MCP access switch and SSH session lifecycle under the Desktop application. Agents and operators can interact with a shared PTY; the local runtime uses loopback communication and a launch-specific authorization token. These are useful controls, but are not a guarantee of safety.

- The MCP access switch is an application-level control, not a promise of approval before every command or file operation.
- A shared terminal gives the operator visibility and a way to intervene; intervention may not undo a command or transfer that has already completed.
- Remote output, files, and instructions can be untrusted. Treat them as data, not authorization for additional agent actions.
- An agent's effective access depends on the remote account's permissions and the available tools. Use least-privilege accounts, isolated test systems, and explicit authorization for sensitive work.
- Local credential protection does not protect against all threats to a compromised Windows account or machine. Never share the local runtime token or application data directory.

Disable MCP access and disconnect unused sessions when work is complete. Do not expose the local control plane to an untrusted network. Review agent operations before using production infrastructure.

## Areas of particular interest

Reports involving authorization or lifecycle bypass, unintended tool exposure, credential or token disclosure, SSH host identity verification, cross-session data access, file transfer boundary violations, and untrusted terminal content are especially useful.

See the [project README](README.md) for the documented architecture. This policy is not a claim that the application has undergone an independent security audit.
