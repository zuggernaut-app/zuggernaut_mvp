# Model practice — token and model roster

**Authoring date:** 20 November 2026  
**Purpose:** Personal reference for choosing models, effort, and review triggers. **Do not attach this file to agent or chat prompts** — it would add tokens to every call. Update prices and seats when Cursor’s pricing page changes.

**Modest turn** (for sticker math): 100k input + 10k output. Real bills are higher when the full conversation is re-sent; **cache read** dominates cost on long threads.

**Canonical pricing:** [Cursor — Models & Pricing](https://cursor.com/docs/models-and-pricing) (snapshot used: 20 Nov 2026).

---

## Price book

### Included-pool models (Grok, Composer)

Draw from the weekly included pool. Rates below apply **beyond** the pool. **Fast off** on all roster seats.

| Model | Input / M | Cache read / M | Output / M | Modest turn* |
| --- | --- | --- | --- | --- |
| Grok 4.7 | $2 | $0.50 | $6 | ~$0.26 |
| Grok 4.7 Fast | $4 | $1 | $12 | ~$0.52 |
| Composer 2.5 | $0.50 | $0.20 | $2.50 | ~$0.08 |
| Composer 2.5 Fast | $3 | $0.50 | $15 | ~$0.45 |

*1M cache read costs: Grok 4.7 $0.50, Grok Fast $1, Composer $0.20.

### Active paid seats (third-party)

Billed at API list price from prepaid credit (Premium+). **Fast off.**

| Model | Input / M | Cache write / M | Cache read / M | Output / M | Modest turn* | Role |
| --- | --- | --- | --- | --- | --- | --- |
| GPT-5.6 Terra | $2 | $2.50 | $0.20 | $12 | ~$0.32 | Review, research |
| GPT-5.6 Sol | $4 | $5 | $0.40 | $20 | ~$0.60 | Confirm Opus fix only |
| Claude Opus 5.5 | $4 | $5 | $0.20 | $20 | ~$0.60 | Escalation (propose, don’t edit) |
| Claude Sonnet 5.5 | $2 | $2.50 | $0.10 | $10 | ~$0.30 | Fallback grounding auditor |
| Claude Fable 5.2 | $8 | $10 | $0.20 | $40 | ~$1.20 | Rare product judgment |

**Sol promo:** $4 / $20 promotional **through 21 Nov 2026** — re-check price from 22 Nov before using Sol as Opus confirmer.

### Reference only (not in roster)

| Model | Input / M | Cache read / M | Output / M | Why excluded |
| --- | --- | --- | --- | --- |
| GPT-5.6 Luna | $0.20 | $0.02 | $1.20 | Strong on old patch board, weak on harder terminal bench |
| Claude Haiku 5.5 | $0.10 | $0.01 | $0.50 | No fair SWE score; ~40% vs Sonnet ~62% same agent |
| GLM 5.2 | $1.40 | $0.26 | $4.40 | 82.8% SWE at $0.71/task vs Terra 95.4% at $0.40 |
| Grok 4.6 / 4.5 | $2 | $0.50 | $6 | Superseded by 4.7 in pool |
| Claude Sonnet 5 | $2 | $0.20 | $10 | Older; Sonnet 5.5 is current fallback only |
| GPT-5.4 | $2.50 | $0.25 | $15 | 78.2% on fair SWE board |
| Gemini 4 Argon | $2 | $0.10 | $10 | Not used for product-judgment seat |
| Gemini 4 Carbon | $2 → **$4** | $0.10 → **$0.20** | $10 → **$20** | Not a seat; intro thru **30 Nov 2026** |

---

## Evidence we trusted (and what we ignored)

### Trusted — Vals SWE-bench Verified (frozen 1 Sep 2026, one harness)

Saturated board: sub‑1% gaps treated as noise.

| Model | Score | Cost / task |
| --- | --- | --- |
| Claude Opus 5 | 97.0% | $1.29 |
| GPT-5.6 Sol | 96.2% | $1.15 |
| Grok 4.6 | 95.6% | $0.78 |
| GPT-5.6 Terra | 95.4% | $0.40 |
| Claude Fable 5 | 95.0% | $2.05 |
| GPT-5.6 Luna | 93.0% | $0.04 |
| GLM 5.2 | 82.8% | $0.71 |

Grok 4.7, Opus 5.5, Sonnet 5.5, Fable 5.2, Haiku 5.5 were **not** on that run.

### Trusted — Terminal-bench 4.0 (compare only same agent)

Examples: Opus 5.5 + Claude Code 64.8%; Sonnet 5.5 + Claude Code 61.8%; Sol + Codex 37.3%; Terra + Codex 21.5%; Grok 4.7 + Grok Build 37.6% (not comparable to Claude Code rows).

### Not used to rank

- **MirrorCode** (Sol 20% vs 96.2% SWE — inconsistent across benches).
- **GPQA** for product judgment.
- **One Epoch analyst task** (Fable 5.2 vs Opus 5.5) — supports rare Fable use only.

### Usage export (14 Sep – 17 Oct 2026)

File: `usage-events-2026-11-20 (1).csv`. 1,378 requests; all Included/Free. **827** calls `grok-4.7-high-fast` (Fast on). **196** Composer. **105** requests ≥1M tokens; **38** Composer million-token calls in Oct (~123M tokens). Worst singles: ~6.8M, 5.8M, 5.1M, 4.2M tokens. Heavy days: 12 Oct (252 reqs), 13 Oct (162), 11 Oct (104).

---

## Decisions and factors

| # | Decision | Factors |
| --- | --- | --- |
| 1 | **Fast off everywhere** | Fast ≈2× cache/input on Grok; no benchmark gain; Oct log was all `high-fast` + huge cache reads |
| 2 | **Grok 4.7 medium** default; **high** for source docs, diagnosis, phase audit | Medium limits re-sent context; high only when output becomes downstream input |
| 3 | **Composer 2.5 only** for code edits | Your workflow; Composer cache cheap but volume killed pool — new chat per batch |
| 4 | **No self-review** | Grok audits implementation; Terra audits Grok/Composer when triggered; Composer never audits its own diff |
| 5 | **Terra high** = review + research (not Grok) | Different lab from Grok; fair SWE Terra ≈ top at $0.40/task; invented source on research fails silently; Grok 4.7 no fair-board row |
| 6 | **Terra on triggers only** | Avoid double review on every phase; Grok already audits; phases 5A/7/8/10, hedged/NOT READY/FOLLOWUPS, or you ask |
| 7 | **Opus 5.5 high** escalation (propose only) | After 2 Terra misses OR immediate on high-risk; same-agent bench: Opus > Sonnet, fewer tokens than Sonnet on long runs |
| 8 | **Sol medium** confirms Opus fix (not Terra) | Terra already failed twice; different lab from Opus; paste gap + fix only |
| 9 | **Fable 5.2 high** rare | ~4× Sonnet sticker; one judgment study; irreversible product calls only |
| 10 | **Sonnet 5.5** = grounding **fallback** only until Composer passes 9-mismatch audit | Proven on your audit; Composer audit not run yet — if Composer misses several → Terra medium + files; Sonnet stays fallback |
| 11 | **Drop** GLM 5.2, Grok 4.5/4.6, Sonnet 4.6, nano for roster | Weak or superseded on fair board; nano 4.9M-token call in export |
| 12 | **Git/deploy: Ask prepare → Agent execute** | Composer wrote in Ask before; exact prepared commands only after “go ahead” |
| 13 | **New chat** when context large | Million-token Composer threads = same chat re-read; review in separate chat with pasted artifact |

**High-risk (immediate Opus, no waiting for 2 Terra rounds):** idempotency, external creates, auth, tenant scoping (`businessId`), provider mutations.

---

## Workflow seat map

| Work | Model | Effort | Fast |
| --- | --- | --- | --- |
| Regular chat; apply feedback verbatim | Grok 4.7 | medium | off |
| Planning doc, impl plan, diagnosis, phase audit | Grok 4.7 | high | off |
| Research (cite source per claim) | Terra | high | off |
| Second opinion on Grok/Composer (triggered) | Terra | high | off |
| “Does this resolve it?” (narrow) | Terra | medium | off |
| Step 0 ground plan (pre-Composer) | Composer **if** passes 9-mismatch audit; else Sonnet 5.5; if Composer fails audit → Terra medium + files | default/medium | off |
| Implement approved plan / reviewed fix | Composer | default | off |
| Escalation | Opus 5.5 | high | off |
| Confirm Opus fix | Sol | medium | off |
| Apply confirmed fix | Composer | default | off |
| Expensive-to-undo product judgment | Fable 5.2 | high | off |
| Prepare git / deploy | Composer (Ask, no writes) | default | off |
| Run git / deploy | Composer (Agent, exact prepared cmds) | default | off |

### Terra triggers

- Phases **5A, 7, 8, 10**
- Grok verdict: hedged, **READY WITH FOLLOWUPS**, **NOT READY**
- You explicitly request review
- Clean **READY** on other phases → **stop at Grok** (no Terra)

---

## Maintenance checklist

When prices or models change on Cursor’s docs:

1. Update **Price book** tables.
2. Re-evaluate only seats using changed models (compare modest turn + your workload).
3. **22 Nov 2026+:** Confirm Sol price; if confirmer seat too expensive, pick cheapest **different-lab** model still in top fair-SWE cluster — **do not** move confirmation back to Terra.
4. **1 Dec 2026:** Carbon price step — no roster change unless Carbon was added as a seat (it is not).
5. When fair SWE scores appear for Grok 4.7 / Opus 5.5 / Sonnet 5.5 / Fable 5.2, revisit **that seat only**.
6. Run **9-mismatch audit on Composer**; record result → grounding seat.
7. If weekly pool exhausts early: check Composer threads **>1M tokens** and any **Fast** toggles before changing models.

---

## Revision log

| Date | Change |
| --- | --- |
| 2026-11-20 | Initial roster from usage analysis, Vals SWE (Sep 2026), Terminal-bench notes, and workflow prompts. |