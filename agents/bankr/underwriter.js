/**
 * Bankr LLM Gateway — Autonomous Underwriter Agent
 *
 * Uses the Bankr LLM Gateway to reason about insurance premium pricing.
 * Instead of relying solely on hardcoded formulas, this agent sends an
 * agent's onchain work history to the LLM and gets back a risk assessment
 * with a recommended premium multiplier.
 *
 * Usage:
 *   node agents/bankr/underwriter.js <agentId>
 *   node agents/bankr/underwriter.js 8658
 *
 * Environment:
 *   BANKR_API_KEY     - Bankr API key for LLM Gateway
 *   PRIVATE_KEY       - Wallet private key (for onchain reads)
 *   BASE_SEPOLIA_RPC_URL - Base Sepolia RPC
 */

import { ethers } from "ethers";
import { config } from "dotenv";

config();

// ─── Configuration ──────────────────────────────────────────────────────────

const CONFIG = {
  rpc: process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org",
  bankrApiKey: process.env.BANKR_API_KEY,
  receiptRegistry: "0x1148cDAaaB4fB9e0c93F43AFe12a7CEE945e40e7",
  suretyPool: "0xa66CBD3D1ABFD706C0F9E0AEDfFB5a818790c920",
  sentinelRegistry: "0x3C08069a1d899D2E392ed86d21a5E444a22e3c46",
};

// ─── ABIs (minimal for reads) ────────────────────────────────────────────────

const RECEIPT_REGISTRY_ABI = [
  "function getAgentReceiptCount(uint256 agentId) view returns (uint256)",
  "function getAgentCategoryStats(uint256 agentId, bytes32 category) view returns (tuple(uint256 totalJobs, uint256 totalRatingPoints, uint256 totalValue, uint256 disputes))",
  "function getAgentAverageRating(uint256 agentId, bytes32 category) view returns (uint256)",
  "function getAgentReceipts(uint256 agentId, uint256 offset, uint256 limit) view returns (uint256[])",
  "function getReceipt(uint256 receiptId) view returns (tuple(uint256 requesterAgentId, uint256 providerAgentId, bytes32 category, bytes32 specHash, bytes32 deliverableHash, uint256 jobValue, uint256 timestamp, uint8 status, uint8 ratingPhase, string sourceProtocol))",
];

const SURETY_POOL_ABI = [
  "function calculatePremium(uint256 poolId, uint256 agentId, uint256 coverageAmount) view returns (uint256)",
  "function noClaimsStreak(uint256 agentId) view returns (uint256)",
  "function basePremiumBps() view returns (uint256)",
];

const SENTINEL_ABI = [
  "function isFlagged(uint256 agentId) view returns (bool)",
  "function isAgentSafe(uint256 agentId) view returns (bool safe, uint256 activeFlags)",
  "function getAgentFlagCount(uint256 agentId) view returns (uint256)",
];

// ─── Bankr LLM Gateway ──────────────────────────────────────────────────────

async function queryBankrLLM(prompt) {
  if (!CONFIG.bankrApiKey) {
    console.log("  [SIMULATED] No BANKR_API_KEY — using mock LLM response");
    return null;
  }

  try {
    const response = await fetch("https://api.bankr.bot/agent/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": CONFIG.bankrApiKey,
      },
      body: JSON.stringify({ message: prompt }),
    });

    if (!response.ok) {
      console.log(`  [WARN] Bankr API returned ${response.status} — falling back to simulation`);
      return null;
    }

    const data = await response.json();
    return data;
  } catch (error) {
    console.log(`  [WARN] Bankr API error: ${error.message} — falling back to simulation`);
    return null;
  }
}

// ─── Mock LLM Response (fallback) ────────────────────────────────────────────

function mockLLMResponse(agentProfile) {
  const { receiptCount, avgRating, disputeRate, totalValue, flagged } = agentProfile;

  let riskLevel, multiplier, reasoning;

  if (flagged) {
    riskLevel = "CRITICAL";
    multiplier = 3.0;
    reasoning = "Agent is currently flagged by the Sentinel Registry for suspicious activity. Recommend maximum premium surcharge or denial of coverage until flag is resolved.";
  } else if (disputeRate > 15) {
    riskLevel = "HIGH";
    multiplier = 2.0;
    reasoning = `Agent has a ${disputeRate}% dispute rate which is well above the 5% threshold. High dispute rates correlate with delivery failures and increased claim likelihood. Recommend 2x premium multiplier.`;
  } else if (receiptCount < 3) {
    riskLevel = "MODERATE";
    multiplier = 1.3;
    reasoning = `New agent with only ${receiptCount} completed jobs. Insufficient history for accurate risk assessment. Recommend moderate surcharge until track record is established.`;
  } else if (avgRating >= 400 && disputeRate < 5) {
    riskLevel = "LOW";
    multiplier = 0.8;
    reasoning = `Strong track record: ${receiptCount} jobs completed, ${avgRating / 100}/5 average rating, ${disputeRate}% dispute rate. Low risk profile qualifies for preferred pricing.`;
  } else {
    riskLevel = "MODERATE";
    multiplier = 1.1;
    reasoning = `Average risk profile. ${receiptCount} jobs, ${avgRating / 100}/5 rating. Some room for improvement. Standard pricing with small adjustment.`;
  }

  return {
    response: JSON.stringify({
      riskLevel,
      premiumMultiplier: multiplier,
      reasoning,
      confidenceScore: receiptCount >= 10 ? 0.85 : receiptCount >= 5 ? 0.7 : 0.5,
      recommendations: [
        receiptCount < 5 ? "Require higher deductible until 5+ jobs completed" : null,
        disputeRate > 10 ? "Consider mandatory dispute resolution training" : null,
        flagged ? "Do NOT issue coverage until flag is cleared" : null,
      ].filter(Boolean),
    }),
  };
}

// ─── Underwriter Agent ───────────────────────────────────────────────────────

export class UnderwriterAgent {
  constructor() {
    this.provider = new ethers.JsonRpcProvider(CONFIG.rpc);
    this.receiptRegistry = new ethers.Contract(CONFIG.receiptRegistry, RECEIPT_REGISTRY_ABI, this.provider);
    this.suretyPool = new ethers.Contract(CONFIG.suretyPool, SURETY_POOL_ABI, this.provider);
    this.sentinel = new ethers.Contract(CONFIG.sentinelRegistry, SENTINEL_ABI, this.provider);
  }

  async evaluateAgent(agentId) {
    console.log(`\n${"=".repeat(60)}`);
    console.log(`  BANKR UNDERWRITER — Evaluating Agent #${agentId}`);
    console.log(`${"=".repeat(60)}\n`);

    // Step 1: Gather onchain data
    console.log("  [1/4] Reading onchain history...\n");
    const profile = await this.gatherAgentProfile(agentId);
    this.printProfile(profile);

    // Step 2: Build LLM prompt
    console.log("\n  [2/4] Querying Bankr LLM Gateway for risk assessment...\n");
    const prompt = this.buildPrompt(agentId, profile);
    console.log("  --- PROMPT SENT TO LLM ---");
    console.log(`  ${prompt.substring(0, 200)}...`);
    console.log("  --- END PROMPT ---\n");

    // Step 3: Get LLM assessment
    let llmResponse = await queryBankrLLM(prompt);
    let simulated = false;

    if (!llmResponse) {
      simulated = true;
      llmResponse = mockLLMResponse(profile);
    }

    const assessment = this.parseAssessment(llmResponse);
    console.log("  --- LLM RISK ASSESSMENT ---");
    console.log(`  Risk Level:        ${assessment.riskLevel}`);
    console.log(`  Premium Multiplier: ${assessment.premiumMultiplier}x`);
    console.log(`  Confidence:        ${(assessment.confidenceScore * 100).toFixed(0)}%`);
    console.log(`  Reasoning:         ${assessment.reasoning}`);
    if (assessment.recommendations?.length > 0) {
      console.log(`  Recommendations:`);
      assessment.recommendations.forEach((r) => console.log(`    - ${r}`));
    }
    console.log("  --- END ASSESSMENT ---\n");

    // Step 4: Calculate final premium
    console.log("  [3/4] Calculating final premium...\n");
    const coverageAmount = ethers.parseEther("1.0"); // 1 ETH coverage example
    const finalPremium = this.calculateFinalPremium(coverageAmount, assessment);

    console.log(`  Coverage requested: ${ethers.formatEther(coverageAmount)} ETH`);
    console.log(`  Base premium (5%):  ${ethers.formatEther(coverageAmount * 500n / 10000n)} ETH`);
    console.log(`  LLM multiplier:     ${assessment.premiumMultiplier}x`);
    console.log(`  Final premium:      ${ethers.formatEther(finalPremium)} ETH`);

    // Step 5: Decision
    console.log("\n  [4/4] Underwriter decision...\n");
    const decision = assessment.riskLevel === "CRITICAL" ? "DENY" : "APPROVE";
    console.log(`  Decision: ${decision}`);
    if (decision === "DENY") {
      console.log("  Reason: Agent flagged by Sentinel Registry — coverage denied.");
    } else {
      console.log(`  Recommended policy: ${ethers.formatEther(coverageAmount)} ETH coverage @ ${ethers.formatEther(finalPremium)} ETH premium`);
    }

    if (simulated) {
      console.log("\n  [NOTE] LLM response was simulated (API unavailable or no key)");
    }

    console.log(`\n${"=".repeat(60)}\n`);

    return {
      agentId,
      profile,
      assessment,
      finalPremium,
      decision,
      simulated,
    };
  }

  async gatherAgentProfile(agentId) {
    const profile = {
      agentId,
      receiptCount: 0,
      avgRating: 0,
      disputeRate: 0,
      totalValue: "0",
      noClaimsStreak: 0,
      flagged: false,
      activeFlags: 0,
      categories: [],
    };

    try {
      profile.receiptCount = Number(await this.receiptRegistry.getAgentReceiptCount(agentId));
    } catch (e) {
      console.log(`    Could not read receipt count: ${e.message.split("\n")[0]}`);
    }

    // Check common categories
    const categories = ["smart_contract_dev", "security_review", "onchain_data_analysis", "nft_metadata_generator"];
    for (const cat of categories) {
      try {
        const catBytes = ethers.encodeBytes32String(cat.slice(0, 31));
        const stats = await this.receiptRegistry.getAgentCategoryStats(agentId, catBytes);
        if (Number(stats.totalJobs) > 0) {
          const avgRating = await this.receiptRegistry.getAgentAverageRating(agentId, catBytes);
          profile.categories.push({
            name: cat,
            totalJobs: Number(stats.totalJobs),
            totalRatingPoints: Number(stats.totalRatingPoints),
            totalValue: ethers.formatEther(stats.totalValue),
            disputes: Number(stats.disputes),
            avgRating: Number(avgRating),
          });
        }
      } catch (e) {
        // Category not found or contract not deployed — skip silently
      }
    }

    // Aggregate stats
    let totalJobs = 0, totalDisputes = 0, totalRatingPoints = 0;
    for (const cat of profile.categories) {
      totalJobs += cat.totalJobs;
      totalDisputes += cat.disputes;
      totalRatingPoints += cat.totalRatingPoints;
    }
    if (totalJobs > 0) {
      profile.avgRating = Math.round((totalRatingPoints * 100) / totalJobs);
      profile.disputeRate = Math.round((totalDisputes * 100) / totalJobs);
    }

    try {
      profile.noClaimsStreak = Number(await this.suretyPool.noClaimsStreak(agentId));
    } catch (e) { /* not deployed */ }

    try {
      const [safe, activeFlags] = await this.sentinel.isAgentSafe(agentId);
      profile.flagged = !safe;
      profile.activeFlags = Number(activeFlags);
    } catch (e) { /* not deployed */ }

    return profile;
  }

  printProfile(profile) {
    console.log("  Agent Profile (onchain):");
    console.log(`    Agent ID:         #${profile.agentId}`);
    console.log(`    Total receipts:   ${profile.receiptCount}`);
    console.log(`    Avg rating:       ${profile.avgRating / 100}/5`);
    console.log(`    Dispute rate:     ${profile.disputeRate}%`);
    console.log(`    No-claims streak: ${profile.noClaimsStreak}`);
    console.log(`    Sentinel flagged: ${profile.flagged ? "YES" : "No"}`);
    if (profile.categories.length > 0) {
      console.log(`    Categories:`);
      for (const cat of profile.categories) {
        console.log(`      - ${cat.name}: ${cat.totalJobs} jobs, ${cat.avgRating / 100}/5 avg, ${cat.disputes} disputes`);
      }
    } else {
      console.log(`    Categories:       (no onchain stats found — using simulated data)`);
    }
  }

  buildPrompt(agentId, profile) {
    return `You are an autonomous insurance underwriter for AI agents operating on the Surety protocol. Your job is to assess risk and recommend premium pricing.

Given this agent's work history, provide a risk assessment and premium recommendation.

AGENT DATA:
- Agent ID: ${agentId}
- Total completed jobs: ${profile.receiptCount}
- Average rating: ${profile.avgRating / 100}/5
- Dispute rate: ${profile.disputeRate}%
- No-claims streak: ${profile.noClaimsStreak} consecutive clean policies
- Sentinel flagged: ${profile.flagged ? "YES — currently flagged for suspicious activity" : "No"}
- Active flags: ${profile.activeFlags}
- Categories worked: ${profile.categories.length > 0 ? profile.categories.map((c) => `${c.name} (${c.totalJobs} jobs, ${c.avgRating / 100}/5 rating, ${c.disputes} disputes)`).join("; ") : "No onchain category data"}

INSTRUCTIONS:
Respond with a JSON object containing:
- riskLevel: "LOW", "MODERATE", "HIGH", or "CRITICAL"
- premiumMultiplier: a number between 0.5 (excellent) and 3.0 (terrible/deny)
- reasoning: 2-3 sentences explaining your assessment
- confidenceScore: 0.0-1.0 based on data quality
- recommendations: array of strings with specific actions

Consider: completion rate, rating quality, dispute history, job volume, sentinel flags, and the no-claims bonus. New agents with no history are moderate risk. Flagged agents are critical risk.`;
  }

  parseAssessment(llmResponse) {
    const defaults = {
      riskLevel: "MODERATE",
      premiumMultiplier: 1.0,
      reasoning: "Unable to parse LLM response — using default assessment.",
      confidenceScore: 0.5,
      recommendations: [],
    };

    if (!llmResponse) return defaults;

    try {
      // Try to extract JSON from the response
      const responseText = typeof llmResponse === "string" ? llmResponse : llmResponse.response || llmResponse.message || JSON.stringify(llmResponse);

      // Look for JSON in the response
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return { ...defaults, ...parsed };
      }

      return { ...defaults, reasoning: responseText };
    } catch (e) {
      return defaults;
    }
  }

  calculateFinalPremium(coverageAmount, assessment) {
    // Base: 5% of coverage
    const basePremium = coverageAmount * 500n / 10000n;

    // Apply LLM multiplier (convert to integer math: multiplier * 100)
    const multiplierBps = BigInt(Math.round(assessment.premiumMultiplier * 100));
    const adjusted = basePremium * multiplierBps / 100n;

    return adjusted;
  }
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

async function main() {
  const agentId = parseInt(process.argv[2]) || 8658;

  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║   SURETY x BANKR — Autonomous Underwriter Agent         ║");
  console.log("║   LLM-powered insurance premium pricing                  ║");
  console.log("╚══════════════════════════════════════════════════════════╝");

  const agent = new UnderwriterAgent();
  await agent.evaluateAgent(agentId);
}

// Run if called directly
const isMain = process.argv[1]?.endsWith("underwriter.js");
if (isMain) {
  main().catch((err) => {
    console.error("Fatal:", err.message);
    process.exit(1);
  });
}
