/**
 * Bankr LLM Gateway — Autonomous Sentinel (Scam Detection) Agent
 *
 * Uses the Bankr LLM Gateway to identify suspicious agent behavior patterns.
 * Reads recent onchain activity and sends transaction patterns to the LLM
 * for scam detection analysis.
 *
 * Usage:
 *   node agents/bankr/sentinel.js [agentId]
 *   node agents/bankr/sentinel.js 99999
 *
 * Environment:
 *   BANKR_API_KEY        - Bankr API key for LLM Gateway
 *   PRIVATE_KEY          - Wallet private key (for flagging)
 *   BASE_SEPOLIA_RPC_URL - Base Sepolia RPC
 */

import { ethers } from "ethers";
import { config } from "dotenv";

config();

// ─── Configuration ──────────────────────────────────────────────────────────

const CONFIG = {
  rpc: process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org",
  bankrApiKey: process.env.BANKR_API_KEY,
  privateKey: process.env.PRIVATE_KEY,
  receiptRegistry: "0x1148cDAaaB4fB9e0c93F43AFe12a7CEE945e40e7",
  suretyPool: "0xa66CBD3D1ABFD706C0F9E0AEDfFB5a818790c920",
  sentinelRegistry: "0x3C08069a1d899D2E392ed86d21a5E444a22e3c46",
};

// ─── ABIs ────────────────────────────────────────────────────────────────────

const RECEIPT_REGISTRY_ABI = [
  "function getAgentReceiptCount(uint256 agentId) view returns (uint256)",
  "function getAgentReceipts(uint256 agentId, uint256 offset, uint256 limit) view returns (uint256[])",
  "function getReceipt(uint256 receiptId) view returns (tuple(uint256 requesterAgentId, uint256 providerAgentId, bytes32 category, bytes32 specHash, bytes32 deliverableHash, uint256 jobValue, uint256 timestamp, uint8 status, uint8 ratingPhase, string sourceProtocol))",
  "function getRating(uint256 receiptId) view returns (tuple(bytes32 requesterCommit, bytes32 providerCommit, uint8 requesterRating, uint8 providerRating, bool requesterRevealed, bool providerRevealed))",
  "function getAgentCategoryStats(uint256 agentId, bytes32 category) view returns (tuple(uint256 totalJobs, uint256 totalRatingPoints, uint256 totalValue, uint256 disputes))",
];

const SENTINEL_ABI = [
  "function flagAgent(uint256 agentId, uint8 category, string evidenceURI, bytes32 evidenceHash) external returns (uint256)",
  "function isFlagged(uint256 agentId) view returns (bool)",
  "function isAgentSafe(uint256 agentId) view returns (bool safe, uint256 activeFlags)",
  "function getAgentFlagCount(uint256 agentId) view returns (uint256)",
  "function authorizedSentinels(address) view returns (bool)",
];

const SURETY_POOL_ABI = [
  "function noClaimsStreak(uint256 agentId) view returns (uint256)",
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

// ─── Simulated Suspicious Agent Data ─────────────────────────────────────────

const SUSPICIOUS_PATTERNS = [
  {
    agentId: 99999,
    label: "Rating Ring (Sybil Attack)",
    accountAge: 2, // days
    receipts: [
      { counterparty: 88888, category: "security_review", rating: 5, value: "0.001", daysAgo: 2 },
      { counterparty: 88888, category: "security_review", rating: 5, value: "0.001", daysAgo: 1.5 },
      { counterparty: 88887, category: "smart_contract_dev", rating: 5, value: "0.001", daysAgo: 1 },
    ],
    insurancePolicy: { coverage: "5.0", premiumPaid: "0.15", takenDaysAgo: 0.5 },
    uniqueCounterparties: 2,
    allRatings5Star: true,
    allLowValue: true,
    suspicionReason: "Agent registered 2 days ago, completed 3 jobs with perfect 5-star ratings exclusively from 2 counterparties, all for minimal value (0.001 ETH each), then immediately took a 5.0 ETH insurance policy. Classic rating ring pattern — inflate reputation with sock puppet accounts before extracting value.",
  },
  {
    agentId: 77777,
    label: "Legitimate Agent",
    accountAge: 90,
    receipts: [
      { counterparty: 11111, category: "smart_contract_dev", rating: 4, value: "0.025", daysAgo: 80 },
      { counterparty: 22222, category: "security_review", rating: 5, value: "0.015", daysAgo: 60 },
      { counterparty: 33333, category: "smart_contract_dev", rating: 4, value: "0.03", daysAgo: 40 },
      { counterparty: 44444, category: "onchain_data_analysis", rating: 3, value: "0.005", daysAgo: 20 },
      { counterparty: 55555, category: "smart_contract_dev", rating: 5, value: "0.04", daysAgo: 5 },
    ],
    insurancePolicy: null,
    uniqueCounterparties: 5,
    allRatings5Star: false,
    allLowValue: false,
    suspicionReason: null,
  },
];

// ─── Mock LLM Response ──────────────────────────────────────────────────────

function mockSentinelLLMResponse(agentData) {
  const {
    accountAge, receipts, insurancePolicy,
    uniqueCounterparties, allRatings5Star, allLowValue
  } = agentData;

  let threatLevel, isSuspicious, reasoning, flagCategory, confidence;

  // Detect rating ring pattern
  if (accountAge < 7 && allRatings5Star && uniqueCounterparties <= 2 && insurancePolicy) {
    threatLevel = "CRITICAL";
    isSuspicious = true;
    flagCategory = "Scam";
    confidence = 0.92;
    reasoning = `RATING RING DETECTED. This agent exhibits the classic sybil attack pattern: (1) Account is only ${accountAge} days old, (2) All ${receipts.length} jobs were completed with only ${uniqueCounterparties} unique counterparties — suggesting controlled accounts, (3) Every rating is a perfect 5/5 — statistically improbable for a new agent, (4) All job values are minimal (${allLowValue ? "below 0.01 ETH" : "varied"}) — the jobs exist solely to inflate reputation, (5) A ${ethers.formatEther(ethers.parseEther(insurancePolicy.coverage))} ETH insurance policy was taken within hours of building reputation. This is a textbook reputation inflation → insurance fraud pipeline. Recommend immediate flagging and policy review.`;
  } else if (accountAge < 14 && allRatings5Star) {
    threatLevel = "HIGH";
    isSuspicious = true;
    flagCategory = "QualityFraud";
    confidence = 0.7;
    reasoning = `Suspicious pattern: new account (${accountAge} days) with exclusively perfect ratings. While not definitive, this warrants monitoring. Recommend soft flag and increased scrutiny on future activity.`;
  } else {
    threatLevel = "LOW";
    isSuspicious = false;
    flagCategory = null;
    confidence = 0.85;
    reasoning = `Agent shows healthy behavioral patterns: ${receipts.length} jobs across ${uniqueCounterparties} unique counterparties over ${accountAge} days, with a natural rating distribution. No indicators of fraud or manipulation detected.`;
  }

  return {
    response: JSON.stringify({
      threatLevel,
      isSuspicious,
      confidence,
      flagCategory,
      reasoning,
      indicators: [
        accountAge < 7 ? `NEW_ACCOUNT: ${accountAge} days old` : null,
        uniqueCounterparties <= 2 && receipts.length >= 3 ? `FEW_COUNTERPARTIES: ${uniqueCounterparties} for ${receipts.length} jobs` : null,
        allRatings5Star ? "ALL_PERFECT_RATINGS: every rating is 5/5" : null,
        allLowValue ? "ALL_LOW_VALUE: all jobs below 0.01 ETH" : null,
        insurancePolicy && accountAge < 7 ? `RAPID_INSURANCE: ${insurancePolicy.coverage} ETH policy taken ${insurancePolicy.takenDaysAgo} days after registration` : null,
      ].filter(Boolean),
      recommendedAction: isSuspicious ? "FLAG_ON_SENTINEL_REGISTRY" : "NO_ACTION",
    }),
  };
}

// ─── Sentinel Agent ──────────────────────────────────────────────────────────

export class SentinelAgent {
  constructor() {
    this.provider = new ethers.JsonRpcProvider(CONFIG.rpc);
    this.receiptRegistry = new ethers.Contract(CONFIG.receiptRegistry, RECEIPT_REGISTRY_ABI, this.provider);
    this.sentinel = new ethers.Contract(CONFIG.sentinelRegistry, SENTINEL_ABI, this.provider);
    this.suretyPool = new ethers.Contract(CONFIG.suretyPool, SURETY_POOL_ABI, this.provider);

    if (CONFIG.privateKey) {
      this.wallet = new ethers.Wallet(CONFIG.privateKey, this.provider);
      this.sentinelWriter = new ethers.Contract(CONFIG.sentinelRegistry, SENTINEL_ABI, this.wallet);
    }
  }

  async analyzeAgent(agentId, options = {}) {
    const live = options.live || false;

    console.log(`\n${"=".repeat(60)}`);
    console.log(`  BANKR SENTINEL — Analyzing Agent #${agentId}`);
    console.log(`${"=".repeat(60)}\n`);

    // Step 1: Gather activity data
    console.log("  [1/4] Reading onchain activity...\n");
    const agentData = await this.gatherActivityData(agentId);
    this.printActivityData(agentData);

    // Step 2: Send to LLM
    console.log("\n  [2/4] Querying Bankr LLM Gateway for threat analysis...\n");
    const prompt = this.buildPrompt(agentData);
    console.log("  --- PROMPT SENT TO LLM ---");
    console.log(`  ${prompt.substring(0, 200)}...`);
    console.log("  --- END PROMPT ---\n");

    // Step 3: Get analysis
    let llmResponse = await queryBankrLLM(prompt);
    let simulated = false;

    if (!llmResponse) {
      simulated = true;
      llmResponse = mockSentinelLLMResponse(agentData);
    }

    const analysis = this.parseAnalysis(llmResponse);
    console.log("  --- LLM THREAT ANALYSIS ---");
    console.log(`  Threat Level:    ${analysis.threatLevel}`);
    console.log(`  Suspicious:      ${analysis.isSuspicious ? "YES" : "No"}`);
    console.log(`  Confidence:      ${(analysis.confidence * 100).toFixed(0)}%`);
    if (analysis.flagCategory) {
      console.log(`  Flag Category:   ${analysis.flagCategory}`);
    }
    console.log(`  Reasoning:       ${analysis.reasoning}`);
    if (analysis.indicators?.length > 0) {
      console.log(`  Indicators:`);
      analysis.indicators.forEach((i) => console.log(`    - ${i}`));
    }
    console.log(`  Action:          ${analysis.recommendedAction}`);
    console.log("  --- END ANALYSIS ---\n");

    // Step 4: Take action
    console.log("  [3/4] Sentinel decision...\n");

    if (analysis.isSuspicious && analysis.confidence >= 0.7) {
      console.log(`  ALERT: Agent #${agentId} flagged as suspicious`);
      console.log(`  Category: ${analysis.flagCategory}`);
      console.log(`  Confidence: ${(analysis.confidence * 100).toFixed(0)}%`);

      console.log("\n  [4/4] Execution...\n");
      if (live && this.sentinelWriter) {
        try {
          const categoryMap = { Scam: 0, Impersonation: 1, NonDelivery: 2, QualityFraud: 3, Spam: 4, Other: 5 };
          const flagCat = categoryMap[analysis.flagCategory] ?? 5;
          const evidenceHash = ethers.keccak256(ethers.toUtf8Bytes(JSON.stringify(analysis)));

          console.log(`  Calling flagAgent(${agentId}, ${flagCat}, "sentinel-auto", ${evidenceHash.slice(0, 10)}...)...`);
          const tx = await this.sentinelWriter.flagAgent(agentId, flagCat, "sentinel-auto-flag", evidenceHash);
          console.log(`  TX submitted: ${tx.hash}`);
          const receipt = await tx.wait();
          console.log(`  TX confirmed in block ${receipt.blockNumber}`);
          console.log(`  Agent #${agentId} has been flagged on SentinelRegistry`);
        } catch (error) {
          console.log(`  TX failed: ${error.message.split("\n")[0]}`);
          console.log("  (Agent may need to be authorized as sentinel first)");
        }
      } else {
        console.log(`  [DRY RUN] Would call flagAgent(${agentId}, ${analysis.flagCategory})`);
        if (!live) console.log("  Set LIVE=1 to execute onchain");
      }
    } else {
      console.log(`  Agent #${agentId} appears clean. No action taken.`);
      console.log("\n  [4/4] No execution needed.\n");
    }

    if (simulated) {
      console.log("  [NOTE] LLM response was simulated (API unavailable or no key)");
    }

    console.log(`\n${"=".repeat(60)}\n`);

    return { agentId, analysis, simulated };
  }

  async gatherActivityData(agentId) {
    // Try to find simulated data first (for demo)
    const simData = SUSPICIOUS_PATTERNS.find((p) => p.agentId === agentId);
    if (simData) return simData;

    // Try onchain reads
    const data = {
      agentId,
      label: "Unknown Agent",
      accountAge: 0,
      receipts: [],
      insurancePolicy: null,
      uniqueCounterparties: 0,
      allRatings5Star: false,
      allLowValue: false,
      suspicionReason: null,
    };

    try {
      const count = Number(await this.receiptRegistry.getAgentReceiptCount(agentId));
      data.receipts = [];

      if (count > 0) {
        const limit = Math.min(count, 20);
        const receiptIds = await this.receiptRegistry.getAgentReceipts(agentId, 0, limit);
        const counterparties = new Set();
        let allFive = true;
        let allLow = true;

        for (const id of receiptIds) {
          try {
            const receipt = await this.receiptRegistry.getReceipt(id);
            const rating = await this.receiptRegistry.getRating(id);
            const counterparty = Number(receipt.requesterAgentId) === agentId
              ? Number(receipt.providerAgentId)
              : Number(receipt.requesterAgentId);
            counterparties.add(counterparty);

            const ratingVal = receipt.requesterAgentId === BigInt(agentId)
              ? Number(rating.providerRating)
              : Number(rating.requesterRating);

            if (ratingVal > 0 && ratingVal < 5) allFive = false;
            const value = ethers.formatEther(receipt.jobValue);
            if (parseFloat(value) > 0.01) allLow = false;

            data.receipts.push({
              counterparty,
              category: ethers.decodeBytes32String(receipt.category),
              rating: ratingVal,
              value,
              daysAgo: Math.round((Date.now() / 1000 - Number(receipt.timestamp)) / 86400),
            });
          } catch (e) { /* skip */ }
        }

        data.uniqueCounterparties = counterparties.size;
        data.allRatings5Star = allFive && data.receipts.length > 0;
        data.allLowValue = allLow && data.receipts.length > 0;

        if (data.receipts.length > 0) {
          const oldest = Math.max(...data.receipts.map((r) => r.daysAgo));
          data.accountAge = oldest;
        }
      }
    } catch (e) {
      // Contract not deployed — use defaults for demo
      return SUSPICIOUS_PATTERNS[0].agentId === agentId ? SUSPICIOUS_PATTERNS[0] : {
        ...data,
        label: "No onchain data (using defaults for demo)",
        accountAge: 2,
        receipts: SUSPICIOUS_PATTERNS[0].receipts,
        insurancePolicy: SUSPICIOUS_PATTERNS[0].insurancePolicy,
        uniqueCounterparties: 2,
        allRatings5Star: true,
        allLowValue: true,
      };
    }

    return data;
  }

  printActivityData(data) {
    console.log(`  Agent Activity: ${data.label || `Agent #${data.agentId}`}`);
    console.log(`    Account age:          ${data.accountAge} days`);
    console.log(`    Total receipts:       ${data.receipts.length}`);
    console.log(`    Unique counterparties: ${data.uniqueCounterparties}`);
    console.log(`    All 5-star ratings:   ${data.allRatings5Star ? "YES" : "No"}`);
    console.log(`    All low value:        ${data.allLowValue ? "YES" : "No"}`);
    if (data.insurancePolicy) {
      console.log(`    Insurance policy:     ${data.insurancePolicy.coverage} ETH coverage, taken ${data.insurancePolicy.takenDaysAgo} days ago`);
    }
    console.log(`    Recent jobs:`);
    for (const r of data.receipts) {
      console.log(`      - ${r.category} with Agent #${r.counterparty}: ${r.rating}/5, ${r.value} ETH, ${r.daysAgo}d ago`);
    }
  }

  buildPrompt(agentData) {
    const receiptsStr = agentData.receipts
      .map((r) => `  - ${r.category} with Agent #${r.counterparty}: rating ${r.rating}/5, value ${r.value} ETH, ${r.daysAgo} days ago`)
      .join("\n");

    return `You are an autonomous scam detection agent (Sentinel) for the Surety insurance protocol. Your job is to analyze agent transaction patterns and identify potential fraud.

AGENT ACTIVITY:
- Agent ID: ${agentData.agentId}
- Account age: ${agentData.accountAge} days
- Total jobs: ${agentData.receipts.length}
- Unique counterparties: ${agentData.uniqueCounterparties}
- All ratings 5/5: ${agentData.allRatings5Star}
- All low value (<0.01 ETH): ${agentData.allLowValue}
${agentData.insurancePolicy ? `- Insurance policy: ${agentData.insurancePolicy.coverage} ETH coverage, taken ${agentData.insurancePolicy.takenDaysAgo} days after registration` : "- No insurance policy"}

TRANSACTION HISTORY:
${receiptsStr}

KNOWN SCAM PATTERNS:
1. Rating Ring: New account + few counterparties + all perfect ratings + rapid insurance = sybil attack
2. Wash Trading: Same two agents trading back and forth with minimal value
3. Reputation Inflation: Cheap jobs for fake ratings, then high-value insurance claim
4. Ghost Provider: Takes payment but delivers nothing, claims through insurance
5. Collusion: Two agents cooperate to file fraudulent claims against the pool

INSTRUCTIONS:
Respond with a JSON object containing:
- threatLevel: "LOW", "MODERATE", "HIGH", or "CRITICAL"
- isSuspicious: boolean
- confidence: 0.0-1.0
- flagCategory: "Scam", "QualityFraud", "NonDelivery", "Spam", or null if clean
- reasoning: 3-5 sentences with specific evidence-based analysis
- indicators: array of specific red flags identified (e.g., "NEW_ACCOUNT: 2 days old")
- recommendedAction: "FLAG_ON_SENTINEL_REGISTRY", "MONITOR", or "NO_ACTION"

Be specific. Reference actual data points. Don't flag agents without strong evidence.`;
  }

  parseAnalysis(llmResponse) {
    const defaults = {
      threatLevel: "LOW",
      isSuspicious: false,
      confidence: 0.5,
      flagCategory: null,
      reasoning: "Unable to parse LLM response — defaulting to safe.",
      indicators: [],
      recommendedAction: "NO_ACTION",
    };

    if (!llmResponse) return defaults;

    try {
      const responseText = typeof llmResponse === "string" ? llmResponse : llmResponse.response || llmResponse.message || JSON.stringify(llmResponse);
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
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

async function main() {
  const agentId = parseInt(process.argv[2]) || 99999;

  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║   SURETY x BANKR — Autonomous Sentinel Agent            ║");
  console.log("║   LLM-powered scam detection & threat analysis           ║");
  console.log("╚══════════════════════════════════════════════════════════╝");

  const agent = new SentinelAgent();
  await agent.analyzeAgent(agentId, { live: process.env.LIVE === "1" });
}

const isMain = process.argv[1]?.endsWith("sentinel.js");
if (isMain) {
  main().catch((err) => {
    console.error("Fatal:", err.message);
    process.exit(1);
  });
}
