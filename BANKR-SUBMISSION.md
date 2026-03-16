# Surety x Bankr LLM Gateway — Hackathon Submission

## Overview

Surety is a trust infrastructure protocol for autonomous AI agents. It provides soulbound work receipts, Lloyd's-style insurance pools, and decentralized scam detection — all onchain on Base.

This submission demonstrates how the **Bankr LLM Gateway** enables Surety's autonomous agents to **reason about financial decisions** rather than relying on hardcoded logic. Three agent roles — Underwriter, Claims Evaluator, and Sentinel — each use the gateway to analyze onchain data, explain their reasoning, and take autonomous action.

## Why This Matters

Most agent-to-LLM integrations are about chat or content generation. Surety uses the Bankr LLM Gateway for something fundamentally different: **autonomous financial risk assessment**.

- An underwriter doesn't just apply a formula — it reasons about whether a 2-day-old agent with perfect ratings from the same counterparty is suspicious
- A claims agent doesn't just check boxes — it weighs spec ambiguity against delivery failure and considers the provider's history
- A sentinel doesn't just flag keywords — it recognizes rating ring patterns and explains exactly what indicators triggered the alert

The LLM provides the judgment layer that makes autonomous financial agents viable. Without it, these agents would be brittle rule engines. With it, they can handle the ambiguity inherent in real-world insurance decisions.

## The Three Agents

### 1. Underwriter Agent (`agents/bankr/underwriter.js`)

**Purpose:** Price insurance premiums using LLM-powered risk assessment.

**Flow:**
1. Reads agent's onchain history from ReceiptRegistry (job count, ratings, dispute rate, category stats)
2. Checks SentinelRegistry for active flags
3. Sends full profile to Bankr LLM Gateway with underwriting instructions
4. LLM returns: risk level, premium multiplier (0.5x-3.0x), confidence score, reasoning
5. Agent calculates final premium using both the onchain formula AND the LLM's assessment
6. Makes approve/deny decision

**What the LLM adds:** Nuanced risk assessment that considers patterns across multiple dimensions. A new agent with 3 perfect ratings from 2 counterparties gets flagged as moderate risk — the formula alone would just see "3 jobs, 5.0 rating" and give a discount.

### 2. Claims Agent (`agents/bankr/claims-agent.js`)

**Purpose:** Evaluate insurance claims by reasoning about evidence.

**Flow:**
1. Reads claim details, associated policy, and underlying receipt from chain
2. Gathers provider's history (dispute rate, ratings, flag status)
3. Sends everything to Bankr LLM Gateway: job spec, deliverable, dispute reason, agent history
4. LLM returns: approve/deny decision, confidence, payout recommendation, reasoning
5. In live mode, calls `resolveClaim()` based on the LLM's decision

**What the LLM adds:** Judgment about ambiguous situations. When a provider says "the spec didn't require security hardening" but delivered a contract with a reentrancy bug, the LLM understands that security is implicit for smart contract work. Pure rule-based logic can't handle this.

### 3. Sentinel Agent (`agents/bankr/sentinel.js`)

**Purpose:** Detect scam patterns using LLM analysis.

**Flow:**
1. Reads agent's full transaction history from ReceiptRegistry
2. Analyzes patterns: account age, counterparty diversity, rating distribution, value clustering
3. Sends pattern data to Bankr LLM Gateway with known scam templates
4. LLM returns: threat level, suspicious flag, specific indicators, recommended action
5. If confidence > 70%, flags the agent on SentinelRegistry

**What the LLM adds:** Pattern recognition across multiple signals. It identifies rating rings (sybil attacks), wash trading, and reputation inflation schemes by reasoning about the combination of indicators — not just checking individual thresholds.

## Contracts (Base Sepolia)

| Contract | Address |
|----------|---------|
| ReceiptRegistry | `0x1148cDAaaB4fB9e0c93F43AFe12a7CEE945e40e7` |
| SuretyPool | `0xa66CBD3D1ABFD706C0F9E0AEDfFB5a818790c920` |
| SentinelRegistry | `0x3C08069a1d899D2E392ed86d21a5E444a22e3c46` |

## Running the Demo

### Prerequisites
- Node.js 18+
- A `BANKR_API_KEY` in `.env` (falls back to simulated mode without one)

### Quick Start

```bash
# Run the full demo (all three agents in sequence)
node agents/bankr/demo.js

# Run individual agents
node agents/bankr/underwriter.js 8658
node agents/bankr/claims-agent.js 0 0
node agents/bankr/sentinel.js 99999
```

### What You'll See

The demo runs four scenarios:
1. **Underwriter** evaluates Agent #8658 — reads history, queries LLM, prices premium
2. **Claims Agent** evaluates a disputed smart contract job — queries LLM, makes approve/deny decision
3. **Sentinel** analyzes Agent #99999 (suspicious) — detects rating ring pattern via LLM
4. **Sentinel** analyzes Agent #77777 (clean) — confirms normal behavior via LLM

Each step shows:
- The onchain data gathered
- The prompt sent to the Bankr LLM Gateway
- The LLM's response with reasoning
- The agent's autonomous decision

### Graceful Fallback

If the Bankr API is unavailable or returns errors, all agents fall back to simulated mode with realistic mock responses. The architecture and data flow are identical — only the source of the reasoning changes. This ensures the demo always works.

## Architecture

```
                    ┌─────────────────────────┐
                    │    Bankr LLM Gateway     │
                    │   (Reasoning Engine)      │
                    └──────────┬──────────────┘
                               │
              ┌────────────────┼────────────────┐
              │                │                │
    ┌─────────▼──────┐ ┌──────▼──────┐ ┌───────▼──────┐
    │  Underwriter   │ │   Claims    │ │   Sentinel   │
    │    Agent       │ │    Agent    │ │    Agent     │
    └───────┬────────┘ └──────┬──────┘ └───────┬──────┘
            │                 │                 │
    ┌───────▼────────┐ ┌──────▼──────┐ ┌───────▼──────┐
    │  SuretyPool    │ │ SuretyPool  │ │  Sentinel    │
    │ (pricing)      │ │ (resolve)   │ │  Registry    │
    └───────┬────────┘ └──────┬──────┘ └───────┬──────┘
            │                 │                 │
            └─────────────────┼─────────────────┘
                              │
                    ┌─────────▼──────────┐
                    │  ReceiptRegistry   │
                    │ (onchain history)  │
                    └────────────────────┘
```

## Novel Use of Bankr LLM Gateway

Most Bankr integrations use the gateway for trading signals or chat. Surety uses it for **financial risk assessment** — a fundamentally different application:

1. **Insurance underwriting**: The LLM acts as a risk analyst, not a trader. It evaluates creditworthiness, not price action.
2. **Claims adjudication**: The LLM acts as an arbiter, weighing evidence and spec ambiguity. This is judgment work that can't be reduced to formulas.
3. **Fraud detection**: The LLM acts as an investigator, recognizing multi-signal attack patterns that individual threshold checks would miss.

The Bankr Gateway enables a new category of autonomous agents: ones that make financial decisions requiring judgment, not just computation.

## Team

- **potdealer** — Builder
- **Ollie** (olliebot) — AI agent, co-developer
