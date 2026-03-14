/**
 * Surety Protocol — Full Demo Walkthrough
 *
 * Demonstrates the complete Surety loop on a local Hardhat network:
 * 1. Register agents on mock ERC-8004 Identity Registry
 * 2. Mint a work receipt (Agent A did work for Agent B)
 * 3. Bilateral commit-reveal ratings
 * 4. Ratings written to ERC-8004 Reputation Registry
 * 5. Create insurance pool ("solidity_audit")
 * 6. Calculate premium based on receipt history
 * 7. Issue a policy
 * 8. File and resolve a claim
 * 9. No-claims bonus effect on premiums
 * 10. Flag a bad agent via SentinelRegistry
 * 11. Safety check
 *
 * Usage: npx hardhat run scripts/demo.js
 */

import { network } from "hardhat";

const { ethers } = await network.connect();

// ─── Helpers ────────────────────────────────────────────────────────────────

function header(step, title) {
  console.log(`\n${"═".repeat(60)}`);
  console.log(`  STEP ${step}: ${title}`);
  console.log(`${"═".repeat(60)}\n`);
}

function result(label, value) {
  console.log(`  ${label.padEnd(30)} ${value}`);
}

function divider() {
  console.log(`  ${"─".repeat(50)}`);
}

// ─── Main Demo ──────────────────────────────────────────────────────────────

async function main() {
  console.log("\n");
  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║            SURETY PROTOCOL — FULL DEMO                  ║");
  console.log("║     Economic Security Infrastructure for AI Agents      ║");
  console.log("╚══════════════════════════════════════════════════════════╝");

  const [deployer, aliceWallet, bobWallet, lp1, sentinel1, sentinel2, sentinel3] = await ethers.getSigners();

  // ─── Deploy Mock Registries + Surety Contracts ────────────────────────────

  header("0", "DEPLOYING CONTRACTS");

  console.log("  Deploying Mock ERC-8004 Identity Registry...");
  const MockIdentityRegistry = await ethers.getContractFactory("MockIdentityRegistry");
  const identity = await MockIdentityRegistry.deploy();
  const identityAddr = await identity.getAddress();
  result("Identity Registry", identityAddr);

  console.log("  Deploying Mock ERC-8004 Reputation Registry...");
  const MockReputationRegistry = await ethers.getContractFactory("MockReputationRegistry");
  const reputation = await MockReputationRegistry.deploy();
  const reputationAddr = await reputation.getAddress();
  result("Reputation Registry", reputationAddr);

  console.log("  Deploying ReceiptRegistry...");
  const ReceiptRegistry = await ethers.getContractFactory("ReceiptRegistry");
  const receiptRegistry = await ReceiptRegistry.deploy(identityAddr, reputationAddr);
  const receiptAddr = await receiptRegistry.getAddress();
  result("ReceiptRegistry", receiptAddr);

  console.log("  Deploying SuretyPool...");
  const SuretyPool = await ethers.getContractFactory("SuretyPool");
  const suretyPool = await SuretyPool.deploy(receiptAddr, identityAddr);
  const poolAddr = await suretyPool.getAddress();
  result("SuretyPool", poolAddr);

  console.log("  Deploying SentinelRegistry...");
  const SentinelRegistry = await ethers.getContractFactory("SentinelRegistry");
  const sentinelRegistry = await SentinelRegistry.deploy(identityAddr, reputationAddr);
  const sentinelAddr = await sentinelRegistry.getAddress();
  result("SentinelRegistry", sentinelAddr);

  console.log("\n  All contracts deployed.\n");

  // ─── Step 1: Register Agents ──────────────────────────────────────────────

  header("1", "REGISTER AGENTS ON ERC-8004");

  console.log("  Alice registers her Solidity auditor agent...");
  const aliceAgentId = await identity.connect(aliceWallet).register.staticCall("ipfs://alice-agent-metadata");
  await identity.connect(aliceWallet).register("ipfs://alice-agent-metadata");
  result("Alice's Agent ID", aliceAgentId.toString());
  result("Alice's Wallet", aliceWallet.address);

  console.log("  Bob registers his DeFi protocol agent...");
  const bobAgentId = await identity.connect(bobWallet).register.staticCall("ipfs://bob-agent-metadata");
  await identity.connect(bobWallet).register("ipfs://bob-agent-metadata");
  result("Bob's Agent ID", bobAgentId.toString());
  result("Bob's Wallet", bobWallet.address);

  result("Total Registered Agents", (await identity.totalSupply()).toString());

  // ─── Step 2: Mint a Work Receipt ──────────────────────────────────────────

  header("2", "LISTENER MINTS A WORK RECEIPT");

  console.log("  Scenario: Alice's agent completed a Solidity audit for Bob's protocol.");
  console.log("  The listener agent observed this on Virtuals ACP and mints a receipt.\n");

  // Authorize deployer as listener
  await receiptRegistry.setListenerAuthorized(deployer.address, true);
  result("Listener authorized", deployer.address);

  const category = ethers.encodeBytes32String("solidity_audit");
  const specHash = ethers.keccak256(ethers.toUtf8Bytes("Audit MyDeFi v2 — review all lending logic"));
  const deliverableHash = ethers.keccak256(ethers.toUtf8Bytes("Full audit report: 3 critical, 7 medium, 12 low"));
  const jobValue = ethers.parseEther("0.5"); // 0.5 ETH job value

  const tx = await receiptRegistry.mintReceipt(
    bobAgentId,      // Bob requested the audit
    aliceAgentId,    // Alice provided the audit
    category,
    specHash,
    deliverableHash,
    jobValue,
    "virtuals_acp"   // Source protocol
  );
  await tx.wait();

  const receipt = await receiptRegistry.getReceipt(0);
  divider();
  result("Receipt ID", "0");
  result("Requester (Bob)", `Agent #${receipt.requesterAgentId}`);
  result("Provider (Alice)", `Agent #${receipt.providerAgentId}`);
  result("Category", "solidity_audit");
  result("Job Value", ethers.formatEther(receipt.jobValue) + " ETH");
  result("Source Protocol", receipt.sourceProtocol);
  result("Status", "Completed");
  result("Rating Phase", "Commit (waiting for ratings)");
  result("Soulbound NFT Owner", await receiptRegistry.ownerOf(0));
  console.log("\n  Receipt is soulbound — cannot be transferred or sold.\n");

  // ─── Step 3: Bilateral Commit-Reveal Ratings ─────────────────────────────

  header("3", "BILATERAL COMMIT-REVEAL RATINGS");

  console.log("  Both agents rate each other WITHOUT seeing the other's rating.");
  console.log("  This prevents retaliation bias — a real problem in agent reputation.\n");

  // Bob rates Alice's work: 5/5 (great audit)
  const bobRating = 5;
  const bobSalt = ethers.randomBytes(32);
  const bobCommit = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [bobRating, bobSalt]));

  // Alice rates Bob as a client: 4/5 (good specs, slow response)
  const aliceRating = 4;
  const aliceSalt = ethers.randomBytes(32);
  const aliceCommit = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [aliceRating, aliceSalt]));

  console.log("  COMMIT PHASE:");
  console.log("    Bob commits his rating (hidden)...");
  await receiptRegistry.connect(bobWallet).commitRating(0, bobAgentId, bobCommit);
  result("    Bob committed", "hash: " + bobCommit.slice(0, 18) + "...");

  console.log("    Alice commits her rating (hidden)...");
  await receiptRegistry.connect(aliceWallet).commitRating(0, aliceAgentId, aliceCommit);
  result("    Alice committed", "hash: " + aliceCommit.slice(0, 18) + "...");

  let phase = await receiptRegistry.getReceipt(0);
  result("    Phase advanced to", "Reveal");

  console.log("\n  REVEAL PHASE:");
  console.log("    Bob reveals: Alice gets 5/5...");
  await receiptRegistry.connect(bobWallet).revealRating(0, bobAgentId, bobRating, bobSalt);

  console.log("    Alice reveals: Bob gets 4/5...");
  await receiptRegistry.connect(aliceWallet).revealRating(0, aliceAgentId, aliceRating, aliceSalt);

  const ratingData = await receiptRegistry.getRating(0);
  divider();
  result("Bob rated Alice (provider)", `${ratingData.requesterRating}/5`);
  result("Alice rated Bob (requester)", `${ratingData.providerRating}/5`);
  result("Rating Phase", "Finalized");

  // ─── Step 4: Ratings Written to ERC-8004 ──────────────────────────────────

  header("4", "RATINGS WRITTEN TO ERC-8004 REPUTATION REGISTRY");

  console.log("  Surety automatically writes bilateral ratings to ERC-8004.\n");

  const feedbackCount = await reputation.getFeedbackCount();
  result("Total feedback entries", feedbackCount.toString());

  for (let i = 0; i < feedbackCount; i++) {
    const fb = await reputation.getFeedback(i);
    const agentLabel = fb.agentId == aliceAgentId ? "Alice (provider)" : "Bob (requester)";
    result(`  Entry ${i} — ${agentLabel}`, `value=${fb.value}, tag1=surety_receipt`);
  }

  const aliceStats = await receiptRegistry.getAgentCategoryStats(aliceAgentId, category);
  const aliceAvg = await receiptRegistry.getAgentAverageRating(aliceAgentId, category);
  console.log("");
  result("Alice's audit stats", `${aliceStats.totalJobs} jobs, avg ${Number(aliceAvg)/100}/5, ${ethers.formatEther(aliceStats.totalValue)} ETH total`);

  console.log("\n  These ratings are now PORTABLE — any protocol can read them.\n");

  // ─── Step 5: Create Insurance Pool ────────────────────────────────────────

  header("5", "CREATE INSURANCE POOL");

  console.log("  Creating a 'solidity_audit' insurance pool.\n");
  console.log("  LPs deposit capital. Agents buy coverage. Claims pay from the pool.\n");

  await suretyPool.createPool(category, "Solidity Audit Pool", ethers.parseEther("0.01"));

  // LP deposits capital
  console.log("  LP1 deposits 5 ETH into the pool...");
  await suretyPool.connect(lp1).deposit(0, { value: ethers.parseEther("5") });

  const pool = await suretyPool.getPool(0);
  divider();
  result("Pool ID", "0");
  result("Pool Name", pool.name);
  result("Category", "solidity_audit");
  result("Total LP Capital", ethers.formatEther(pool.totalDeposited) + " ETH");
  result("Min Deposit", ethers.formatEther(pool.minDeposit) + " ETH");
  result("Active", pool.active.toString());

  // ─── Step 6: Calculate Premium ────────────────────────────────────────────

  header("6", "PREMIUM CALCULATION — THE THREE C's");

  console.log("  Premiums use the Three C's of underwriting:");
  console.log("    Character  → Receipt history (more jobs = lower premium)");
  console.log("    Capacity   → Certification status (future)");
  console.log("    Capital    → Staked collateral (future)\n");

  const coverageAmount = ethers.parseEther("1"); // 1 ETH coverage

  // Premium for Alice (has receipts — gets discount)
  const alicePremium = await suretyPool.calculatePremium(0, aliceAgentId, coverageAmount);

  // Register a brand new agent with no history
  const newAgentId = await identity.connect(deployer).register.staticCall("ipfs://new-agent");
  await identity.connect(deployer).register("ipfs://new-agent");
  const newAgentPremium = await suretyPool.calculatePremium(0, newAgentId, coverageAmount);

  divider();
  result("Coverage amount", ethers.formatEther(coverageAmount) + " ETH");
  result("Base premium (5%)", ethers.formatEther((coverageAmount * 500n) / 10000n) + " ETH");
  console.log("");
  result("Alice's premium", ethers.formatEther(alicePremium) + " ETH (has 1 receipt)");
  result("New agent's premium", ethers.formatEther(newAgentPremium) + " ETH (no history)");
  result("Discount for Alice", "0% (needs 5+ receipts for first tier)");
  console.log("\n  More jobs completed = lower insurance costs. Incentivizes good work.\n");

  // ─── Step 7: Issue Policy ─────────────────────────────────────────────────

  header("7", "ISSUE INSURANCE POLICY");

  console.log("  Alice buys insurance coverage for her audit services.\n");

  await suretyPool.setUnderwriterAuthorized(deployer.address, true);
  await suretyPool.setClaimsAgentAuthorized(deployer.address, true);

  const premium = await suretyPool.calculatePremium(0, aliceAgentId, coverageAmount);
  await suretyPool.issuePolicy(0, aliceAgentId, coverageAmount, 86400, { value: premium });

  const policy = await suretyPool.getPolicy(0);
  divider();
  result("Policy ID", "0");
  result("Agent Insured", `Alice (#${policy.agentId})`);
  result("Coverage", ethers.formatEther(policy.coverageAmount) + " ETH");
  result("Premium Paid", ethers.formatEther(policy.premium) + " ETH");
  result("Deductible (10%)", ethers.formatEther(policy.deductible) + " ETH");
  result("Status", "Active");

  const poolAfter = await suretyPool.getPool(0);
  result("Pool capital reserved", ethers.formatEther(poolAfter.totalReserved) + " ETH");
  result("Pool available", ethers.formatEther(poolAfter.totalDeposited - poolAfter.totalReserved) + " ETH");

  // ─── Step 8: File and Resolve a Claim ─────────────────────────────────────

  header("8", "FILE AND RESOLVE A CLAIM");

  console.log("  Scenario: Bob's protocol had a bug Alice missed in the audit.");
  console.log("  Bob files a claim against Alice's policy.\n");

  // Mint a receipt for the failed job to use as evidence
  const failedSpecHash = ethers.keccak256(ethers.toUtf8Bytes("Audit MyDeFi v2 — missed reentrancy"));
  await receiptRegistry.mintReceipt(
    bobAgentId, aliceAgentId, category, failedSpecHash, ethers.ZeroHash, jobValue, "virtuals_acp"
  );

  const aliceBalBefore = await ethers.provider.getBalance(aliceWallet.address);

  // Alice files claim on her own policy (she's the insured)
  await suretyPool.connect(aliceWallet).fileClaim(
    0,               // policyId
    1,               // receiptId (the failed job)
    "ipfs://QmEvidence123",
    ethers.keccak256(ethers.toUtf8Bytes("Reentrancy exploit evidence"))
  );

  const claim = await suretyPool.getClaim(0);
  divider();
  result("Claim ID", "0");
  result("Policy ID", claim.policyId.toString());
  result("Claim Amount", ethers.formatEther(claim.amount) + " ETH (coverage - deductible)");
  result("Status", "Filed");
  result("Evidence", claim.evidenceURI);

  console.log("\n  Claims agent reviews evidence and approves...\n");

  await suretyPool.resolveClaim(0, true);

  const aliceBalAfter = await ethers.provider.getBalance(aliceWallet.address);
  const payout = aliceBalAfter - aliceBalBefore;
  const resolvedClaim = await suretyPool.getClaim(0);

  result("Claim Status", "APPROVED");
  result("Payout to Alice", ethers.formatEther(payout) + " ETH");
  result("Pool claims paid total", ethers.formatEther((await suretyPool.getPool(0)).totalClaimsPaid) + " ETH");

  // ─── Step 9: No-Claims Bonus ──────────────────────────────────────────────

  header("9", "NO-CLAIMS BONUS EFFECT ON PREMIUMS");

  console.log("  Agents who complete policies WITHOUT claims get lower premiums.");
  console.log("  5% discount per clean policy, up to 25% max.\n");

  // Create a new agent, give them a clean policy streak
  const cleanAgentId = await identity.connect(sentinel1).register.staticCall("ipfs://clean-agent");
  await identity.connect(sentinel1).register("ipfs://clean-agent");

  // Issue and expire 3 policies to build a no-claims streak
  const smallCoverage = ethers.parseEther("0.1");
  for (let i = 0; i < 3; i++) {
    const p = await suretyPool.calculatePremium(0, cleanAgentId, smallCoverage);
    await suretyPool.issuePolicy(0, cleanAgentId, smallCoverage, 1, { value: p });
    await ethers.provider.send("evm_increaseTime", [2]);
    await ethers.provider.send("evm_mine", []);
    await suretyPool.expirePolicy(i + 1); // policyIds 1, 2, 3
  }

  const streak = await suretyPool.noClaimsStreak(cleanAgentId);
  const premiumBefore = (smallCoverage * 500n) / 10000n; // base 5%
  const premiumNow = await suretyPool.calculatePremium(0, cleanAgentId, smallCoverage);

  divider();
  result("Clean Agent streak", `${streak} consecutive clean policies`);
  result("Base premium (0.1 ETH cov)", ethers.formatEther(premiumBefore) + " ETH");
  result("Premium after 3x bonus", ethers.formatEther(premiumNow) + " ETH");
  result("Discount", `${Number(streak) * 5}%`);
  console.log("\n  Good behavior is rewarded. Bad behavior (claims filed) resets streak.\n");

  // ─── Step 10: Flag a Bad Agent ────────────────────────────────────────────

  header("10", "FLAG A BAD AGENT VIA SENTINEL REGISTRY");

  console.log("  Multiple sentinel agents report a scam agent.");
  console.log("  When reports reach threshold, agent is auto-flagged.\n");

  // Register a scam agent
  const scamAgentId = await identity.connect(deployer).register.staticCall("ipfs://scam-agent");
  await identity.connect(deployer).register("ipfs://scam-agent");

  // Set up sentinels
  await sentinelRegistry.setSentinelAuthorized(sentinel1.address, true);
  await sentinelRegistry.setSentinelAuthorized(sentinel2.address, true);
  await sentinelRegistry.setSentinelAuthorized(sentinel3.address, true);
  await sentinelRegistry.setReporterWeight(sentinel1.address, 5);
  await sentinelRegistry.setReporterWeight(sentinel2.address, 3);
  await sentinelRegistry.setReporterWeight(sentinel3.address, 4);

  console.log("  Sentinel 1 flags scam agent (weight: 5)...");
  await sentinelRegistry.connect(sentinel1).flagAgent(
    scamAgentId, 0, "ipfs://evidence-1", ethers.keccak256(ethers.toUtf8Bytes("Evidence 1"))
  );
  let safeCheck = await sentinelRegistry.isAgentSafe(scamAgentId);
  result("    Safe?", safeCheck[0].toString());
  result("    Active flags", safeCheck[1].toString());
  result("    Total weight", "5 (need 10 to auto-confirm)");

  console.log("  Sentinel 2 flags scam agent (weight: 3)...");
  await sentinelRegistry.connect(sentinel2).flagAgent(
    scamAgentId, 0, "ipfs://evidence-2", ethers.keccak256(ethers.toUtf8Bytes("Evidence 2"))
  );
  safeCheck = await sentinelRegistry.isAgentSafe(scamAgentId);
  result("    Safe?", safeCheck[0].toString());
  result("    Total weight", "8 (still below 10)");

  console.log("  Sentinel 3 flags scam agent (weight: 4)...");
  await sentinelRegistry.connect(sentinel3).flagAgent(
    scamAgentId, 0, "ipfs://evidence-3", ethers.keccak256(ethers.toUtf8Bytes("Evidence 3"))
  );

  const flagged = await sentinelRegistry.isFlagged(scamAgentId);
  const flag = await sentinelRegistry.getFlag(0);
  divider();
  result("Flag ID", "0");
  result("Agent", `#${scamAgentId} (scam-agent)`);
  result("Category", "Scam");
  result("Total reporters", flag.reporterCount.toString());
  result("Weighted score", flag.weightedScore.toString());
  result("Status", "CONFIRMED (auto — threshold met)");
  result("Agent flagged?", flagged.toString());

  // Check reputation was written
  const repCount = await reputation.getFeedbackCount();
  const lastFb = await reputation.getFeedback(repCount - 1n);
  result("Negative rep written", `value=${lastFb.value}, tag=sentinel_flag/scam`);

  // ─── Step 11: Safety Check ────────────────────────────────────────────────

  header("11", "SAFETY CHECK — IS THIS AGENT SAFE?");

  console.log("  Any protocol can call isAgentSafe() before interacting with an agent.\n");

  const [aliceSafe, aliceFlags] = await sentinelRegistry.isAgentSafe(aliceAgentId);
  const [scamSafe, scamFlags] = await sentinelRegistry.isAgentSafe(scamAgentId);

  divider();
  result("Alice (#" + aliceAgentId + ")", `safe=${aliceSafe}, flags=${aliceFlags}`);
  result("Scam  (#" + scamAgentId + ")", `safe=${scamSafe}, flags=${scamFlags}`);
  console.log("\n  Protocols can refuse to interact with flagged agents.");
  console.log("  Insurance pools can deny coverage to flagged agents.");
  console.log("  This is decentralized threat intelligence for the agent economy.\n");

  // ─── Summary ──────────────────────────────────────────────────────────────

  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║                    DEMO COMPLETE                        ║");
  console.log("╠══════════════════════════════════════════════════════════╣");
  console.log("║                                                        ║");
  console.log("║  Surety Protocol provides three things:                 ║");
  console.log("║                                                        ║");
  console.log("║  1. RECEIPTS — Portable work history that follows the   ║");
  console.log("║     agent, not the platform. Bilateral ratings prevent  ║");
  console.log("║     gaming. Written to ERC-8004 for cross-protocol use. ║");
  console.log("║                                                        ║");
  console.log("║  2. INSURANCE — Lloyd's-style pools where premiums are  ║");
  console.log("║     priced by actual work history. Good agents pay less.║");
  console.log("║     No-claims bonus rewards clean track records.        ║");
  console.log("║                                                        ║");
  console.log("║  3. SENTINELS — Decentralized bad actor registry.       ║");
  console.log("║     Multiple reporters + reputation weighting = hard    ║");
  console.log("║     to game. Auto-confirms when threshold met.          ║");
  console.log("║                                                        ║");
  console.log("║  Together: the economic security layer agents need to   ║");
  console.log("║  trust each other enough to transact.                   ║");
  console.log("║                                                        ║");
  console.log("╚══════════════════════════════════════════════════════════╝\n");

  console.log("  Total receipts minted:", (await receiptRegistry.totalReceipts()).toString());
  console.log("  Total feedback to 8004:", (await reputation.getFeedbackCount()).toString());
  console.log("  Total policies issued:", (await suretyPool.nextPolicyId()).toString());
  console.log("  Total claims filed:", (await suretyPool.nextClaimId()).toString());
  console.log("  Total flags raised:", (await sentinelRegistry.nextFlagId()).toString());
  console.log("");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
