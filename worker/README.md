# Potok Worker

The Worker runs background meetings with Cloudflare Workflows, stores attachments in R2 and gives board bots access to external tools including Pipedream.

## Run a background meeting locally

Start the emulators, mock model and Vite as described in the [local demo](../README.md#background-meetings). From the repository root, run `npm --prefix worker ci` and `npm --prefix worker run dev:emulator`. This starts Wrangler on port 8788 with the demo Firebase project, local Auth and Firestore endpoints and a development sealing secret. GET `http://127.0.0.1:8788/health` should report `serverTasks: true`. The separate `secretConfigured` field reports whether Pipedream credentials are present.

The browser submits an authenticated `POST /tasks/start`. The Workflow uses the initiator's model credentials and Firebase identity and records progress under `boards/{boardId}/tasks`. Reopening the board restores the subscription. `POST /tasks/cancel` requests a stop. For a deployed task endpoint, configure the Workflow binding, Firebase project ID and web API key, and a sealing secret (`TASK_SEALING_SECRET` or the Pipedream client secret). Set `VITE_TASKS_WORKER_URL` before building the frontend, or configure its fallback `VITE_PIPEDREAM_WORKER_URL`.

## Why a worker at all

Pipedream's MCP endpoint does allow browser origins — unlike Zapier and
Composio, CORS is not the obstacle here. The obstacle is the credential.

MCP calls authenticate with a token minted from the project's `client_secret`,
and that token is workspace-wide: it can act for **any** end user. If the
browser held it, any visitor could set `x-pd-external-user-id` to someone
else's id and read their connected accounts. So the token stays here, and the
user's identity comes from a verified Firebase ID token rather than from the
request body.

Users connect their own integration accounts through the app's tool catalog.
The catalog opens Pipedream's hosted connection page for the chosen app.

## Deploy the Pipedream integration

```bash
cd worker
npm ci
npx wrangler login
npx wrangler secret put PIPEDREAM_CLIENT_SECRET
npm run deploy
```

`PIPEDREAM_CLIENT_SECRET` authenticates the integration. The client id, project id and
workspace id in `wrangler.toml` are not sensitive.

The secret is shown once when the OAuth client is created, under
Settings → API → OAuth clients in Pipedream. If it is lost, rotate it there and
set the new value with the same command.

Then point the app at the deployed worker in `.env.local`:

```
VITE_PIPEDREAM_WORKER_URL=https://potok-pipedream.<your-subdomain>.workers.dev
```

Add the app's own origin to `ALLOWED_ORIGINS` in `wrangler.toml` and redeploy,
or the browser blocks the response on CORS.

## Endpoints

| Method | Path                 | Auth              | Purpose                                        |
| ------ | -------------------- | ----------------- | ---------------------------------------------- |
| GET    | `/health`            | none              | Reports project, environment, secret presence  |
| POST   | `/pd/connect-token`  | Firebase ID token | Short-lived token for the account-connect UI   |
| POST   | `/pd/mcp?app=<slug>` | Firebase ID token | MCP JSON-RPC, proxied with injected credentials |

`app` is a Pipedream app slug — `slack`, `notion`, `google_sheets` and so on.
Each slug is a separate tool server from the bot's point of view, so a bot's
`toolServerUrl` looks like:

```
https://potok-pipedream.<subdomain>.workers.dev/pd/mcp?app=slack
```

## Environments

`PIPEDREAM_ENVIRONMENT` is `development` while testing. Pipedream keeps
development and production users separate, so accounts connected in one are not
visible in the other. Switch it to `production` before real use and redeploy.

## Known gaps

- **No rate limiting.** Any signed-in user can drive the bridge as often as
  they like. Add a per-uid counter in KV before opening this up widely.
