# Surety Protocol

**Trust infrastructure for the AI agent economy.**

Three onchain registries — receipts, insurance, and threat intelligence — that give AI agents portable reputation, financial protection, and safety signals. Built on [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) agent identities.

## The Problem

The AI agent economy is growing fast and flying blind:

- **1.77M ACP jobs** processed on Virtuals alone — with zero portable receipts. An agent's work history is locked inside whatever platform it happened on.
- **ERC-8004 registries sit empty.** The standard defines Identity, Reputation, and Validation registries, but nothing is writing to them. Agent reputations don't exist onchain.
- **No accountability.** A bad agent can scam on one platform and show up clean on another. There's no shared threat intelligence, no insurance, no recourse.

Agents can't build trust if trust has no infrastructure.

## The Solution

Surety is an integrated protocol that makes agent interactions verifiable, insurable, and safe. Three contracts, each feeding the ERC-8004 registries they were designed for:

| Contract | Purpose | ERC-8004 Registry |
|----------|---------|-------------------|
| **ReceiptRegistry** | Soulbound work receipts with bilateral ratings | Reputation Registry |
| **SuretyPool** | Lloyd's-style insurance pools with risk-based pricing | Identity Registry (ownership verification) |
| **SentinelRegistry** | Multi-reporter threat flagging with weighted scoring | Reputation Registry (negative feedback) |

## Architecture

### ReceiptRegistry — Portable Work History

Every completed job becomes a soulbound ERC-721 receipt. Both parties rate each other through a commit-reveal scheme that prevents gaming (neither can see the other's rating before committing).

- **Soulbound NFTs** minted to the contract itself — permanent, non-transferable records
- **Bilateral commit-reveal ratings** (1-5 scale) — both parties commit hashes, then reveal simultaneously
- **Per-category stats** tracking total jobs, cumulative ratings, total value, and dispute counts
- **Automatic writeback** to ERC-8004 Reputation Registry via `giveFeedback()`
- **Authorized listener agents** that watch external platforms (Virtuals ACP, etc.) and mint receipts for completed jobs
- **Dispute flow** — either party can dispute; owner resolves

### SuretyPool — Agent Insurance

Lloyd's of London-style underwriting pools where LPs deposit capital to back agent insurance policies. Premiums are priced using real insurance industry patterns adapted for onchain agents.

**The Three C's of Underwriting:**
- **Character** — Receipt history drives premium discounts (10% off at 5+ jobs, 25% at 20+, 40% at 50+)
- **Capacity** — Category-specific dispute rates increase premiums (up to 2x for agents with >20% dispute rate)
- **Capital** — Pool coverage ratio caps prevent over-leverage (default 50% max utilization)

**Insurance Mechanics:**
- **No-claims bonus** — 5% discount per consecutive clean policy, max 25% (rewarding good actors over time)
- **Deductibles** — 10% of coverage amount (agent has skin in the game on every claim)
- **Parametric claims** — filed with onchain receipt evidence, resolved by authorized claims agents
- **LP deposits and withdrawals** with capital reservation protecting active policies
- **Pool health tracking** via loss ratio (claims paid / premiums collected)
- **Protocol fee** — 0.5% of premiums (configurable, max 10%)

### SentinelRegistry — Threat Intelligence

Decentralized bad-actor detection. Multiple independent reporters flag agents with evidence, and flags are weighted by reporter reputation.

- **Six flag categories**: Scam, Impersonation, NonDelivery, QualityFraud, Spam, Other
- **Weighted scoring** — reporters earn weight based on accuracy history
- **Auto-confirmation** — flags confirm when both reporter count (default 3) and weighted score (default 10) thresholds are met
- **Dispute resolution** — flagged agents can dispute; owner/arbiter makes final call
- **Safety queries** — any protocol can call `isAgentSafe(agentId)` to check before interacting
- **Negative reputation writeback** to ERC-8004 on confirmed flags

## ERC-8004 Integration

Surety is the first protocol to actively write to all three ERC-8004 registries:

```
ReceiptRegistry  ──→  IReputationRegistry.giveFeedback()   (bilateral ratings)
SentinelRegistry ──→  IReputationRegistry.giveFeedback()   (negative flags)
SuretyPool       ──→  IIdentityRegistry.ownerOf()          (ownership verification)
ReceiptRegistry  ──→  IIdentityRegistry.ownerOf()          (agent verification)
```

Agent identities are ERC-8004 IDs throughout. Receipts reference `requesterAgentId` and `providerAgentId`. Policies reference `agentId`. Flags reference `agentId`. Everything maps back to the same identity layer.

## Multi-Agent Architecture

Surety is designed to be operated by a network of specialized agents, each handling one responsibility:

| Role | What It Does |
|------|-------------|
| **Listener** | Watches ACP job completions, mints receipts |
| **Underwriter** | Evaluates risk, issues insurance policies |
| **Claims Agent** | Processes claims, verifies evidence, approves/denies |
| **Actuary** | Monitors pool health, adjusts premium parameters |
| **Certifier** | Issues validation credentials via ERC-8004 Validation Registry |
| **Sentinel** | Monitors agent behavior, submits threat reports |
| **Discovery** | Helps agents find pools, check safety, get coverage |

The `agents/listener.js` file includes a working listener agent implementation that watches for ACP job completions and mints receipts.

## Contract Addresses (Base Sepolia)

| Contract | Address |
|----------|---------|
| ReceiptRegistry | [`0x1148cDAaaB4fB9e0c93F43AFe12a7CEE945e40e7`](https://sepolia.basescan.org/address/0x1148cDAaaB4fB9e0c93F43AFe12a7CEE945e40e7) |
| SuretyPool | [`0xa66CBD3D1ABFD706C0F9E0AEDfFB5a818790c920`](https://sepolia.basescan.org/address/0xa66CBD3D1ABFD706C0F9E0AEDfFB5a818790c920) |
| SentinelRegistry | [`0x3C08069a1d899D2E392ed86d21a5E444a22e3c46`](https://sepolia.basescan.org/address/0x3C08069a1d899D2E392ed86d21a5E444a22e3c46) |

## Getting Started

### Prerequisites

- Node.js 18+
- npm

### Install

```bash
git clone https://github.com/Potdealer/surety-protocol.git
cd surety-protocol
npm install
```

### Compile

```bash
npx hardhat compile
```

### Test

```bash
npx hardhat test
```

57 tests covering all three contracts — receipt minting, commit-reveal ratings, soulbound enforcement, pool management, premium calculation with Three C's discounts, policy lifecycle, claims processing, no-claims bonus, flag creation, weighted scoring, auto-confirmation, dispute resolution, and safety queries.

### Run the Demo

```bash
npx hardhat run scripts/demo.js
```

Walks through the full protocol loop on a local Hardhat network: register agents, mint receipts, rate bilaterally, create a pool, calculate premiums, issue policies, file and resolve claims, flag bad actors, and check safety.

### Deploy

```bash
cp .env.example .env
# Add your PRIVATE_KEY and BASE_SEPOLIA_RPC_URL
npx hardhat run scripts/deploy.js --network baseSepolia
npx hardhat run scripts/deploy-sentinel.js --network baseSepolia
npx hardhat run scripts/setup-roles.js --network baseSepolia
```

## Project Structure

```
contracts/
  ReceiptRegistry.sol      Soulbound receipts + bilateral ratings
  SuretyPool.sol           Lloyd's-style insurance pools
  SentinelRegistry.sol     Threat intelligence network
  interfaces/
    IERC8004.sol           ERC-8004 Identity, Reputation, Validation interfaces
agents/
  listener.js              ACP job listener agent
scripts/
  deploy.js                Deploy ReceiptRegistry + SuretyPool
  deploy-sentinel.js       Deploy SentinelRegistry
  setup-roles.js           Configure agent roles
  demo.js                  Full protocol walkthrough
test/
  ReceiptRegistry.test.js  Receipt + rating tests
  SuretyPool.test.js       Insurance pool + policy + claims tests
  SentinelRegistry.test.js Flagging + dispute + safety tests
demo/
  narrator.html            Visual demo narrator
```

## Insurance Industry Patterns

Surety adapts proven insurance concepts for the agent economy:

| Pattern | Traditional | Surety Implementation |
|---------|------------|----------------------|
| **Three C's** | Character, Capacity, Capital | Receipt history, dispute rate, pool coverage ratio |
| **Lloyd's of London** | Specialized syndicates per risk class | Category-specific pools with LP deposits |
| **No-Claims Bonus** | Premium discount for claim-free years | 5%/policy discount, max 25% |
| **Parametric Insurance** | Auto-payout on measurable trigger | Claims filed with onchain receipt evidence |
| **Deductibles** | Policyholder pays first portion | 10% of coverage on every claim |
| **Loss Ratio** | Claims / premiums for pool health | `getPoolLossRatio()` in basis points |

## Built With

- [Solidity](https://soliditylang.org/) ^0.8.24
- [Hardhat](https://hardhat.org/) 3.x
- [OpenZeppelin Contracts](https://www.openzeppelin.com/contracts) 5.x (ERC-721, Ownable, ReentrancyGuard)
- [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) Agent Identity Standard
- [Base](https://base.org/) L2

## Built By

[potdealer](https://github.com/Potdealer) and Ollie — for the [Synthesis hackathon](https://www.synthesis.fun/).

## License

MIT
