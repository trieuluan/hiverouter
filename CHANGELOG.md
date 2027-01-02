# v0.6.29 (2027-01-02)

- Show verified pass rates separately from request counts and model estimates in Auto Routing.
- Explain each model's eligibility, session continuity and exclusion reasons in a searchable, responsive table.
- Accept scoped, revisioned observations from HiveDeck without changing model selection, cooldowns or fallback.

# v0.6.28 (2026-12-29)

- Choose a model once in Combo or Auto Routing. Switch to its declared extended context when needed and allowed.
- Show standard and extended windows separately from recent input sizes. Distinguish review models in the Combo picker.
- Compare newer releases within compatible model families in Best and avoid duplicate backend attempts across context aliases.

# v0.6.27 (2026-12-29)

- Separate the last successful route from Auto rankings. Session continuity adds no points and equally ranked models share a position.
- Rank Fast by successful response times and reliability. Keep quality signals for Best and account for price in Balanced.
- Use provider metadata to restrict review routes to review tasks and avoid retrying aliases of the same backend in Auto and backup combos.
- Show unavailable selections and exclusion reasons on demand.

# v0.6.26 (2026-12-29)

- Choose providers or individual models for Auto Routing. Apply the same eligibility checks to Auto backup combos and keep direct selections unchanged.
- Keep eligible session models stable and check role, effort, thinking and tool requirements before dispatch.
- Preserve completed tool results on safe fallback after a verified feature rejection. Avoid retrying partial output or unfinished tool calls.

# v0.6.25 (2026-12-29)

- Auto and combo routing can switch models after a verified rate limit refusal while preserving completed tool results.
- Stop retries for partial output, unfinished tool calls and provider-managed state. Skip duplicate backup routes and prefer another provider when throttled.
- Rate limits affect availability without lowering model quality scores.
- Update with `npm install -g @trieuluan/hiverouter@0.6.25` and restart HiveRouter.

# v0.6.24 (2026-12-29)

- Auto Routing now filters models using the latest request's context, tools, images, access and live availability. Show exclusions on demand or simulate a different task.
- Identify the last successful model and respect Crew planning, implementation and review signals.
- Temporarily skip unsupported routes without penalizing model quality.
- Update with `npm install -g @trieuluan/hiverouter@0.6.24` and restart HiveRouter.

# v0.6.23 (2026-12-28)

- Operational Auto routing skips historical task ratings and exploration while preserving provider health and quota checks.
- Respect requested output limits for tool calls to avoid unnecessary capacity errors. Thinking budgets still apply.
- Update with `npm install -g @trieuluan/hiverouter@0.6.23` and restart HiveRouter.

# v0.6.22 (2026-12-28)

- Estimate image context from pixel dimensions and preserve image tool results across Responses and Chat conversions.
- Auto switches models only after matching client tool calls to their results. Incomplete exchanges stop without automatic gateway retries.
- Show estimated image context and explain why Auto could not keep the previous model. Router transport failures no longer reduce model scores.
- Update with `npm install -g @trieuluan/hiverouter@0.6.22` and restart HiveRouter.

# v0.6.21 (2026-12-28)

- Recover missing text from final Responses events and validate tool calls before forwarding them. Conflicting calls stop without replay.
- Auto distinguishes interrupted, empty and inconsistent streams and excludes these failures from model scoring.
- Best prioritizes quality tiers. Balanced favors standard and high tiers for specialist tasks. The dashboard distinguishes verified results, benchmarks and family estimates.
- Update with `npm install -g @trieuluan/hiverouter@0.6.21` and restart HiveRouter.

# v0.6.20 (2026-12-28)

- Auto temporarily skips providers whose budget is reserved by active requests. It honors Retry-After and keeps temporary refusals out of model quality scores.
- Safe fallback preserves completed tool results. The routing dashboard shows the reason and retry time.
- Claude streaming emits a single completion even when an upstream repeats the finish event.
- Update with `npm install -g @trieuluan/hiverouter@0.6.20` and restart HiveRouter.

# v0.6.19 (2026-12-28)

- Background routing checks fresh account and model quota before dispatch, reserving capacity for interactive work. The authenticated capabilities endpoint exposes availability without sending inference requests.
- Auto can switch models on explicit unsupported-model rejections while protecting active tool continuations from duplicate requests.
- Update with `npm install -g @trieuluan/hiverouter@0.6.19` and restart HiveRouter.

# v0.6.18 (2026-12-28)

- Auto classifies the latest user request separately from workspace notes and tool results. Routing logs show the task and its source without recording prompt text.
- Combo fallback preserves conversation history and tool IDs across providers. Auto guards against replay when a note follows an unfinished tool exchange.
- Update with `npm install -g @trieuluan/hiverouter@0.6.18` and restart HiveRouter.

# v0.6.17 (2026-12-28)

- Auto Routing combines recent calls across API keys by default. Filter by key and role to inspect Captain, Crew or unlabelled traffic.
- Auto learns separately for each key and role. Verified quality follows the original task, and a completed Captain turn alone does not count as a pass.
- Update with `npm install -g @trieuluan/hiverouter@0.6.17` and restart HiveRouter.

# v0.6.16 (2026-12-28)

- Auto switches models after a confirmed credit denial, including HTTP 429. Completed tool results can be reused while pending parallel calls and provider-managed continuations stay protected.
- Auto excludes exhausted account and model pairs until the provider reset, a confirmed quota recovery or a successful direct request. Credit denials do not lower model quality scores.
- Auto Routing shows why a request switched models. HiveDeck can read the reason from the response headers.
- Update with `npm install -g @trieuluan/hiverouter@0.6.16` and restart HiveRouter.

# v0.6.15 (2026-12-28)

- Auto Best ranks eligible models by quality and verified feedback. It skips random exploration and removes price and latency from the score.
- Inspect the latest routing decision, candidate scores, exclusions and fallback results in Auto Routing. Optional local benchmarks cover coding, review, planning, reasoning and general tasks. See AUTO_ROUTING.md in the source repository.
- Recover from explicit HTTP 402 budget refusals after completed client tool results. Auto can lower the output limit or try a backup while guarding pending calls and ambiguous failures.
- Update with `npm install -g @trieuluan/hiverouter@0.6.15` and restart HiveRouter.

# v0.6.14 (2026-12-28)

- Auto reduces the output limit once when a provider reports an affordable token count with HTTP 402. If the request still fails, Auto prefers another eligible provider before the configured backup combo.
- Keep payment failures out of model quality scores and protect active tool exchanges from retries, including when a system note follows a tool result.
- Update with `npm install -g @trieuluan/hiverouter@0.6.14` and restart HiveRouter.

# v0.6.13 (2026-12-27)

- Trace Auto routing decisions by request ID, including model changes, combo attempts and the reasons fallback was skipped.
- Distinguish tool continuations, access restrictions, context requirements and budget limits without logging prompts or credentials in the new events.
- Update with `npm install -g @trieuluan/hiverouter@0.6.13` and restart HiveRouter.

# v0.6.12 (2026-12-27)

- Auto can explore comparable models at the start of a new task. Adjust the exploration and discovery rates in Auto Routing. Verified results reduce exploration as evidence accumulates.
- Show learning status and verified outcome counts per task type. Keep existing sessions pinned and skip exploration during tool continuations.
- Update with `npm install -g @trieuluan/hiverouter@0.6.12` and restart HiveRouter.

# v0.6.11 (2026-12-27)

- Report context limits for dynamically discovered models using the provider and full model ID. Preserve explicit provider limits when refreshing the catalog.
- Omit the context window header when only a routing default is available, so clients can show an unknown limit.
- The next catalog sync rebuilds the local snapshot even if the upstream ETag has stayed the same.
- Update with `npm install -g @trieuluan/hiverouter@0.6.11` and restart HiveRouter.

# v0.6.10 (2026-12-27)

- Auto can try up to three eligible models after connection failures or HTTP 429, 502, 503 and 504 responses before using the configured backup combo. The combo skips endpoints already tried.
- Avoid replaying active tool exchanges, provider-managed continuations and streams that have started producing output. Recorded transport failures put the model on cooldown for 60 seconds for that client.
- Update with `npm install -g @trieuluan/hiverouter@0.6.10` and restart HiveRouter.

# v0.6.9 (2026-12-27)

- Rank Auto candidates with little history using comparable model generations, task capabilities and matching Aider Polyglot coding results. Verified outcomes gain weight for each task as history grows.
- Preview general, coding, planning, review and reasoning requests. Expand **Why?** in HiveRouter or the embedded HiveDeck dashboard to inspect score components.
- Refresh public coding results alongside the model catalog. Set `MODEL_CATALOG_SYNC=off` to disable background catalog updates.
- Update with `npm install -g @trieuluan/hiverouter@0.6.9` and restart HiveRouter.

# v0.6.8 (2026-12-27)

- Keep Auto Routing rankings, search, expanded settings and scroll position in place during background refreshes in HiveRouter and HiveDeck.
- Show switch changes immediately and restore the previous value if saving fails. Ignore stale responses when switching policies quickly.
- Update with `npm install -g @trieuluan/hiverouter@0.6.8` and restart HiveRouter.

# v0.6.7 (2026-12-27)

- Preview Auto policies and search ranked models on desktop and mobile. The embedded dashboard shows how many HiveDeck roles use Auto and links to role assignments.
- Keep existing combos and direct models. Request an optional backup with `auto/balanced~coder` when no Auto candidate qualifies before dispatch. The router checks combo permissions and preserves Local, Free, price and tool-continuation restrictions.
- Update with `npm install -g @trieuluan/hiverouter@0.6.7` and restart HiveRouter.

# v0.6.6 (2026-12-27)

- Merge [9Router v0.6.5](https://github.com/decolua/9router/blob/v0.6.5/CHANGELOG.md) with scheduled catalog updates, new model capabilities, Persistent reasoning, nested combo routing and OAuth improvements.
- Keep HiveRouter Auto Routing, per-account Codex model selection, embedded sign-in and HiveDeck feedback. Explicit models and named combos remain available.
- Preserve tool namespaces across Responses and Chat, including unambiguous legacy names. Fix the final Chat stream marker and report the resolved model for forced streaming responses converted to JSON.
- Update with `npm install -g @trieuluan/hiverouter@0.6.6`. Restart HiveRouter after installation.

# v0.5.133 (2026-12-27)

- [Auto Routing](AUTO_ROUTING.md) can choose a connected model for each request. Enable it in the dashboard to advertise the six policies. Existing combos and aliases retain priority.
- Local attempt history and optional verified feedback from HiveDeck inform ranking. HiveRouter can learn without HiveDeck. Keep feedback off to use transport history alone.
- Ollama requests preserve JSON object and schema response formats for structured edits.

# v0.5.132 (2026-12-17)

## Fixes
- **Usage tracking** — Correlate requests with HiveDeck and count each request ID once in usage history and daily totals.
- **Token counts** — Return unpadded usage for metered requests in streaming and JSON responses. Keep context padding for other clients.
- **Pricing** — Respect zero cache rates, count reasoning once and preserve unknown prices in request history.

# v0.5.131 (2026-12-14)

## Fixes
- **Codex model discovery** — Sync available models per account every five minutes or on demand with **Sync models**. Select a connection when testing a custom model.
- **Request routing** — Prefer accounts that list the requested model and use their advertised reasoning levels, context window and Responses Lite settings. Includes support for GPT-6.3 Astra.
- **Error handling** — Stop treating Codex catalog misses as quota cooldowns. Recover an old catalog lock when the same account confirms model access.

# v0.5.130 (2026-12-14)

## Fixes
- **Embedded OAuth** — Connect or reconnect Claude Code from HiveDeck when sign-in opens in the system browser. The embedded dashboard now receives the callback and refreshes connections automatically.
- **Session handling** — Each embedded login attempt uses a separate, short-lived relay. Only the initiating dashboard can retrieve its result, once. Dedicated proxy and device-code flows keep their existing behavior.

# v0.5.129 (2026-12-07)

## Fixes & Upstream Sync
- **Tool Calling / XML Rescue**: Rescue leaked `<tool_call><function=...>` and JSON `<tool_call>` blocks into native `tool_use` / `tool_calls` / Responses `function_call` events across streaming (passthrough & translated SSE) and non-streaming responses (`open-sse/translator/concerns/xmlToolCall.js`, `open-sse/utils/stream.js`).
- **Claude ToolSearch Compatibility**: Strip Anthropic-only `defer_loading` and `tool_search_tool_*` server pseudo-tools for non-Anthropic upstreams while keeping client `ToolSearch` active (`open-sse/translator/formats/claude.js`, `open-sse/translator/request/claude-to-openai.js`).
- **History Sanitization**: Convert previously leaked XML `<tool_call>` blocks in assistant conversation history so existing poisoned sessions self-heal without breaking (`open-sse/handlers/chatCore.js`).
- **Upstream Sync**: Merged `9router` `v0.5.128` into HiveRouter.

# v0.5.128 (2026-12-05) - Upstream 9router Sync


## Features
- **RTK**: add pytest and `go test -json` filters that keep failures verbatim (whole FAILURES/ERRORS section, every line of a failed test, package and build errors) while dropping passing output; normalize ANSI/OSC, carriage-return redraws and trailing blanks upstream-style, and exempt Read/read_file/view results so a later Edit still matches the bytes on disk.
- **Dashboard**: add Reconnect to an OAuth connection — rerun the provider login and write the new tokens onto the same row, keeping id, name, priority, settings and clearing stale errors and locks. (thanks @pablowinck, #5942)
- **OpenCode Go**: register `jev-1.14` as a System One model and route `/v1/systemone` through the Go lane. (thanks @mj10612, #5935)

## Fixes
- **Claude**: keep one device and account uuid per connection — the uuid read from the OAuth profile, cached 12 hours — so a token refresh no longer looks like a new machine, and UA, entrypoint and billing stay identical.
- **Claude**: add the Claude Code identity line for other clients, keep native tool names unsuffixed, and close empty tool calls with `"{}"`. (thanks @tjeudaotu, #5940, @brennanmceachran, #5956)
- **Claude**: drop what Anthropic 400s on — forced `tool_choice` with thinking, `top_k`, invalid `top_p` — falling back to `auto` where thinking cannot be disabled.
- **Claude**: advertise 2.1.337 and its measured betas, keep `Accept: application/json` while streaming, and lock a unified 429 only for its real reset window.
- **Pricing**: bill Claude at its published rates (Sonnet 5.5 cache reads, Fable 5.1, Opus 5/4.8/4.7, Mythos 5.x), bill 1-hour cache writes at 2x input, apply the long-context tier, and keep models.dev costs in the daily catalog sync. (thanks @zierocode, #5919)
- **Command Code**: seed `zai-org/GLM-5.4` so `/api/models` and the Combo selector list it, and advertise the enforced 200K output cap instead of 384K on the generic fallback. (thanks @keicodex, #5978, @aniruddhaadak80, #5881)
- **NVIDIA NIM**: coerce string-typed numeric schema constraints so tools no longer return an empty completion, drop `thinking` for minimax, and add `minimax-m3.1-flash` with the OpenAI thinking format. (thanks @khoipm06, #5929, @lutfailham96, #5948)
- **Antigravity**: mirror native request identity (`trajectory_id`, step labels, Claude tool-result turns), bound upstream 429 re-sends and answer an identical refused body locally, preserve inline text attachments with their charset, restore persisted Gemini tool signatures, and strip Claude Code/Codex/ZCode identity lines that trigger fake 429s. (thanks @hoangtuan2k5, #5918, @mj10612, #5894)
- **Codex**: hold the Responses handshake so a startup overload can rotate accounts before the stream is committed, and probe the usage endpoint to clear locks reset outside 9Router. (thanks @chisewaguri, #5924)
- **Kiro**: treat `auto` as vision-capable, resolve provider aliases in the capacity adapter, and catch network/parse errors in `refreshKiroToken` instead of returning an empty 500. (thanks @aniruddhaadak80, #5876, @ralzxz, #5954)
- **Gemini**: walk schema nodes and property maps separately so a parameter named `required`, `items` or `properties` is no longer dropped, and keep only fields the proto defines. (thanks @mj10612, #5920)
- **Stream**: exempt Ollama's native NDJSON streaming from the non-SSE guard, so `ollama.com/api/chat` streams again while HTML error pages stay blocked. (thanks @vfh-tech, #5938)
- **TLS**: default to `X25519:P-256:P-384` so networks that reset the PQ-hybrid ClientHello still connect; `NINEROUTER_TLS_ECDH_CURVE` still wins.
- **Azure**: add opt-in deployment pools — publish every active deployment in `/v1/models` and route a request to the connection that serves it. (thanks @mj10612, #5901)
- **CodeBuddy**: emit exactly one `[DONE]` and normalize finish reasons without inventing success after an upstream error. (thanks @mj10612, #5902)
- **MiniMax**: configure the response-header timeout for both Code regions and surface a connect timeout as a timeout, not a client abort. (thanks @mj10612, #5889)
- **Models**: publish context and output limits for custom catalog gateways, recognize hyphenated GLM ids, and bump the catalog schema so the next sync repopulates them. (thanks @mj10612, #5895)
- **Quota**: classify unreported Ollama Cloud limits as unknown, exclude them from bulk enable/disable, and keep undated accounts in order when sorting by reset time. (thanks @mj10612, #5898)
- **Search**: let the deployment-configured SearXNG endpoint (loopback or private network) pass the SSRF guard while client-supplied URLs and redirects stay re-validated. (thanks @hafizhlf, #5912)
- **Web Fetch**: move Firecrawl scraping to v2 and reject the unsupported plain-text format locally. (thanks @mj10612, #5888)
- **Zed**: require the PKCS#1 v1.5 fallback to yield 16+ printable ASCII characters, so random bytes are no longer accepted as an access token. (thanks @nitsuah, #5925)
- **CLI**: default Claude Code Sonnet to `claude-sonnet-5-5` ahead of the 4.5 retirement. (thanks @EslamOsama00, #5874)
- **Dashboard**: persist the chosen language in the browser and fall back to the cookie, then English. (thanks @mj10612, #5891)
- **Build**: re-export `getCodexUsage` so the CLI build resolves the import used by Codex quota recovery.

# v0.5.125 (2026-11-23)

## UI & Updater
- **Web UI**: Rebranded `APP_CONFIG.name` (`HiveRouter Proxy`), page title, manifest, and reset hint to HiveRouter.
- **Version Check & Updater**: Pointed `/api/version` and `UPDATER_CONFIG` to `@trieuluan/hiverouter` and `trieuluan/hiverouter` changelog.

# v0.5.124 (2026-11-23)

## Upstream Sync
- **Merged `9router` `v0.5.123`**: Synced all upstream features & fixes (Gemini 4 Hydrogen, Codex GPT 6.2 Sol & Astra, Claude prompt cache fix `#5739`, Antigravity 429 & Hub 2.33.0 identity fixes, Kiro 1.4.154, combo seat context limits) while preserving HiveRouter rebranding, native tool-output image normalization, and ported PRs #5799 & #5802.
## Additional contributions
- GitBook dependency update. (thanks @nitsuah, #5921)
- Safer RTK filters. (thanks @tjeudaotu, #5941)
- GLM-5.4 support. (thanks @professional-ALFIE, #5945)
- ChatGPT Web image downloads. (thanks @muhamadgalihsaputra, #5964)
- README corrections. (thanks @mir-ashiq, #5966)
- Numbered-line detection in RTK. (thanks @aniruddhaadak80, #5973)

# v0.5.123 (2026-11-22)

## Features
- **Antigravity**: add Gemini 4 Hydrogen in low/medium/high/xhigh tiers plus a bare alias resolving to high, and track the tiers in the usage quota list; run CONTINUATION hops so a `max_tokens` above 64K can reach 1M output in one turn. Hydrogen is the only Gemini 4 model with an xhigh thinking level, so `xhigh` is advertised for Hydrogen only and downgrades to `high` on Carbon/Argon.
- **Antigravity**: lead every generation request with the official 2.33.0 agent identity inside `systemInstruction`, keeping the client's own prompt after it and skipping the block when the prompt already carries it, so AG MITM traffic is not duplicated.
- **Kiro**: fall back to CreateResponse (`/v1/responses`) when `/generateAssistantResponse` answers 429 `USER_REQUEST_RATE_EXCEEDED` — conversation state, tool results, images, tool specs and thinking config are converted, and both streaming and non-streaming clients keep working (`NINEROUTER_KIRO_CREATE_RESPONSE=auto|always|off`). The bearer token only follows the connection region when it is a Kiro-served runtime region.
- **OpenDesign Go / DeepRelay**: add OpenDesign Go (OpenAI, Anthropic and Responses lanes over one `sk-amr` key, credits parsed as BigInt, quota read through a control key that is stripped from API responses) and DeepRelay (wallet balance, hourly burn rate and best-effort spend history) with quota tracking; Synthetic quota now also reports the subscription, hourly search and weekly pool from `/v2/quotas`.
- **Codex**: add GPT 6.2 Sol and Astra with their `[1m]` variants.
- **ElevenLabs**: offer the current TTS models (v4, v4_turbo, flash v2/v2.5, multilingual v2, v3) and `scribe_v3` for STT, load the TTS list live from `/v1/models` with a 24h per-key cache, honor the OpenAI-style `voice` field, and pass `response_format`, `language`, `voice_settings`, `seed`, text normalization and pronunciation dictionaries through. ElevenLabs 400/404/422 answers stay request-scoped instead of locking the account.
- **NVIDIA NIM**: register the 8 live embedding models and support `input_type` (`query`/`passage`) for the asymmetric ones, with a dashboard select rendered only for models that declare it.
- **Token Saver**: add the REA allow prompt toggle — strips the built-in security-policy paragraphs from CLI system prompts and appends shared REA guidance for every wire format (claude/openai/responses/gemini/kiro); fail-open, idempotent and off by default.

## Fixes
- **Kiro**: identify as Kiro IDE 1.4.154 on inference, token refresh, model catalog, usage, profile lookup and API-key validation — Kiro's client-version gate rejected the old `kiro-ide/1.0.0` / `KiroIDE-0.10.32` identities with "This version of Kiro is no longer supported" (#5613). All callers now share one identity builder, so they cannot drift apart again.
- **Antigravity**: correct the model ids and thinking tiers — Carbon, Argon and Hydrogen default to high and Claude 5.5 to medium, Sonnet/Opus 5.5 gain their `max` tiers, the Gemini 4 Neon family is added, and quota lookups, MITM slots and CLI menus follow the new ids.
- **Antigravity**: align the client identity with the live Hub (2.33.0) and keep the incoming User-Agent shape, so `antigravity/hub/<version>` keeps its `hub/` segment and platform suffix; streaming calls carry `Accept: text/event-stream` again.
- **Antigravity**: stop the fake 429s — remove the seven Hermes Agent prompt lines and rewrite the OpenClaw header that make the backend answer a request-scoped 429 with quota available, classify a bare 429 as a request-scoped 400 instead of quota exhaustion, read upstream error bodies once on the DNS-bypass path, and retry a refused prompt with its system text moved into the first user turn.
- **Antigravity**: resolve the dashboard model list from the per-account `v1internal:fetchAvailableModels` catalog with the Hub fingerprint headers, falling back to the static registry rows.
- **Cloudflare AI**: drop the Workers AI models retired on 2026-11-20 (HTTP 410) plus the ids that never existed in the live catalog, and add the recommended replacements (`deepseek-v4.1-flash-1017`, `gemma-4-26b-a4b-it`, `qwen3.8-27b`, `glm-5.3`, `gpt-oss-120b/20b`, `llama-4-scout-17b-16e-instruct`); add the `clef`, `clef-omni` and `clairic` System One models with a custom `upstreamModelId`.
- **System One**: unwrap Cloudflare's `result` envelope so answers reach clients and usage is recorded for Cloudflare models.
- **Translator**: strip the per-turn `x-anthropic-billing-header` line from system text before it is merged into the cached Claude prompt, so a session's prompt cache is no longer split in two (#5739).
- **Alibaba Token Plan**: add claude/openai transports for `alitp-intl` and `qwencloud` to skip translation, handle the cache accounting pattern in `mergeUsage`, canonicalize usage in `formatDoneLine`, and add 10 models (`qwen4-max`, `glm-5.3`, the deepseek variants) with provider-specific capabilities.
- **NVIDIA NIM**: advertise tools and the 1M window for hosted Nemotron 3 Ultra, which accepts a 1M prompt and completes tool-calling rounds.
- **Kimi**: recognize the `k3.1-pro` and `k3.1-pro-highspeed` Code ids with the K3.1 Pro profile (1,048,576 context, 131,072 output, thinking, vision and video input).
- **Mistral**: emit a string `text_delta` for array content chunks and route thinking parts to `thinking_delta`, so Claude-format clients stop receiving arrays and leaked reasoning; advertise the 1M window for the native Large 4 ids.
- **OpenCode Go**: send `x-opencode-session` on the key-validation probe, derived from the key with SHA-256 and never logged, so wrong keys no longer look valid.
- **Qoder**: sign image uploads over the ASCII multipart length while the body-integrity headers keep describing the binary body, so uploads no longer return 403.
- **Models**: strip a trailing thinking-level override like `(max)` from combo seats before the capability lookup, and add the missing OpenCode free models with a live resolver for their catalog windows.
- **Usage**: format billion and trillion token counts with K/M/B/T units and boundary promotion, so labels no longer overflow the chart axis (#5670).
- **Proxy Pools**: upload the Cloudflare worker as a hand-built multipart body with an explicit boundary and Content-Type, instead of a `FormData` the patched fetch serialized as `[object FormData]` (415); add the missing id on the status filter select.
- **CLI Tools**: configure Pi model input, reasoning and thinking-level maps from `/api/models` caps while leaving unsupported levels unset; offer commandcode and claude live catalogs in the Combo and CLI-tool pickers from one shared provider list.
- **i18n**: translate the leftover Vietnamese quota labels, status messages and auth hints to English.

# v0.5.121 (2026-11-23)

## Documentation & Release
- **Docs**: Rebranded `README.md`, `cli/README.md`, `DOCKER.md`, and `docker-compose.yml` to HiveRouter (`@trieuluan/hiverouter`).
- **Docker**: Configured `docker-publish.yml` to publish multi-platform images to Docker Hub (`chaybo2006/hiverouter`) and GHCR (`ghcr.io/trieuluan/hiverouter`).

# v0.5.120 (2026-11-23)

## HiveRouter Fork & Packaging
- **Rebrand**: Forked from `9router` (`v0.5.119`) as **HiveRouter** (`@trieuluan/hiverouter` CLI, `hiverouter-app` web dashboard).
- **Release Automation**: Added `.github/workflows/publish.yml` to automatically build and publish `@trieuluan/hiverouter` to npm when pushing `v*` tags.

## Features & Fixes
- **Vision / Token Saving**: Added native `normalizeToolOutputImages` (`open-sse/utils/toolImageNormalize.js`) for both `/v1/responses` (`function_call_output`) and `/v1/messages` (`tool_result`) so embedded screenshots are lifted to vision parts instead of stringified as base64 text.
- **Antigravity Translator**: Added native `CLAUDE_BLOCK.IMAGE` → `inlineData` support in `open-sse/translator/request/openai-to-gemini.js`.
- **Responses API**: Ported upstream PR #5799 to flatten MCP `namespace` tools (`defer_loading: true`) for non-OpenAI providers.
- **Headers**: Ported upstream PR #5802 to expose `x-9router-model` and `x-9router-context-window` response headers from `chatCore`.

# v0.5.119 (2026-11-11)

## Features
- **Synthetic**: add Synthetic (`syn`) — OpenAI-compatible upstream on `api.synthetic.new` with the always-on `hf:` models as a static fallback, model passthrough, live model discovery, and a usage tracker reading `GET /v2/quotas`
- **Claude**: add Claude Fable 5.2 ($8/$40) as the Fable flagship and `claude-haiku-5-5` ($0.10/$0.50, 1M/128K); the advertised Claude Code version now auto-tracks the latest npm release (floor 2.1.322, pin with `CLAUDE_CLI_VERSION`), and the dashboard lists live models through the OAuth bearer
- **Antigravity**: add Gemini 4 Carbon in low/medium/high tiers plus a bare alias resolving to medium, and track the tiers in the usage quota list
- **CommandCode**: add `google/gemini-4-carbon` and `claude-fable-5-2`, and resolve the model list from the CLI's live catalog (`GET /provider/v1/models?view=client`) in the dashboard and `GET /v1/models`
- **ClinePass**: add a quota tracker mapping the five-hour/weekly/monthly plan windows into the usage-limits dashboard
- **Proxy Pools**: All/Enabled/Disabled status filter and Shift+click range selection; bulk actions and Select All now target only visible rows
- **Models**: `/v1/models` publishes `thinking_levels`, and opencode settings derive the effort variants from the same source

## Fixes
- **Transport**: keep undici on 7.30.2 — undici 8 requires Node 22.19+, so 0.5.116 crashed every outbound `fetch` on older runtimes (`createZstdDecompress.bind` is undefined below Node 22.15). 7.30.2 carries the same security fixes and the stale-socket/happy-eyeballs transport work.
- **Node floor**: declare `engines.node >= 20.18.1` in both packages (the root manifest had none, the CLI claimed `>=18`).
- **SenseNova**: add `sensenova-intl` provider on `token.sensenova.ai` for international keys (the `.cn` host returns 401 Forbidden for them)
- **Claude**: retire Fable 5.1 from the claude, GitHub Copilot and OpenCode Zen catalogs now that 5.2 replaces it; the capabilities and pricing rows stay so an existing `claude-fable-5-1` config still translates and bills correctly
- **Claude**: rename `tool_reference` blocks when cloaking tools, so tool search stays enabled instead of 400-ing and resending every definition each turn
- **Pricing**: bill gemini-4 models at their real rate ($2/$10 instead of the generic `gemini-*` $0.50/$3.00) across commandcode, antigravity and vertex ids
- **Stream**: emit a single framed `[DONE]` sentinel in passthrough streams instead of `data: [DONE]data: [DONE]` (strict SSE clients errored out)
- **OpenCode**: keep the selected Proxy Pool on the wreq-js transport, with the session cache keyed by proxy so rotation takes effect; retry the free-lane "overloaded" 429 with backoff and drop rejected session ids
- **Qoder**: keep catalog entries marked `enable:false` (still usable in the IDE) and sync upstream display names
- **Codex Image**: send GPT Image edits to the native `images/edits` endpoint, and fall back to `gpt-5.6-terra` when the account rejects `gpt-6-sol` before it locks the model
- **Codex**: advertise Codex CLI 0.167.1 — the backend rejects `0.159.0` identities with 400
- **STT**: build multipart bodies with undici's `FormData` so fetch serializes the file and model fields instead of sending `[object FormData]`
- **Muse Web**: accept Cookie-Editor JSON exports for credentials, normalized on read
- **Fal**: validate new API keys through the model catalog instead of failing with "Provider validation not supported"
- **NVIDIA NIM**: strip the params NIM 400s on, enable `dropClientMetadata`, cap the connect timeout, add the current catalogue, and cool down degraded clusters for 15m
- **Compatibility**: advertise zstd only when the runtime can decode it (Node < 22.15 returns raw compressed bytes)
- **Translator**: always emit `tool_result.is_error` for the Zed Anthropic wire, which 400s without it
- **Translator**: show SearXNG in the combo Web Search model picker by deriving the no-auth list from the full registry
- **Antigravity**: drop `~optional` from tool schemas (400 Unknown name)
- **Quota**: catch a Claude reset missed between auto-ping ticks and retry it after the failure cooldown
- **Routing**: route bare `claude-*` ids to Claude OAuth when no anthropic connection is active
- **Usage**: display Claude `output_tokens` in request details instead of 0
- **Synthetic**: validate keys through `/v2/quotas` (the public `/openai/v1/models` answers 200 for any Bearer value, so a revoked key was stored as valid) and route the Test button through `validateUrl` instead of answering "Provider test not supported"
- **Xiaomi Token Plan**: replace the retired catalog (`mimo-v2.5-pro/flash`, `mimo-v2-pro`, `mimo-v2-omni`, `mimo-v2-tts` and the `mimo-v2.5-pro-claude` alias) with `mimo-v2.6-pro`, `mimo-v2.6-flash`, `mimo-v2.5-asr` and the three TTS variants, whose ids resolve upstream
- **Usage**: show usage for a MiniMax Code desktop lease connection (`authType: "mcode-lease"`) in Provider Limits and the usage route, and forward `authType` through the dispatch so lease mode is detected instead of answering "Usage API not implemented"
- **Dashboard**: replace the custom model capability toggle with an explicit Model type selector (Chat / LLM by default) — enabling Speech to text no longer flips a chat model to STT and drops it from Available Models (#5602)
- **UI**: link explicit input ids to their labels

# v0.5.116 (2026-11-08)

## Features
- **CommandCode**: align data bridge with official CLI v1.88.5 and add credential auto-import
- **Antigravity**: track and display a separate Gemini 4 Argon weekly/session quota
- **Codex Image**: add GPT Image 2.6 models (`gpt-image-2.6-flare`, `gpt-image-2.6-sunburst`)
- **SenseNova**: add `sensenova-6.8-flash` and `glm-5.3`

## Fixes
- **Transport**: claude provider survives DPI-shaped networks (happy-eyeballs, undici 8, configurable TLS curve)
- **Lazy Runtime**: fix lost named exports when loading CJS deps from the runtime dir
- **OpenCode Go**: send Claude reasoning on the Messages transport
- **Codex Image**: use native OAuth image generation safely
- **Thinking**: keep thinking config on OpenAI tool-result turns (#5171)
- **OpenCode Free**: alias "terminal" tool names the free tier 429-rejects (#5319)
- **TTS**: list public voices without dashboard self-fetch auth (#1551)
- **Translator**: retain Claude cache markers for DashScope targets (#2069)
- **CLI**: launcher startup ~2.5x faster via PID-file process handling
- **Gemini**: send concrete MIME for remote images instead of `image/*`
- **Translator**: keep all Gemini tool results and follow-up parts (#2393)
- **Codex Image**: drop `reasoning.effort` on tool requests, surface real upstream errors
- **CLI**: ship `deepseek-pow-hash.js` next to the PoW worker (#5460)
- **Web Fetch**: forward the selected output format to Jina and Tavily (#2239)
- **Kiro**: stop splicing unserved regions into service hostnames; add `KIRO_INTEGRITY_GATE=off`
- **Thinking**: preserve explicit DeepSeek thinking budgets on compat nodes (#5108)
- **Tray**: report a tray that never started instead of claiming success
- **Fetch**: stop reusing dead keep-alive sockets silently dropped by upstream edges
- **CodeBuddy**: preserve client system prompts and sanitize CLI agent identity (intl WAF)
- **OpenCode Go**: use current inference endpoints (`/zen/go/v1` retired)
- **CLI Tools**: Add All Active Models now includes no-auth, alias and custom models (#5449)
- **Runtime**: pass `--global=false` so npm hooks can't create stray global installs (#5443)
- **Dedupe**: drop `tool_reference` blocks naming tools stripped by MCP dedupe (z.ai 400)

# v0.5.112 (2026-10-28)

## Features
- **MiniMax Code**: add lease auth mode that rides the desktop app's sign-in through a named-pipe/unix-socket broker (length-prefixed JSON protocol, broker-owned token refresh — no refresh token held locally since MiniMax tokens are single-use), with a dashboard lease button and usage attribution
- **Nace Drex**: add the `nace` provider to the System One lane with `drex`, `drex-v2.0` and `drex-max`
- **CommandCode**: align request headers with the official CLI 1.88.0 through a shared `commandCodeHeaders` service
- **Codex**: add `gpt-6.1-terra` (responses-lite lane, GPT-6-Lite thinking levels)

## Fixes
- **NVIDIA NIM**: normalize assistant `reasoning` aliases to `reasoning_content` before forwarding, avoiding NIM's duplicate-field 400 when clients send both.
- **Lazy Runtime**: make the on-demand wreq-js/playwright-core installer work inside published builds — fetch `createRequire` at runtime instead of the bundler-stubbed static import, mark the runtime-dir `import()` calls `webpackIgnore` so file URLs are not captured as bundle chunks, anchor npm to the runtime dir with a minimal `package.json`, and wipe + reinstall once when npm exits 0 on a partially-extracted package (#5245)
- **Docker**: bake `wreq-js` and `playwright-core` into the runner image's `node_modules` (builder-stage isolated install) so OpenCode Free resolves without runtime downloads (#5245)
- **Chat**: surface upstream SSE `error` frames in non-streaming responses — answer with the upstream status (4xx/5xx) and message instead of swallowing them into a generic 502
- **Translator**: enforce Gemini protobuf type predicates on schema `items` and `properties` instead of forwarding shapes the upstream would silently mistype
- **Providers**: keep full `LLM|id|secret` (Muse) key strings opaque in bulk-add instead of splitting on the first pipe into name/key, auto-naming them LLM 1, LLM 2, …
- **DeepSeek**: replace the vendored PoW hash implementation with a noble-hashes keccak port (DeepSeekHashV1, SHA3-256 with round 0 skipped), shrinking `deepseek-pow-hash.js` by ~430 lines
- **GitHub Copilot**: apply Claude 5.5 thinking rules to Copilot's dotted model ids (`claude-opus-5.5*`, `claude-sonnet-5.5`) and make `claude-haiku-5.5` adaptive-only on its Anthropic-native shim, whose budget-shaped thinking comes back 400

# v0.5.111 (2026-10-26)

## Features
- **Ollama**: add `ollama-local` TTS provider serving the Phonon family (15 tags, 38 preset voices), normalizing the requested format to wav/pcm, falling back to an installed tag and the `default` voice, and wrapping raw PCM in a WAV header so the dashboard can preview it
- **Ollama**: add `ollama-local` embedding adapter for `/v1/embeddings`, normalizing a saved host that carries a `/v1` or `/v1/embeddings` suffix and sending a bearer token only when an API key is configured; catalog the 14 embedding model families with their dimensions
- **Providers**: add Runcrate (`rc`) — OpenAI-compatible upstream serving DeepSeek, GLM, Qwen and gpt-oss models, validated through `GET /api/v1/billing/balance` because the public `/v1/models` answers 200 for any key
- **CommandCode**: add Kimi K3.1 Pro to the catalog with the upstream id kept verbatim, riding the existing NDJSON `/alpha/generate` lane
- **OpenCode Go**: add Kimi K3.1 Pro on the chat lane with vision/video input, 1,048,576 context, 131,072 max output and dedicated K3 pricing

## Fixes
- **CLI Tools**: stop the Pi card from resetting every `contextWindow`/`maxTokens` in `~/.pi/agent/models.json` on Apply, add per-model context-window and max-output selectors, and sanitize corrupt cap values instead of writing them back
- **CLI Tools**: treat `name === id` as unset on Apply so a hand-edited Pi model label is no longer overwritten
- **OpenCode**: normalize a caller tool that collides with the OpenCode fingerprint in place (keeping the caller's name and adopting the fingerprint schema) instead of aliasing it to `<name>_client` and restoring it on the response (#4971, #5011)
- **OpenCode Free**: restore the free tier by sending the TLS ClientHello the upstream accepts (via optional `wreq-js`, fail-open to native fetch), minting session ids from the current time instead of a sha256 digest, and always pairing the CLI `<env>` system marker with a declared tool list
- **OpenCode Free**: cap the published context window of `oc/deepseek-v4.1-flash-free` at 330k so clients compact before the backend's limit (#5097)
- **Translator**: convert `image_url` parts inside `role:"tool"` messages to Claude image blocks instead of forwarding them verbatim and failing with a 400 (#5125)
- **Headroom**: compress only text leaves and copy them back into the original fields, preserving native Claude documents, tool-use ids/inputs, tool results, signed thinking, citations and cache controls (#4670)
- **DeepSeek**: send `deepseek-flash` upstream for `deepseek-v4.1-flash`, whose catalog id the API rejects (#4940)
- **Claude**: keep adaptive thinking for Haiku 5.5 and downgrade to `enabled/10000` only below major version 5 (#5183)
- **Thinking**: keep `reasoning_effort: max` for GPT-5.6 / GPT-6 served through OpenAI Compatible nodes instead of clamping it to `xhigh` (#5186)
- **Codex Image**: drive the `image_generation` tool call from `gpt-6-sol` instead of the legacy `gpt-5.6-terra` host, and add `cx/gpt-6-sol-image`; drop the `gpt-5.6-{sol,terra,luna}-image` aliases they supersede
- **Capabilities**: match `*gpt-6*image*` before the generic `gpt-6` family pattern so `gpt-6-sol-image` resolves as an image model instead of inheriting the chat caps (vision/reasoning/1.05M window) and losing `imageOutput`

# v0.5.109 (2026-10-23)

## Features
- **Combos**: add Smart Router (System One) evaluation with adaptive session stickiness (Smart Switch, Strict Lock, Per-Turn) to retain prompt cache; introduce SmartPolicyModal and System One router picker in dashboard (#4975)
- **Combos**: add search box for combo list with case-insensitive filtering by name and model IDs, filtered count, clear action, and selective bulk actions (#9b4ea9e)
- **Image & MITM**: support reference image inputs (base64 and data URIs) for Gemini and Antigravity image generation; ensure MITM directory is auto-created on startup (#4981)
- **Web Providers**: add web provider executors (`deepseek-web`, `gemini-web`, `muse-web`, `chatgpt-web`, `uc-web`, `veoaifree-web`), shared browser pool (`browserPool`), TLS impersonation via `wreq-js` for `grok-web`, lazy runtime installer for Playwright/wreq-js, and browser session cookie capture (#38a0c44)
- **Providers**: add SenseNova provider support (`sensenova-6.8-flash-lite`, U1.5 image models) with image configuration options and connection validation (#5079)
- **Ollama**: support System One decision models (`clef`, `clef-flash`) with host path normalization (#4731)
- **RTK**: support user-authored custom system prompt injected across OpenAI, Responses, Claude, Gemini, and Kiro request shapes (#8a84204)
- **STT**: add Codex OAuth transcription provider (`cx/transcribe`), reusing existing Codex OAuth chat connections with 24 kHz PCM16 WAV conversion and bounded private temp files (#5074)

## Fixes
- **CodeBuddy**: send the plugin's request/conversation id headers (`X-Request-ID`, `X-Conversation-ID`, `X-Conversation-Request-ID`, `X-Conversation-Message-ID`) on CN and intl chat requests — without them the gateway's channel check rejects every call with `400 / 11128 "request illegal"`
- **CodeBuddy**: align the `#5024` backoff tests with the current request-scoped contract — `checkFallbackError` reports `requestScoped: true` for unclassified 4xx, and a combo now advances past a malformed CodeBuddy body instead of stopping on the first member
- **Combos**: advance past request-scoped 4xx rejections (validation, unsupported parameter, context overflow) instead of terminating combo (#5057)
- **Combos**: fall through to next member when streaming response returns HTTP 200 but produces zero content frames (#ca7b540)
- **Combos**: try next model when provider returns HTTP 400 for insufficient credits or balance too low (#4713)
- **Antigravity**: dynamically resolve unadorned models to tiered variants from client `reasoning_effort` (#82aeb90)
- **Antigravity**: update User-Agent to `hub/2.24.0` resolving HTTP 404 on Gemini 4 Argon; add `gemini-4-argon-medium` and `gemini-4-argon-low` tiers, including them in quota tracking (#4816)
- **OpenCode**: send `reasoning_effort` instead of `thinking` object for `glm-5.3-flash-free` to prevent upstream 400 rejection (#32c5f30)
- **OpenCode Free**: honor `low|high|max` reasoning efforts for `oc/deepseek-v4.1-flash-free` instead of collapsing `low` to `high` (#313559f)
- **OpenCode Free**: full reasoning support for `oc/mimo-v2.6-flash-free` across plain OpenAI `reasoning_effort` enum and SSE aggregation / translators (#b833128)
- **Transports**: allow transports to declare thinking format; nest `reasoning:{effort,summary}` for OpenCode Go and Muse on `/responses` routes (#3014)
- **Streaming**: synthesize missing `id` on streamed tool-call fragments so strict OpenAI clients do not abort (#4992)
- **Streaming**: restore original caller tool names on OpenAI passthrough path when renamed by OpenCode fingerprinting (#4986, #4994)
- **DB**: strip NUL bytes from bound strings across all SQLite drivers to prevent write errors or truncation on raw binary values (#5055, #4917)
- **Usage**: support `/api/balance` for Ollama Cloud quota tracking (session 5h, weekly 7d resets, allowance/credits) (#5026)
- **CommandCode**: resolve short plan IDs (`go`, `individual-go-v1`) with 10-credit cap, colored percentages, and dedicated `/alpha/whoami` connection probe (#4a76b8d)
- **CodeBuddy**: back off and advance combo on international connection errors (HTTP 400 "request illegal" / "conversation id missing") (#5024)
- **Codex**: skip ChatGPT Free accounts for image generation and use Go-compatible `gpt-5.6-terra` main model (#b08f12d)
- **Qoder**: treat 10605 queue capacity signals as transient rather than billing blocks; add static model config for Sonus/Cantus; restore `PROVIDER_CAPABILITIES` table (#2720cd2)
- **Capabilities**: advertise 500k context window for Grok 4.7 matching upstream limit (#b065531)
- **GitHub**: refresh Copilot fallback model catalog with current models and set default fallback to `gpt-5-mini` (#dbdbb64)
- **OpenAI**: strip and rename `max_tokens` to `max_completion_tokens` to prevent 400 rejections on modern models (#7c42d8f)
- **Kiro**: normalize Anthropic model IDs and snapshot dates to Kiro-accepted upstream aliases; fix MiniMax casing to `minimax-m2.5` (#3ce2b82)
- **Headroom**: compress native Gemini, Antigravity, and Responses tool output text (#4070)
- **Headroom**: support native CommandCode requests stored under `params.messages` (#4552)
- **Security**: bump `undici` to 7.30.1 and bind Headroom port to `127.0.0.1` in docker-compose.yml (#08ef047)
- **Docker**: pin `node:22.23.4-alpine` and `.nvmrc` to address October 2026 security CVEs (CVE-2026-111497) (#32a064e)
- **Dependencies**: upgrade Monaco editor to 0.57.0 (DOMPurify 3.4.15) and pin CDN loader copy (#5883110)
- **Dashboard**: clarify API Key Created modal guidance that keys can be viewed or copied later from the list (#a3ca2f9)
- **Media Providers**: keep connection card for OAuth providers with API-key media lanes (#00dd3df)
- **Search**: reset regex state between model matches in search filters (#5853a88)
- **Pi Settings**: declare `existingProvider` before use in POST handler to prevent ReferenceError 500 (#342ecb0)
- **Tests**: triage master test suite (GLM-5.2 effort, gpt-6.1-sol codex capabilities, image SSRF mocks, refresh known-fails) (#b6a9ca4)

# v0.5.104 (2026-10-15)

## Features
- **Gemini**: add Gemini 4 Argon (`gemini`/`vertex`, plus a `high` tier on Antigravity) — non-dismissible gemini-level thinking, 1M context, Vertex defaults to `global` location
- **Usage**: Cursor IDE quota via DashboardService (spend + request buckets) (#4689)
- **Cursor**: resolve Auto (Server Picks) to the account's default agent model (#4692)
- **Quota**: anchored auto-ping schedule at fixed local times with timezone/DST support and schedule modal (#4848); unify mode selection into a 3-way toggle, default timezone to local, bring schedule config to the quota page
- **Providers**: add Nous Research OAuth + free-tier provider
- **UI**: model picker regex/negation search, Select/Deselect All, provider filtering, and per-provider wildcards

## Fixes
- **Streaming**: fill a missing `id` on streamed tool-call fragments so strict OpenAI-compatible clients stop aborting the turn with "Expected 'id' to be a string" (#4992)
- **OpenCode**: restore the caller's tool name on the openai→openai passthrough path, so a fingerprint-renamed tool (`read` → `read_client`) no longer reaches the client as a tool it never declared (#4986, #4994)
- **Nous**: add missing attribution tags to API-key requests through compatible Chat Completions connections, preserving caller tags and identities (#4745)
- **Cursor**: recover long sessions from empty AgentService turns (#4690); hold strictProxy on the AgentService h2 path (#4696)
- **OpenCode**: encode inverted timestamp in translated session IDs so non-OpenCode clients pass Zen free-tier checks (#4780); inject `reasoning_content` placeholder for Zen multi-turn chats (#4805); move free tier to `/inference/v1` with the v2 client fingerprint (#4842)
- **OpenCode Zen**: use attested free-tier identity for `-free` models on keyed lane (#4784)
- **OpenCode Go**: route `claude-haiku-5-5` to `/messages` with adaptive thinking (#4727); drop `response_format` for the deepseek family (relay rejects with a bare 400)
- **Capabilities**: add missing OpenCode Free reasoning entries (space-bunny & co) so `reasoning_effort` stops being silently stripped; advertise PDF input for current Claude models (#4761)
- **Combos**: fallback when a model returns HTTP 200 with zero usable content (#4750)
- **Qoder**: surface add-on (free-credit promo) quota in the quota tracker (#4758)
- **Translator**: return Claude messages for forced SSE JSON responses (#4789)
- **Vertex**: honor API-key project/location for Gemini 4 Argon (#4821)
- **GitHub**: route Copilot embeddings to `api.githubcopilot.com` (#4793)
- **Codex**: drop retired gpt-5.5 from registry, image, and auto-ping; CLI preset default to `gpt-6.1-sol`
- **Gemini**: drop sampling params and order functionResponse-last for Gemini 4 (#4802)
- **Models**: expose no-auth free providers in `/v1/models`; prune custom models on node deletion
- **Usage**: token fallback for `input_tokens` rows in 24h/today stats; stable key masking
- **Dashboard**: unclip proxy dropdown and tooltips via body portal

# v0.5.99 (2026-10-08)

## Features
- **Antigravity**: refresh model catalog with Gemini 3.8 Flash (High/Medium/Low), Gemini 3.6 Flash, and Gemini 3.1 Pro High; remove deprecated 3.5/3-flash models; update MITM default to `gemini-3.8-flash-medium`
- **Antigravity**: add Claude Sonnet 5.5 and Opus 5.5 support with reasoning effort variants, pricing, and family quota routing
- **Bedrock**: add Amazon Bedrock (`bedrock` and `bedrock-xai`) provider with static keys, AWS SSO profiles, native SigV4 signer, and shared EventStream decoder (#4157)
- **Hermes**: per-profile configuration across API, Dashboard card, and CLI menu with bulk apply, scoped reset, and auxiliary roles (#4660)
- **Hermes**: audio transcription via 9router — an "Audio STT" toggle in the card points the profile's `stt.openai.base_url` at `/v1/audio/transcriptions` with an STT-kind model picker (#4763)
- **API Keys**: per-API-key access control — restrict keys to allowed combos and models via interactive modal
- **ElevenLabs**: add Scribe speech-to-text support (#4537)
- **Proxy Pools**: add Netlify serverless relay proxy pool with digest-deploy API and dashboard management modal
- **Providers**: add MiniMax Code (`mcode`) credits provider
- **System One**: support Cloudflare AI `clef-flash` endpoint
- **Codebuddy CN**: sync catalog with 2026-09-30 server config
- **Dashboard**: open 9Remote sidebar item directly to website

## Fixes
- Avoid Headroom compression warnings caused by large unchanged tool schemas (#4809).
- **Dashboard**: fix mobile layouts for API Keys card (alignment, code wrap), header breadcrumbs (overflow collision), model chips (full width, break-all), and Claude CLI settings
- **Gemini**: do not treat properties map as schema node when tool parameter is named `properties` (#4620); rename `$ref` keys in `functionResponse` payloads
- **Translator**: uniquify duplicate `tool_call_ids` for Gemini (#4532)
- **Capabilities**: mark GLM-5.3 as unable to disable thinking (#4656); correct GLM-5.2/5.3 context window to 1M (#4544)
- **Combos**: show compatible node models in picker without an active connection (#4659)
- **CLI**: take `connect` models from server; add `show`, `--save`, Pi and Oh My Pi; store full model IDs in TUI combos
- **Kimi**: route Responses clients to Kimi Code `/responses` endpoint
- **Cursor**: forward reasoning effort to AgentService Run; reject empty turns without successful stop
- **Codex**: preserve explicit tool strict flags; track exact image token usage
- **Ollama**: report `prompt_eval_cached_count` as cached tokens in usage tracking
- **Muse**: route Responses-only models to declared transport and nest reasoning effort
- **TTS**: accept server model and voice in self-hosted example

# v0.5.95 (2026-10-01)

## Features
- **Hermes**: sync the auxiliary role picker with Hermes 0.21.5 (`hermes_cli/config_defaults.py`) — add TTS Audio Tags, Triage Specifier, Kanban Decomposer, Profile Describer, Review and Goal Judge; drop Web Extract, which stopped calling an LLM
- **CLI**: Hermes profile selection in the settings menu — per-profile status header, Quick Setup and Reset scoped to the picked profile, plus "Apply to All Profiles"
- **Dashboard**: per-profile Hermes config — profile selector with status dots and run command, Apply/Reset scoped to the selected profile, per-profile Manual Config paths, and an "Apply to All Profiles" action
- **Hermes**: profile-aware settings API — target a profile with `?profile=`/body, list them via `GET /api/cli-tools/hermes-profiles`, and apply endpoint + API key to every profile in one call (`applyToAll`)
- **Providers**: add Meta Muse provider with OAuth login and model catalog; add v1m System One provider
- **GLM**: add Z.ai OAuth login to GLM Coding (dual-auth)
- **Codex**: add GPT-6.1 Sol; expose 1M context variants for GPT-6 and GPT-5.6; add gpt-daybreak/reserve models and route bare `gpt-5.x`/`gpt-6.x` slugs to codex
- **Claude**: add Claude Sonnet 5.5 (plus `claude-opus-5.5` models in the Kiro registry)
- **CLI**: add `connect` command for remote 9Router servers
- **Providers**: per-provider custom header overrides from the registry
- **Agnes**: seed the 2.5/3.0 model ids in the registry
- **Usage**: sync `?provider=` URL param with provider filter for bookmarkable deep links (#4395)
- **Dashboard**: drop NEW badges in sidebar, mark 9Remote as HOT

## Fixes
- **Hermes**: stop breaking the config write when an earlier save left the `model: ""` sentinel behind (duplicate-key handling in `config.yaml`)
- **Claude**: preserve intentional prefill from non-messages[] source formats; keep a trailing user turn so cleanup never yields assistant prefill
- **Claude**: cache a tool loop's final tool results with the 4th breakpoint
- **Claude**: resolve Sonnet 5.x to adaptive thinking so no forged thinking placeholders are sent; inject unsigned thinking placeholders for opencode-go DeepSeek `/messages` (#4436)
- **Thinking**: add `xhigh` to claude-adaptive thinking levels
- **Claude**: keep a user turn whose only block is `container_upload`
- **Capabilities**: publish real GPT-6/GPT-5.4+ context windows and combo token limits
- **Responses**: wait for real usage before emitting `response.completed`, bounded by a 3s watchdog
- **Codex**: stop refresh-token reuse that logs accounts out on auto-ping; preserve hosted web search on GPT-6 Sol/Luna; remove ghost models
- **Grok CLI**: send Grok CLI 1.0.44 so proxy stops returning HTTP 426
- **Proxy**: auto-fallback to insecure TLS on self-signed cert errors; hold strictProxy when no proxy resolves
- **Translator**: strip `errorMessage` and other non-standard schema keywords from Gemini tool schemas; dedupe same-name tools for DeepSeek models (#3333)
- **Codebuddy**: parse the 6004 rate limit error and extract `resetsAtMs`; forward `recurring` for codebuddy-intl quota packs (#4422)
- **CLI Tools**: replace `sk_9router` placeholder with first active dashboard API key
- **Dashboard**: exclude hidden providers from usage stats provider list
- **Capabilities**: add deepseek-v4-1-flash vision alias; add zed to live catalog providers
