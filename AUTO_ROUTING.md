# Auto Routing

Connect at least one provider, open **Dashboard → Auto Routing**, review the
catalog, then select **Enable Auto**. Auto starts off. An explicit provider
model and an existing combo continue to work without enabling it. Existing
combo names and model aliases take precedence over Auto.

Under **Auto model pool → Edit selection**, choose all eligible models (the
default for existing installations) or a custom selection. Checking a provider
includes future models. Checking individual models creates a fixed list.
Save the selection to apply it to subsequent requests across Auto policies,
including HiveDeck and Auto backup combos. Direct model and combo calls are
unchanged. A session keeps its choice while eligible and its pin is active.

The dashboard availability filter is a general preview. Each request checks
key permissions, model locks, budget, context, media, tool history, and known
limitations on roles, effort and thinking. Unknown role and effort support can
still result in an upstream refusal. A structured unsupported-feature denial
before generation is remembered in memory for 30 minutes for that endpoint
and feature. No prompt or tool payload is retained by this cache.

Use `auto/balanced` for a first chat request. Restricted keys must allow both
the policy ID and the resolved model. The dashboard previews a simple text
request under the dashboard's own identity. The result can change with the
client key, session, context size and tools.

| Model | Selection |
| --- | --- |
| `auto/balanced` or `auto` | Balance response time, errors, cost and verified results |
| `auto/fast` | Increase the weight of response time |
| `auto/economy` | Increase the weight of known prices |
| `auto/best` | Rank by estimated quality and verified results, without exploration |
| `auto/free` | Require zero rates and a recognized free model |
| `auto/local` | Restrict to the default local Ollama configuration and exclude cloud models |

The optional price ceiling is the sum of published input and output rates
for one million tokens each. An unknown rate fails this filter. The ceiling
does not limit total spend. Auto tries up to three distinct eligible models before
output on HTTP 429, 502, 503, 504 or a connection failure. A recorded
transport failure puts that model on cooldown for 60 seconds for the same
client. A pending tool invocation or a provider-managed continuation uses
one candidate. A completed client tool result may be forwarded again only
after a verified pre-generation budget, rate, credit or feature refusal. For credit denials a retry veto prevents another request to the
same target. Auto can still switch targets. Pending parallel calls and
provider-managed state never use this exception. An ordinary 429 is not proof
of a pre-generation rejection.

An exhausted account/model pair is excluded from Auto independently of
learning. Another eligible account can keep the model available. The exclusion
lasts until the provider reset, a fresh positive balance for that exact model,
or a successful direct invocation on that account. No paid background inference
is needed. The Auto decision view records the failure and next target.
Consumers can read the reason code in `x-hiverouter-fallback-reason`.

The
router can reduce the output once per attempted model, respecting minimums,
reasoning budgets, cancellation and provider retry controls. A backup must also pass the Auto eligibility checks. A new user message after previous tool turns can switch
models. Once text or a tool call starts streaming, Auto never retries. Session preferences expire after 30 minutes in memory.

## Independent learning

With recording enabled, SQLite keeps up to 10,000 Auto attempt rows. Ranking
uses up to 2,000 recent attempts per API key identity with a one-day half-life.
Within each key, Captain, Crew and unlabelled traffic learn separately.
The dashboard initially combines the latest 2,000 attempts across all keys,
including keyless calls. Select a key and role to preview their history.
Samples count calls across tasks. Verified quality follows the selected task.
API clients supplying credentials can only read their own history.
Keyless traffic shares a bucket. Recorded response time includes initial stream
inspection. Transport success alone leaves task quality unknown. Turning off
recording stops new samples and feedback. Existing samples can still affect
ranking. Disable Auto to stop using these policies.

## Exploration and exploitation

With recording enabled, Auto first establishes a baseline per API key and task
type. On a fresh task the initial exploration rate defaults to 20%. One quarter
of those draws is reserved for unseen alternatives when available. The rest
use ranking plus a confidence bonus that decreases with visits and verified
results. Unseen candidates can also win this comparison. The effective rate is
the initial rate divided by the square root of (1 + leader evidence / 4).
Set both percentages in Auto Routing or turn exploration off. A preview
shows the deterministic order and never sends a probe.

All candidates must pass normal filters and be close in prior capability.
Existing pins, chat history and tool continuations skip exploration. The
response header `x-hiverouter-selection` identifies exploit, explore, discover,
recheck, pinned or failover. A model with at least three weighted outcomes,
a pass rate below 30% and a recent failed check cools down for one hour on
new tasks. Transport success alone does not count as a verified result.

## Optional HiveDeck feedback

Enable recording and **Accept verified feedback from keys**. Use a dedicated
active key for the loopback client. Configure HIVEDECK_ROUTER_API_KEY in the
HiveDeck server environment, enable project recording and sharing, then select
an advertised Auto policy. The key must be authorized for its candidate models.

GET /api/routing/capabilities reports enabled policies and feedback availability.
POST /api/routing/feedback/v1 accepts a structured result for a successful
request made with the same key within seven days. Use the response header
x-hiverouter-request-id, one stable event UUID and increasing integer revisions.
A verdict of unknown withdraws the quality signal. The endpoint rejects extra
fields. HiveDeck attributes a verified execution once, using the first Auto
receipt when all successful inference turns identify the same model and port.
HiveDeck supplies the x-hiverouter-role header and the matching optional role
field in feedback. A completed Captain turn sends an unknown verdict until
a validated review acceptance exists. Reopening withdraws that signal.
Mixed or unattributable executions are skipped. No prompts, code, logs or task descriptions are needed.

## Optional backup combo

Use `auto/balanced~coder` to request Auto first and the existing `coder` combo
if safe attempts fail and eligible untried members remain. The part after `~` is a
combo name of 1–64 ASCII letters, digits, underscores or hyphens. The router
resolves the current combo members and applies its configured strategy.
The response header `x-hiverouter-fallback` names the combo when used.
Both the policy and combo must be authorized. A missing or unauthorized
backup preserves the last upstream error, or HTTP 422 for an empty pool.
The combo skips endpoints already tried by Auto on this request.

Check `combo_fallback` on each Auto entry from `/v1/models`. A price cap,
Local and Free prevent using an unconstrained combo. The router also skips
fallback for 1M-marked requests, pending tool calls, provider-managed response continuations and
aborted requests. Disabling Auto disables these routes. Plain combos are
unchanged. HiveDeck remembers the previous combo for each role independently.

## Cold start and ranking explanations

Use the preview task selector to inspect general, coding, planning, review or
reasoning scores. The selector only affects the preview. Live requests infer
a category locally from the latest user turn and reasoning options. Only
the category is added to attempt records. Old records count as general.
Latency, cooldown and errors are shared across tasks within the same client.

The neutral estimate is 50%. Numeric generations within the same provider,
family and variant shift it by at most 3 percentage points either way.
Reasoning and tool capabilities can add 3 and 2 points for relevant tasks.
A matching [Aider Polyglot](https://github.com/Aider-AI/aider/blob/main/aider/website/_data/polyglot_leaderboard.yml)
coding score adjusts it by up to 15 points. The background catalog sync downloads
the public leaderboard and averages exact-ID two-attempt results on 225 exercises.
It sends no local IDs or requests. Set MODEL_CATALOG_SYNC=off to stop updates.
Missing data contributes no bonus or penalty. The last successful snapshot
is kept in auto-aider.json in the data directory.

The estimate carries the weight of four verified outcomes. Recent verified
results for that task gradually take precedence. The quality field stays
empty until a verdict exists. Expand Why in any eligible row to inspect
the score components. Best resolves ties by verified evidence, benchmark
availability, reliability and model ID. Other policies break ties by price
and model ID. With learning enabled, the dashboard shows the last decision
for each policy, including the task, attempts, top candidates, exclusions
and backup outcome. Each key retains one snapshot per policy, without prompts.

## Local task benchmarks

Run `PORT=<local-port> node scripts/benchmark-auto.mjs <provider/model> ...`
from the checkout. Set HIVEROUTER_API_KEY through the environment when
needed. Each explicit model receives one potentially billable request with
15 synthetic questions. The five groups cover coding, review, planning,
reasoning and general knowledge. These small probes are indicative only.
Truncated responses are discarded. BENCHMARK_MAX_TOKENS controls the cap.

The router reads auto-benchmarks.json from DATA_DIR on each ranking.
Each task maps exact model IDs to scores from zero to one, or objects with
score and source. Local entries override matching catalog IDs. A general
measurement is used when the task has none. With no measurements the
router uses capability and family estimates. Probes never count as user
verdicts and do not run during normal requests.
