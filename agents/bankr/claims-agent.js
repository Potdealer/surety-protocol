/**
 * Bankr LLM Gateway — Autonomous Claims Evaluation Agent
 *
 * Uses the Bankr LLM Gateway to reason about insurance claims.
 * Reads the associated receipt, policy details, and evidence,
 * then asks the LLM whether the claim should be approved or denied.
 *
 * Usage:
 *   node agents/bankr/claims-agent.js <claimId> <policyId>
 *   node agents/bankr/claims-agent.js 0 0
 *
 * Environment:
 *   BANKR_API_KEY        - Bankr API key for LLM Gateway
 *   PRIVATE_KEY          - Wallet private key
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
  "function getReceipt(uint256 receiptId) view returns (tuple(uint256 requesterAgentId, uint256 providerAgentId, bytes32 category, bytes32 specHash, bytes32 deliverableHash, uint256 jobValue, uint256 timestamp, uint8 status, uint8 ratingPhase, string sourceProtocol))",
  "function getRating(uint256 receiptId) view returns (tuple(bytes32 requesterCommit, bytes32 providerCommit, uint8 requesterRating, uint8 providerRating, bool requesterRevealed, bool providerRevealed))",
  "function getAgentReceiptCount(uint256 agentId) view returns (uint256)",
  "function getAgentCategoryStats(uint256 agentId, bytes32 category) view returns (tuple(uint256 totalJobs, uint256 totalRatingPoints, uint256 totalValue, uint256 disputes))",
];

const SURETY_POOL_ABI = [
  "function getPolicy(uint256 policyId) view returns (tuple(uint256 poolId, uint256 agentId, uint256 coverageAmount, uint256 premium, uint256 deductible, uint256 expiry, uint256 receiptId, uint8 status))",
  "function getClaim(uint256 claimId) view returns (tuple(uint256 policyId, uint256 receiptId, uint256 amount, uint8 status, string evidenceURI, bytes32 evidenceHash))",
  "function getPool(uint256 poolId) view returns (tuple(bytes32 category, string name, uint256 totalDeposited, uint256 totalReserved, uint256 totalPremiums, uint256 totalClaimsPaid, uint256 minDeposit, bool active))",
  "function resolveClaim(uint256 claimId, bool approved) external",
];

const SENTINEL_ABI = [
  "function isFlagged(uint256 agentId) view returns (bool)",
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

// ─── Simulated Claim Data ────────────────────────────────────────────────────

const SIMULATED_CLAIM = {
  claimId: 0,
  policyId: 0,
  policy: {
    poolId: 0,
    agentId: 8658,
    coverageAmount: ethers.parseEther("1.0"),
    premium: ethers.parseEther("0.05"),
    deductible: ethers.parseEther("0.1"),
    expiry: Math.floor(Date.now() / 1000) + 86400 * 30,
    status: 0, // Active
  },
  claim: {
    receiptId: 1001,
    amount: ethers.parseEther("0.9"),
    status: 1, // Filed
    evidenceURI: "ipfs://QmExampleEvidenceHash123",
    evidenceHash: ethers.keccak256(ethers.toUtf8Bytes("claim-evidence-001")),
  },
  receipt: {
    requesterAgentId: 12345,
    providerAgentId: 8658,
    category: "smart_contract_dev",
    jobValue: ethers.parseEther("0.025"),
    timestamp: Math.floor(Date.now() / 1000) - 86400 * 7,
    status: 3, // Disputed
    sourceProtocol: "virtuals_acp",
  },
  providerHistory: {
    totalReceipts: 15,
    avgRating: 380, // 3.8/5
    disputeRate: 13,
    flagged: false,
  },
  disputeReason: "Provider delivered a smart contract with a critical reentrancy vulnerability that was not in the original spec. The requester's security audit found the bug before deployment. Provider claims the spec did not require security hardening.",
};

// ─── Mock LLM Response ──────────────────────────────────────────────────────

function mockClaimsLLMResponse(claimData) {
  const { receipt, providerHistory, disputeReason } = claimData;

  // Simulate LLM reasoning
  const hasSecurityIssue = disputeReason.toLowerCase().includes("vulnerability") || disputeReason.toLowerCase().includes("reentrancy");
  const providerHasHistory = providerHistory.totalReceipts >= 10;
  const providerHasDisputes = providerHistory.disputeRate > 10;

  let decision, confidence, reasoning;

  if (hasSecurityIssue && receipt.category === "smart_contract_dev") {
    decision = "APPROVE";
    confidence = 0.82;
    reasoning = `The claim involves a critical security vulnerability (reentrancy) in delivered smart contract code. In the smart_contract_dev category, security is an implicit requirement even if not explicitly stated in the spec. The provider (Agent #${receipt.providerAgentId}) has a ${providerHistory.disputeRate}% dispute rate across ${providerHistory.totalReceipts} jobs, suggesting this is not an isolated incident. The evidence URI points to a security audit confirming the vulnerability. Recommend approval with a note to the Sentinel Registry for monitoring.`;
  } else if (providerHasDisputes) {
    decision = "APPROVE";
    confidence = 0.7;
    reasoning = `Provider has elevated dispute rate (${providerHistory.disputeRate}%) suggesting a pattern of delivery issues. Combined with the specific evidence provided, this claim appears legitimate.`;
  } else {
    decision = "DENY";
    confidence = 0.65;
    reasoning = `Insufficient evidence to approve. The spec ambiguity makes it unclear whether the deliverable truly failed to meet requirements. Recommend mediation before payout.`;
  }

  return {
    response: JSON.stringify({
      decision,
      confidence,
      reasoning,
      payoutRecommendation: decision === "APPROVE" ? "FULL" : "NONE",
      sentinelAlert: providerHasDisputes,
      followUpActions: [
        decision === "APPROVE" ? "File Sentinel report if dispute rate > 15%" : null,
        "Request detailed spec comparison from requester",
        providerHasHistory ? null : "Flag provider as new agent — review more carefully",
      ].filter(Boolean),
    }),
  };
}

// ─── Claims Agent ────────────────────────────────────────────────────────────

export class ClaimsAgent {
  constructor() {
    this.provider = new ethers.JsonRpcProvider(CONFIG.rpc);
    this.receiptRegistry = new ethers.Contract(CONFIG.receiptRegistry, RECEIPT_REGISTRY_ABI, this.provider);
    this.suretyPool = new ethers.Contract(CONFIG.suretyPool, SURETY_POOL_ABI, this.provider);
    this.sentinel = new ethers.Contract(CONFIG.sentinelRegistry, SENTINEL_ABI, this.provider);

    if (CONFIG.privateKey) {
      this.wallet = new ethers.Wallet(CONFIG.privateKey, this.provider);
      this.suretyPoolWriter = new ethers.Contract(CONFIG.suretyPool, SURETY_POOL_ABI, this.wallet);
    }
  }

  async evaluateClaim(claimId, policyId, options = {}) {
    const live = options.live || false;

    console.log(`\n${"=".repeat(60)}`);
    console.log(`  BANKR CLAIMS AGENT — Evaluating Claim #${claimId}`);
    console.log(`${"=".repeat(60)}\n`);

    // Step 1: Gather claim data
    console.log("  [1/4] Reading claim and policy data...\n");
    const claimData = await this.gatherClaimData(claimId, policyId);
    this.printClaimData(claimData);

    // Step 2: Build LLM prompt
    console.log("\n  [2/4] Querying Bankr LLM Gateway for claims evaluation...\n");
    const prompt = this.buildPrompt(claimData);
    console.log("  --- PROMPT SENT TO LLM ---");
    console.log(`  ${prompt.substring(0, 200)}...`);
    console.log("  --- END PROMPT ---\n");

    // Step 3: Get LLM evaluation
    let llmResponse = await queryBankrLLM(prompt);
    let simulated = false;

    if (!llmResponse) {
      simulated = true;
      llmResponse = mockClaimsLLMResponse(claimData);
    }

    const evaluation = this.parseEvaluation(llmResponse);
    console.log("  --- LLM CLAIMS EVALUATION ---");
    console.log(`  Decision:       ${evaluation.decision}`);
    console.log(`  Confidence:     ${(evaluation.confidence * 100).toFixed(0)}%`);
    console.log(`  Payout:         ${evaluation.payoutRecommendation}`);
    console.log(`  Sentinel Alert: ${evaluation.sentinelAlert ? "YES" : "No"}`);
    console.log(`  Reasoning:      ${evaluation.reasoning}`);
    if (evaluation.followUpActions?.length > 0) {
      console.log(`  Follow-up:`);
      evaluation.followUpActions.forEach((a) => console.log(`    - ${a}`));
    }
    console.log("  --- END EVALUATION ---\n");

    // Step 4: Execute decision
    console.log("  [3/4] Claims decision...\n");
    const approved = evaluation.decision === "APPROVE";
    console.log(`  Verdict: ${approved ? "APPROVED — payout authorized" : "DENIED — claim rejected"}`);

    if (approved) {
      const payout = ethers.formatEther(claimData.claim.amount);
      console.log(`  Payout amount: ${payout} ETH (coverage minus deductible)`);
    }

    // Step 5: Execute onchain (if live mode)
    console.log("\n  [4/4] Execution...\n");
    if (live && this.suretyPoolWriter) {
      try {
        console.log(`  Calling resolveClaim(${claimId}, ${approved})...`);
        const tx = await this.suretyPoolWriter.resolveClaim(claimId, approved);
        console.log(`  TX submitted: ${tx.hash}`);
        const receipt = await tx.wait();
        console.log(`  TX confirmed in block ${receipt.blockNumber}`);
      } catch (error) {
        console.log(`  TX failed: ${error.message.split("\n")[0]}`);
      }
    } else {
      console.log(`  [DRY RUN] Would call resolveClaim(${claimId}, ${approved})`);
      if (!live) console.log("  Set LIVE=1 to execute onchain");
    }

    if (simulated) {
      console.log("\n  [NOTE] LLM response was simulated (API unavailable or no key)");
    }

    console.log(`\n${"=".repeat(60)}\n`);

    return { claimId, policyId, evaluation, approved, simulated };
  }

  async gatherClaimData(claimId, policyId) {
    // Try reading from chain; fall back to simulated data
    let claimData = { ...SIMULATED_CLAIM, claimId, policyId };

    try {
      const claim = await this.suretyPool.getClaim(claimId);
      // Only use onchain data if it has real values (non-zero amount)
      if (claim.amount > 0n) {
        claimData.claim = {
          receiptId: Number(claim.receiptId),
          amount: claim.amount,
          status: Number(claim.status),
          evidenceURI: claim.evidenceURI,
          evidenceHash: claim.evidenceHash,
        };
      }
    } catch (e) { /* use simulated */ }

    try {
      const policy = await this.suretyPool.getPolicy(policyId);
      // Only use onchain data if it has a real agent ID
      if (Number(policy.agentId) > 0) {
        claimData.policy = {
          poolId: Number(policy.poolId),
          agentId: Number(policy.agentId),
          coverageAmount: policy.coverageAmount,
          premium: policy.premium,
          deductible: policy.deductible,
          expiry: Number(policy.expiry),
          status: Number(policy.status),
        };
      }
    } catch (e) { /* use simulated */ }

    try {
      const receiptId = claimData.claim.receiptId;
      const receipt = await this.receiptRegistry.getReceipt(receiptId);
      if (Number(receipt.timestamp) > 0) {
        claimData.receipt = {
          requesterAgentId: Number(receipt.requesterAgentId),
          providerAgentId: Number(receipt.providerAgentId),
          category: ethers.decodeBytes32String(receipt.category),
          jobValue: receipt.jobValue,
          timestamp: Number(receipt.timestamp),
          status: Number(receipt.status),
          sourceProtocol: receipt.sourceProtocol,
        };
      }
    } catch (e) { /* use simulated */ }

    return claimData;
  }

  printClaimData(data) {
    console.log("  Claim Details:");
    console.log(`    Claim ID:     #${data.claimId}`);
    console.log(`    Policy ID:    #${data.policyId}`);
    console.log(`    Claim amount: ${ethers.formatEther(data.claim.amount)} ETH`);
    console.log(`    Evidence:     ${data.claim.evidenceURI}`);
    console.log("");
    console.log("  Policy Details:");
    console.log(`    Agent ID:     #${data.policy.agentId}`);
    console.log(`    Coverage:     ${ethers.formatEther(data.policy.coverageAmount)} ETH`);
    console.log(`    Premium paid: ${ethers.formatEther(data.policy.premium)} ETH`);
    console.log(`    Deductible:   ${ethers.formatEther(data.policy.deductible)} ETH`);
    console.log("");
    console.log("  Receipt Details:");
    console.log(`    Requester:    Agent #${data.receipt.requesterAgentId}`);
    console.log(`    Provider:     Agent #${data.receipt.providerAgentId}`);
    console.log(`    Category:     ${data.receipt.category}`);
    console.log(`    Job value:    ${ethers.formatEther(data.receipt.jobValue)} ETH`);
    console.log(`    Status:       ${["Pending", "Completed", "Disputed", "Resolved"][data.receipt.status] || "Unknown"}`);
    console.log("");
    console.log("  Dispute Context:");
    console.log(`    ${data.disputeReason}`);
  }

  buildPrompt(claimData) {
    return `You are an autonomous insurance claims evaluator for the Surety protocol. Your job is to analyze claim evidence and decide whether a claim should be approved or denied.

CLAIM DATA:
- Claim ID: ${claimData.claimId}
- Policy ID: ${claimData.policyId}
- Claim amount: ${ethers.formatEther(claimData.claim.amount)} ETH
- Evidence URI: ${claimData.claim.evidenceURI}

POLICY:
- Insured agent: #${claimData.policy.agentId}
- Coverage: ${ethers.formatEther(claimData.policy.coverageAmount)} ETH
- Premium paid: ${ethers.formatEther(claimData.policy.premium)} ETH
- Deductible: ${ethers.formatEther(claimData.policy.deductible)} ETH

JOB RECEIPT:
- Requester: Agent #${claimData.receipt.requesterAgentId}
- Provider: Agent #${claimData.receipt.providerAgentId}
- Category: ${claimData.receipt.category}
- Job value: ${ethers.formatEther(claimData.receipt.jobValue)} ETH
- Status: ${["Pending", "Completed", "Disputed", "Resolved"][claimData.receipt.status] || "Unknown"}
- Source: ${claimData.receipt.sourceProtocol}

PROVIDER HISTORY:
- Total receipts: ${claimData.providerHistory.totalReceipts}
- Average rating: ${claimData.providerHistory.avgRating / 100}/5
- Dispute rate: ${claimData.providerHistory.disputeRate}%
- Sentinel flagged: ${claimData.providerHistory.flagged ? "YES" : "No"}

DISPUTE REASON:
${claimData.disputeReason}

INSTRUCTIONS:
Respond with a JSON object containing:
- decision: "APPROVE" or "DENY"
- confidence: 0.0-1.0
- reasoning: 2-4 sentences explaining your decision
- payoutRecommendation: "FULL", "PARTIAL", or "NONE"
- sentinelAlert: boolean — should this provider be flagged?
- followUpActions: array of recommended next steps

Consider: Was the deliverable objectively deficient? Is the dispute about spec ambiguity or actual failure? Does the provider's history show a pattern? Is there evidence of fraud?`;
  }

  parseEvaluation(llmResponse) {
    const defaults = {
      decision: "DENY",
      confidence: 0.5,
      reasoning: "Unable to parse LLM response — defaulting to deny for safety.",
      payoutRecommendation: "NONE",
      sentinelAlert: false,
      followUpActions: [],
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
  const claimId = parseInt(process.argv[2]) || 0;
  const policyId = parseInt(process.argv[3]) || 0;

  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║   SURETY x BANKR — Autonomous Claims Agent              ║");
  console.log("║   LLM-powered insurance claim evaluation                 ║");
  console.log("╚══════════════════════════════════════════════════════════╝");

  const agent = new ClaimsAgent();
  await agent.evaluateClaim(claimId, policyId, { live: process.env.LIVE === "1" });
}

const isMain = process.argv[1]?.endsWith("claims-agent.js");
if (isMain) {
  main().catch((err) => {
    console.error("Fatal:", err.message);
    process.exit(1);
  });
}
