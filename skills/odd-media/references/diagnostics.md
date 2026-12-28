# Read-only integration diagnostics

Use a configured Odd MCP server when available. With no server, continue directly with the SDK examples. Ask the operator for the deployed HTTPS endpoint, never for website cookies. Access to the public documentation endpoint does not imply access to a customer account.

The public tool set targets the [MCP 2025-11-25 HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) with JSON responses. Configure a client for Streamable HTTP using the platform API base followed by `/mcp`. Public access is optional and disabled by default. Send no credentials to this endpoint. No session identifier or event stream is required. Allow the MCP client to initialize and negotiate the protocol first. For subsequent POST requests send the negotiated protocol version and accept both JSON and event streams.

## Look up an integration

Invoke `get_integration_guide` with the installed SDK version and one product from `rtc`, `live`, `im` and `vod`. For example, the following is a tool call after initialization.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_integration_guide","arguments":{"product":"rtc","version":"2.5.25"}}}
```

`source_example` identifies a matching source example relative to the SDK checkout. For `no_matching_guide`, inspect the actual package or deployment documentation before recommending configuration changes. If a project combines live video and chat, check both products and their separate permissions.

## Optional private diagnostics

Only use an organization's approved client. On an enabled deployment, an administrator opens the application's resource pack page and selects the diagnostic region. They may authorize publication counts for RTC or live, a specific UTC month of usage, or both. Store the one-time credential in the trusted client's secret store. The separate endpoint at the platform prefix plus `/mcp/private` uses a Bearer header over HTTPS. Never send a website session, place the credential in a URL or paste it in chat.

Call `tools/list` to discover the permitted tools. Each accepts an empty argument object. `list_authorized_apps` returns the single selected application. `get_stream_status` counts at most 100 visible records. A partial observation does not establish the total number of active streams. `get_usage_summary` distinguishes reports, incomplete quantities and no records. It exposes neither prices nor other applications. Do not treat an unavailable tool or an empty month as a zero bill.

Grants last at most ten minutes. Revoke them from the same application before switching scope. A rejected credential requires fresh authorization by the operator. This private integration does not implement directory OAuth.

## Check a performance claim

Use `find_benchmark` only when the server version, published scenario ID (B1 through B6) and lowercase SHA-256 of the matching configuration are known. Pass these as `version`, `scenario` and `config` respectively. A server version differs from the browser SDK version. A changed codec, bitrate, topology or hardware invalidates a direct comparison. Never infer capacity from a missing or withdrawn report.

`no_reviewed_evidence` means this catalog has no approved public result for that combination. Do not retry by silently substituting another product or configuration. These tools cannot run load tests, inspect media or change a deployment.
