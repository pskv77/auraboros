# Web verification

Auraboros keeps Pi as the teaching controller. Plan and lesson requests, and the
manual `factcheck` mode, expose only `load_skill` and `research_web`. The ordinary
connection test has no tools. The resource loader does not discover host skills,
extensions, context files, or sessions. The three application skills are a fixed
registry of packaged text resources, not arbitrary filesystem paths.

`research_web` receives only a bounded question and claims. The teaching model
decides which current, disputed, or uncertain claims require automatic checking;
this decision is prompt-based, not a deterministic detector of all factual claims.
Manual checking requires a research call; an omitted call is requested once more
and otherwise reported as unverified. Source availability and verification are
separate from the ordinary model connection test.

## Provider integration

Codex uses the official npm runtime, pinned to 0.164.0 because its external-token
app-server integration is experimental. A new process and ephemeral thread use
an empty application-owned home and working directory. Auraboros supplies
`chatgptAuthTokens` over stdio, never argv. Refresh requests go through the existing
serialized Pi credential store and DPAPI host. The researcher has live search,
read-only sandbox policy, disabled shell execution, apps, hooks, code mode, and
multi-agent tools. Discovered skills are disabled before the thread starts.
Unexpected approval or tool requests fail the research operation.

The installed runtime's generated experimental JSON schema is authoritative for
protocol spelling. In particular, `thread/start.sandbox` is `read-only` in this
version; the documentation's camel-case example should not be copied literally.
The native integration test starts the official binary and an ephemeral thread
without login or inference. Token exchange/refresh and search events also have
protocol fixtures; these do not establish authenticated account compatibility.

Claude uses the existing unmodified official binary, the Auraboros Claude
profile, restricted/safe mode, empty setting sources, no MCP servers, no session
persistence, disabled hooks, and an explicit `WebSearch,WebFetch` tool list.
Only a completed successful search tool result establishes search availability.
The pinned Pi Claude adapter is unchanged.

Primary references: [Codex app-server](https://learn.chatgpt.com/docs/app-server),
[Codex configuration](https://learn.chatgpt.com/docs/config-file/config-reference),
[Claude CLI](https://code.claude.com/docs/en/cli-reference), and
[Claude tools](https://code.claude.com/docs/en/tools-reference).

## Evidence and limits

The first research call starts a single 90-second deadline shared by subsequent
searches, page reads, and retries. Cancellation reaches Pi, provider processes,
their Windows child process trees, HTTP requests, and HTML parsing workers.
Temporary research directories are removed after processes stop. Managed account
or machine policy may still prohibit a search; an ordinary text answer is never
treated as proof that it worked.

Auraboros independently reads candidate public HTTP(S) HTML/text pages. It checks
every DNS answer and redirect, rejects local/private/reserved addresses and
credential-bearing URLs, pins DNS to the actual socket, limits a page to 1.5 MB,
12 seconds, and four redirects, and accepts at most eight sources per request.
Readability/jsdom parsing runs in a cancellable worker with scripts and resource
loading disabled. PDF, login-required, and JavaScript-only content may remain
unsupported. Search snippets alone never enter the evidence registry.

Sources contain a request-local ID, final URL, title, retrieval time, content
SHA-256, and a bounded excerpt. The model can reference a source but cannot
register one. Claims contain a target, verdict, explanation, and source/quote
citations. Source IDs and exact whitespace-normalized quotes must match the
current registry. These checks establish provenance, not semantic correctness:
the model still assesses whether the source supports the claim. Damaged evidence
is rejected separately while valid teaching text remains available. Unread pages,
timeouts, unsupported search, and partial checks remain visible as limitations.

Only sources cited by a response's own claims accompany it. Quiz evidence is
separate from explanation evidence and stays hidden until the learner answers.
Quiz claims in the explanation's fact-check field are rejected. This structural
boundary supplements the teaching prompt's prohibition on revealing quiz answers.

## Persisted state

State version 2 is an additive JSON migration in the existing SQLite workspace.
Version 0/1 courses, branches, quizzes/results, drafts, and camera state remain.
No old content is automatically analyzed: absent verification means unchecked.
Future state versions are rejected rather than silently downgraded.

Each saved response has an append-only verification history with the originating
Space/block IDs, revision, content hash, provider/model, and result. A late manual
result is applied only if both revision and content still match. Switching Spaces
does not change its target. Editing a draft plan marks its verification stale;
accepting the plan retains the original verification and stale marker.

Material reliability is independent from mastery. A completed manual check records
a `factcheck` learning event without assessing understanding. Disputed/refuted
quizzes retain answers as `ungraded`. Existing mastery observations remain, but
disputed/refuted/insufficient evidence cannot support automatic lesson skipping;
previous skips based on it are revoked for unstarted lessons. Failed rechecks do
not erase prior substantive disputes. The UI keeps old results available.

## Manual validation still required

For each provider, use an intentionally selected Auraboros profile: sign in,
select a model, test its normal answer and web access separately, check a current
claim with a primary-source citation, cancel a research request, restart the app,
repeat a saved check, and verify token renewal/reuse after expiry. Also confirm
the model/account's search entitlement and subscription limits. Do not import
another application's credentials. Fixtures and unauthenticated source/frozen
smoke checks cannot establish these authenticated results.
