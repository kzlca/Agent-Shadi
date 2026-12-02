# Security Policy

## Supported version

Security fixes are developed against the latest published release. Please update to the latest version before reporting an issue where possible.

## Reporting a vulnerability

Please do not publish credentials, browser-session files, private source content, or an exploitable vulnerability in a public issue. Use GitHub's **Report a vulnerability** feature on the repository's Security tab when it is enabled. Include a concise impact description, affected version, reproduction steps, and a safe proof of concept.

## Data and credential handling

- Application databases and browser profiles are stored locally. Browser profiles may contain authenticated session material.
- The current application does not encrypt model credentials at rest inside its local SQLite database. Use operating-system account protections and full-disk encryption; do not share database files or backups casually.
- Do not attach `data/`, `config.json`, browser profiles, exported records, or unredacted diagnostic bundles to public issues.
- When a remote model endpoint is configured, selected source content may be sent to that endpoint for extraction or connector assistance.
- The supplied launch scripts bind the local service to `127.0.0.1`. Do not expose the development server to an untrusted network.

## Responsible use

Only use Agent Shadi to access and process sources you are authorized to use. Respect privacy obligations, service terms, access controls, and rate limits.


## Private Workspace / Remote Compute (beta)

- The host's public tunnel points to a separate extraction-only worker bound to loopback; it does not expose the main application API, database, browser profiles, filesystem, or terminal.
- The host password must be at least 16 characters and is stored as a salted PBKDF2-HMAC-SHA256 digest. The host config also contains a signing secret and, when ngrok is used, the ngrok authtoken. The client config contains a signed bearer token. On POSIX, the application requests owner-only file and directory modes; on Windows, access follows inherited filesystem ACLs and must be restricted to the intended user. These files are not encrypted at rest by the application. Protect `data/` and backups.
- Bearer tokens expire after 365 days. Changing the host password rotates the signing secret and revokes all previously issued tokens. Client disconnect deletes that client's local token file but cannot revoke a copied token server-side.
- Job text, extraction configuration, progress events, and results are held in host process memory and expire after up to 30 minutes after completion; they are not written to the host's workflow database. The client stores its own extraction result locally.
- Tunnel providers relay the HTTPS connection and are part of the transport trust boundary. Do not assume provider-blind end-to-end encryption.
- The worker applies a shared login failure limit because requests arrive through a local tunnel agent; forwarding headers supplied by the caller are not trusted as client identity.
- Deleting a workflow removes its database-owned rows and saved connector configuration, but retains that workflow's local collector archive under `data/collectors/<workflow-id>/` and retains browser login profiles. Remove those separately when required.
- The feature has been tested with a same-computer public-tunnel client. Independent office-to-home acceptance remains the deployer's responsibility.
