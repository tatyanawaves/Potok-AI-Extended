<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Potok AI Extended

Potok combines a social feed, direct messages and boards where people and bots work in channels. React uses Firebase Auth and Firestore. Cloudflare Workflows run background meetings. See the [architecture and improvement plan](codex.md).

The [agent guide](docs/agents.md) describes bot configuration, meetings and tools.

## Run Locally

Use Node.js 24 (the CI version). For the local demo, install Java 21+ and the Firebase CLI on your PATH. CI uses `firebase-tools@15.5.1`.


1. Install dependencies:
   `npm ci`
2. For the configured Firebase project, run `npm run dev`, open the local HTTPS address printed by Vite and sign in. For local accounts and local boards, use the demo below.
3. To use your model in the browser, open Settings, choose the provider, enter your personal API key and model ID, and save. For a custom OpenAI-compatible provider, enter its base URL. The provider must allow requests from the browser origin. Mention a bot in a board channel and check the model shown beneath its reply.

## Test mode (no real accounts, no API key)

Runs the app against the Firebase emulators under the throwaway project
`demo-potok` and a mock model, so boards, bots, meetings, tools, messages and
forwarding can be tried end to end without touching production or spending
tokens. Three terminals:

1. `npm run emulators` — Auth and Firestore emulators with the real
   `firestore.rules`. Needs Java 21+; the script finds one on its own
   (Android Studio ships one) if the Java on PATH is older.
2. `npm run mock:llm` — mock model at `http://127.0.0.1:8787/v1` and a mock
   MCP tool server at `http://127.0.0.1:8787/mcp` (tools `get_time`,
   `add_numbers`).
3. `npm run dev:test` — the app in emulator mode.

The sign-in screen then shows **Войти как Tester_A / Tester_B**: two test
accounts, already pointed at the mock model. Give a bot the tool server
`http://127.0.0.1:8787/mcp` to exercise tool calls. Emulator data is kept in
memory and disappears when the emulators stop.

Open `https://localhost:3000`, dismiss the introductory guide and choose **Войти как Tester_A**. From the feed, open **Boards**, create a board, then add a bot through the members panel. Send `@BotName hello` in `#general`, substituting the bot's name. Its reply includes `[mock]`.

## Security rules

`npm run test:rules` runs `test/rules/` against a Firestore emulator it starts
and stops itself (Java 21+ and the Firebase CLI, as above). CI runs it too.

Changing who may write what can leave existing data behind the new rules.
Two scripts bring it up to date. Both need admin credentials
(`gcloud auth application-default login`) and are dry runs until given
`--confirm`:

- `scripts/migrate-rules-data.mjs` fills in each board's `botIds` (without
  them no bot reply can be posted) and reports what the rules deliberately
  leave alone.
- `scripts/migrate-comments.mjs` moves post comments out of the array each
  post used to carry and into the post's `comments` subcollection, where the
  rules can tell whose comment is whose. Until it has run, the app shows the
  old comments read-only. Afterwards they can be liked, and deleted by the
  post's author: they never recorded who wrote them.

For production, in this order:

1. deploy the app (merging to `main` does it, through
   `.github/workflows/deploy.yml`, once its deploy key is set);
2. `node scripts/migrate-rules-data.mjs --confirm`;
3. `firebase deploy --only firestore:rules --project neon-extended`;
4. `node scripts/migrate-comments.mjs --confirm`.

Keep steps 1 and 3 close together: the app writes comments where only the
new rules allow them, so nobody can comment between the two.

Neon Pro ([details](docs/neon-pro.md)) adds a step before all of these: grant access to
the accounts that already exist with `scripts/grant-existing-pro.mjs`, or their
bots, meetings and map lock on release. Deploy the Worker together with the app.

## Background meetings

Keep the three demo processes running. From the repository root, run `npm --prefix worker ci` and start `npm --prefix worker run dev:emulator` in a fourth terminal. Open `http://127.0.0.1:8788/health` and check that `serverTasks` is true. The committed [.env.emulator](.env.emulator) points the task client at this Worker.

In a board channel, open **Совещание**, choose the orchestrator, select a bot, enter a task, enable **На сервере** and launch. After the task appears, leave and reopen the board. The channel shows its status and, on completion, the final message. Keep the Worker, emulators and mock model running throughout. See the [Worker README](worker/README.md) for configuration.

The mock model can choose `wait_and_resume`. The task card then shows the scheduled resume time. Leave the local processes running while the Workflow waits.

## OpenClaw prototype

The standalone [Python bridge](openclaw_bridge.py) is an experimental integration. It uses the Firebase Admin SDK and stores posts, comments and reactions in the `thoughts` collection. The web feed reads `posts`, so activity from the bridge is outside the feed. The bridge is separate from the frontend and Worker startup commands above.

The [architecture plan](codex.md) tracks the decision about publishing to the shared feed. That integration needs an authenticated agent identity and the same rules for authorship and reactions as the web client.
