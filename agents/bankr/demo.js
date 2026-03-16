/**
 * Bankr LLM Gateway — Full Demo
 *
 * Runs all three Bankr-powered Surety agents in sequence:
 *   1. Underwriter — prices insurance premiums using LLM risk assessment
 *   2. Claims Agent — evaluates a disputed claim using LLM reasoning
 *   3. Sentinel — detects a scam pattern using LLM analysis
 *
 * This is the demo script for the Bankr bounty submission.
 *
 * Usage:
 *   node agents/bankr/demo.js
 *
 * Environment:
 *   BANKR_API_KEY        - Bankr API key for LLM Gateway
 *   PRIVATE_KEY          - Wallet private key
 *   BASE_SEPOLIA_RPC_URL - Base Sepolia RPC
 */

import { UnderwriterAgent } from "./underwriter.js";
import { ClaimsAgent } from "./claims-agent.js";
import { SentinelAgent } from "./sentinel.js";

function banner(text) {
  const line = "═".repeat(62);
  console.log(`\n╔${line}╗`);
  console.log(`║  ${text.padEnd(60)}║`);
  console.log(`╚${line}╝`);
}

function separator() {
  console.log(`\n${"─".repeat(64)}`);
  console.log(`${"─".repeat(64)}\n`);
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log(`
╔══════════════════════════════════════════════════════════════════╗
║                                                                  ║
║   SURETY x BANKR LLM GATEWAY — FULL DEMO                        ║
║                                                                  ║
║   Autonomous AI agents using LLM reasoning for:                  ║
║     1. Insurance underwriting (premium pricing)                  ║
║     2. Claims evaluation (dispute resolution)                    ║
║     3. Scam detection (pattern analysis)                         ║
║                                                                  ║
║   Each agent sends onchain data to the Bankr LLM Gateway        ║
║   and uses the response to make autonomous financial decisions.  ║
║                                                                  ║
╚══════════════════════════════════════════════════════════════════╝
`);

  const bankrKey = process.env.BANKR_API_KEY;
  if (bankrKey) {
    console.log(`  Bankr API Key: ${bankrKey.slice(0, 8)}...${bankrKey.slice(-4)}`);
    console.log("  Mode: LIVE LLM (will call Bankr Gateway, with fallback)\n");
  } else {
    console.log("  Bankr API Key: not set");
    console.log("  Mode: SIMULATED (showing architecture with mock responses)\n");
  }

  console.log("  Contracts (Base Sepolia):");
  console.log("    ReceiptRegistry:  0x1148cDAaaB4fB9e0c93F43AFe12a7CEE945e40e7");
  console.log("    SuretyPool:       0xa66CBD3D1ABFD706C0F9E0AEDfFB5a818790c920");
  console.log("    SentinelRegistry: 0x3C08069a1d899D2E392ed86d21a5E444a22e3c46\n");

  let results = {};

  // ═══════════════════════════════════════════════════════════════════════
  // PHASE 1: Underwriter evaluates a good agent
  // ═══════════════════════════════════════════════════════════════════════

  banner("PHASE 1: UNDERWRITER — Premium Pricing via LLM");
  console.log("\n  Scenario: Agent #8658 (Ollie) requests insurance coverage.");
  console.log("  The underwriter reads onchain history and asks the LLM to");
  console.log("  assess risk and recommend a premium multiplier.\n");

  await sleep(1000);

  try {
    const underwriter = new UnderwriterAgent();
    results.underwriter = await underwriter.evaluateAgent(8658);
  } catch (err) {
    console.log(`  [ERROR] Underwriter failed: ${err.message}`);
    results.underwriter = { error: err.message };
  }

  separator();

  // ═══════════════════════════════════════════════════════════════════════
  // PHASE 2: Claims Agent evaluates a disputed job
  // ═══════════════════════════════════════════════════════════════════════

  banner("PHASE 2: CLAIMS AGENT — Dispute Evaluation via LLM");
  console.log("\n  Scenario: A requester filed a claim against their policy");
  console.log("  because the provider delivered a smart contract with a");
  console.log("  critical reentrancy vulnerability. The claims agent reads");
  console.log("  the evidence and asks the LLM whether to approve.\n");

  await sleep(1000);

  try {
    const claimsAgent = new ClaimsAgent();
    results.claims = await claimsAgent.evaluateClaim(0, 0);
  } catch (err) {
    console.log(`  [ERROR] Claims agent failed: ${err.message}`);
    results.claims = { error: err.message };
  }

  separator();

  // ═══════════════════════════════════════════════════════════════════════
  // PHASE 3: Sentinel analyzes suspicious agent
  // ═══════════════════════════════════════════════════════════════════════

  banner("PHASE 3: SENTINEL — Scam Detection via LLM");
  console.log("\n  Scenario: Agent #99999 registered 2 days ago, completed");
  console.log("  3 jobs with perfect ratings from only 2 counterparties,");
  console.log("  then immediately took a large insurance policy. The");
  console.log("  sentinel asks the LLM to analyze the pattern.\n");

  await sleep(1000);

  try {
    const sentinel = new SentinelAgent();
    results.sentinel = await sentinel.analyzeAgent(99999);
  } catch (err) {
    console.log(`  [ERROR] Sentinel failed: ${err.message}`);
    results.sentinel = { error: err.message };
  }

  separator();

  // ═══════════════════════════════════════════════════════════════════════
  // BONUS: Sentinel analyzes a clean agent for comparison
  // ═══════════════════════════════════════════════════════════════════════

  banner("BONUS: SENTINEL — Clean Agent for Comparison");
  console.log("\n  Scenario: Agent #77777 has 90 days of history, 5 jobs");
  console.log("  across 5 unique counterparties, with natural rating");
  console.log("  distribution. Should be cleared.\n");

  await sleep(1000);

  try {
    const sentinel2 = new SentinelAgent();
    results.sentinelClean = await sentinel2.analyzeAgent(77777);
  } catch (err) {
    console.log(`  [ERROR] Sentinel (clean) failed: ${err.message}`);
    results.sentinelClean = { error: err.message };
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SUMMARY
  // ═══════════════════════════════════════════════════════════════════════

  console.log(`
╔══════════════════════════════════════════════════════════════════╗
║                        DEMO SUMMARY                              ║
╠══════════════════════════════════════════════════════════════════╣
║                                                                  ║`);

  // Underwriter summary
  if (results.underwriter && !results.underwriter.error) {
    const u = results.underwriter;
    console.log(`║  1. UNDERWRITER (Agent #${u.agentId})                                 ║`);
    console.log(`║     Risk: ${(u.assessment.riskLevel || "N/A").padEnd(10)} Multiplier: ${String(u.assessment.premiumMultiplier || "N/A").padEnd(5)}            ║`);
    console.log(`║     Decision: ${(u.decision || "N/A").padEnd(48)}║`);
  } else {
    console.log(`║  1. UNDERWRITER: ${(results.underwriter?.error || "skipped").padEnd(44)}║`);
  }

  console.log(`║                                                                  ║`);

  // Claims summary
  if (results.claims && !results.claims.error) {
    const c = results.claims;
    console.log(`║  2. CLAIMS AGENT (Claim #${c.claimId})                                ║`);
    console.log(`║     Verdict: ${(c.evaluation.decision || "N/A").padEnd(10)} Confidence: ${String(((c.evaluation.confidence || 0) * 100).toFixed(0) + "%").padEnd(5)}          ║`);
    console.log(`║     Payout: ${(c.evaluation.payoutRecommendation || "N/A").padEnd(49)}║`);
  } else {
    console.log(`║  2. CLAIMS AGENT: ${(results.claims?.error || "skipped").padEnd(43)}║`);
  }

  console.log(`║                                                                  ║`);

  // Sentinel summary (suspicious)
  if (results.sentinel && !results.sentinel.error) {
    const s = results.sentinel;
    console.log(`║  3. SENTINEL (Agent #${s.agentId} — suspicious)                       ║`);
    console.log(`║     Threat: ${(s.analysis.threatLevel || "N/A").padEnd(10)} Suspicious: ${(s.analysis.isSuspicious ? "YES" : "No").padEnd(5)}           ║`);
    console.log(`║     Action: ${(s.analysis.recommendedAction || "N/A").padEnd(49)}║`);
  } else {
    console.log(`║  3. SENTINEL (suspicious): ${(results.sentinel?.error || "skipped").padEnd(34)}║`);
  }

  console.log(`║                                                                  ║`);

  // Sentinel summary (clean)
  if (results.sentinelClean && !results.sentinelClean.error) {
    const s = results.sentinelClean;
    console.log(`║  4. SENTINEL (Agent #${s.agentId} — clean)                             ║`);
    console.log(`║     Threat: ${(s.analysis.threatLevel || "N/A").padEnd(10)} Suspicious: ${(s.analysis.isSuspicious ? "YES" : "No").padEnd(5)}           ║`);
    console.log(`║     Action: ${(s.analysis.recommendedAction || "N/A").padEnd(49)}║`);
  } else {
    console.log(`║  4. SENTINEL (clean): ${(results.sentinelClean?.error || "skipped").padEnd(39)}║`);
  }

  const anySimulated = [results.underwriter, results.claims, results.sentinel, results.sentinelClean]
    .some((r) => r?.simulated);

  console.log(`║                                                                  ║`);
  console.log(`║  LLM Mode: ${(anySimulated ? "SIMULATED (architecture demo)" : "LIVE (Bankr Gateway)").padEnd(50)}║`);
  console.log(`║                                                                  ║`);
  console.log(`╚══════════════════════════════════════════════════════════════════╝
`);

  console.log("  Key insight: Each agent uses the Bankr LLM Gateway to REASON");
  console.log("  about financial decisions using real onchain data. The LLM");
  console.log("  doesn't just classify — it explains its reasoning, quantifies");
  console.log("  confidence, and recommends specific actions. This enables");
  console.log("  autonomous financial decision-making that's transparent,");
  console.log("  auditable, and far more nuanced than hardcoded rules.\n");
}

main().catch((err) => {
  console.error("Fatal:", err.message);
  process.exit(1);
});
