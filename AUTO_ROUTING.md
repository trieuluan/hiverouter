# Auto Routing

Connect at least one provider, open **Dashboard → Auto Routing**, review the
catalog, then select **Enable Auto**. Auto starts off. An explicit provider
model and an existing combo continue to work without enabling it. Existing
combo names and model aliases take precedence over Auto.

Use `auto/balanced` for a first chat request. Restricted keys must allow both
the policy ID and the resolved model. The dashboard previews a simple text
request under the dashboard's own identity. The result can change with the
client key, session, context size and tools.

| Model | Selection |
| --- | --- |
| `auto/balanced` or `auto` | Balance response time, errors, cost and verified results |
| `auto/fast` | Increase the weight of response time |
| `auto/economy` | Increase the weight of known prices |
| `auto/best` | Increase the weight of verified quality |
| `auto/free` | Require zero rates and a recognized free model |
| `auto/local` | Restrict to the default local Ollama configuration and exclude cloud models |

The optional price ceiling is the sum of published input and output rates
for one million tokens each. An unknown rate fails this filter. The ceiling
does not limit total spend. Empty eligible pools return HTTP 503. Transient
errors allow up to three candidates before output. A tool continuation uses
one candidate. Session preferences expire after 30 minutes in memory.

## Independent learning

With recording enabled, SQLite keeps up to 10,000 Auto attempt rows. Ranking
uses up to 2,000 recent attempts per API key identity with a one-day half-life.
Keyless traffic shares a bucket. Recorded response time includes initial stream
inspection. Transport success alone leaves task quality unknown. Turning off
recording stops new samples and feedback. Existing samples can still affect
ranking. Disable Auto to stop using these policies.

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
fields. No prompts, code, logs or task descriptions are needed.

## Optional backup combo

Use `auto/balanced~coder` to request Auto first and the existing `coder` combo
only if no model qualifies before the first attempt. The part after `~` is a
combo name of 1–64 ASCII letters, digits, underscores or hyphens. The router
resolves the current combo members and applies its configured strategy.
The response header `x-hiverouter-fallback` names the combo when used.
Both the policy and combo must be authorized. A missing or unauthorized
backup leaves the original empty-pool error intact.

Check `combo_fallback` on each Auto entry from `/v1/models`. A price cap,
Local and Free prevent using an unconstrained combo. The router also skips
fallback for 1M-marked requests, tool results, response continuations and
aborted requests. Disabling Auto disables these routes. Plain combos are
unchanged. HiveDeck remembers the previous combo for each role independently.
