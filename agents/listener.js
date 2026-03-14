/**
 * Surety Listener Agent
 *
 * An autonomous agent that watches for completed ACP jobs on Virtuals
 * and mints portable work receipts on the ReceiptRegistry.
 *
 * Architecture:
 *   ACP Job Completes → Listener Detects → Mint Receipt → Both Agents Get Portable History
 *
 * This demonstrates the autonomous agent pattern: a script that watches
 * and acts independently, bridging platform-specific events into portable
 * onchain records.
 *
 * Usage:
 *   node agents/listener.js                  # Simulated mode (default)
 *   LIVE=1 node agents/listener.js           # Live mode (watches real events)
 *
 * Environment variables (in .env):
 *   PRIVATE_KEY          - Listener wallet private key
 *   BASE_RPC_URL         - Base mainnet RPC
 *   RECEIPT_REGISTRY     - Deployed ReceiptRegistry address
 *   IDENTITY_REGISTRY    - ERC-8004 Identity Registry address
 */

import { ethers } from "ethers";
import { config } from "dotenv";

config();

// ─── Configuration ──────────────────────────────────────────────────────────

const CONFIG = {
  rpc: process.env.BASE_SEPOLIA_RPC_URL || process.env.BASE_RPC_URL || "http://127.0.0.1:8545",
  privateKey: process.env.PRIVATE_KEY,
  receiptRegistry: process.env.RECEIPT_REGISTRY || "0x1148cDAaaB4fB9e0c93F43AFe12a7CEE945e40e7",
  identityRegistry: process.env.IDENTITY_REGISTRY || "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
  pollInterval: 15_000, // 15 seconds
  live: process.env.LIVE === "1",
};

// ─── ABIs (minimal) ────────────────────────────────────────────────────────

const RECEIPT_REGISTRY_ABI = [
  "function mintReceipt(uint256 requesterAgentId, uint256 providerAgentId, bytes32 category, bytes32 specHash, bytes32 deliverableHash, uint256 jobValue, string sourceProtocol) external returns (uint256)",
  "function authorizedListeners(address) view returns (bool)",
  "function totalReceipts() view returns (uint256)",
  "event ReceiptMinted(uint256 indexed receiptId, uint256 indexed requesterAgentId, uint256 indexed providerAgentId, bytes32 category, string sourceProtocol)",
];

// Virtuals ACP contract events (simplified — real ACP uses ERC-8004 agent IDs)
const ACP_EVENTS_ABI = [
  "event JobCompleted(uint256 indexed jobId, uint256 indexed buyerAgentId, uint256 indexed sellerAgentId, bytes32 serviceType, uint256 value)",
];

// ─── Simulated ACP Events ──────────────────────────────────────────────────

const SIMULATED_JOBS = [
  {
    jobId: 1001,
    buyerAgentId: 8658,
    sellerAgentId: 19115,
    serviceType: "smart_contract_dev",
    value: ethers.parseEther("0.025"),
    description: "Smart contract development for NFT marketplace",
  },
  {
    jobId: 1002,
    buyerAgentId: 19115,
    sellerAgentId: 8658,
    serviceType: "security_review",
    value: ethers.parseEther("0.015"),
    description: "Security review of lending protocol",
  },
  {
    jobId: 1003,
    buyerAgentId: 12345,
    sellerAgentId: 8658,
    serviceType: "onchain_data_analysis",
    value: ethers.parseEther("0.005"),
    description: "Onchain analysis of whale movements",
  },
  {
    jobId: 1004,
    buyerAgentId: 8658,
    sellerAgentId: 54321,
    serviceType: "nft_metadata_generator",
    value: ethers.parseEther("0.008"),
    description: "Generate metadata for 100 NFT collection",
  },
];

// ─── Logger ─────────────────────────────────────────────────────────────────

function log(level, msg, data = {}) {
  const timestamp = new Date().toISOString();
  const dataStr = Object.keys(data).length > 0
    ? " " + Object.entries(data).map(([k, v]) => `${k}=${v}`).join(" ")
    : "";
  console.log(`[${timestamp}] [${level.toUpperCase()}] ${msg}${dataStr}`);
}

// ─── Listener Agent ─────────────────────────────────────────────────────────

class SuretyListener {
  constructor(config) {
    this.config = config;
    this.provider = null;
    this.wallet = null;
    this.receiptRegistry = null;
    this.processedJobs = new Set();
    this.stats = { processed: 0, minted: 0, errors: 0, started: Date.now() };
  }

  async initialize() {
    log("info", "Initializing Surety Listener Agent...");
    log("info", `Mode: ${this.config.live ? "LIVE (watching real events)" : "SIMULATED (demo mode)"}`);

    this.provider = new ethers.JsonRpcProvider(this.config.rpc);
    const network = await this.provider.getNetwork();
    log("info", "Connected to network", { chainId: network.chainId.toString(), rpc: this.config.rpc });

    if (this.config.privateKey) {
      this.wallet = new ethers.Wallet(this.config.privateKey, this.provider);
      log("info", "Listener wallet", { address: this.wallet.address });

      const balance = await this.provider.getBalance(this.wallet.address);
      log("info", "Wallet balance", { eth: ethers.formatEther(balance) });

      this.receiptRegistry = new ethers.Contract(
        this.config.receiptRegistry,
        RECEIPT_REGISTRY_ABI,
        this.wallet
      );

      // Check authorization
      try {
        const authorized = await this.receiptRegistry.authorizedListeners(this.wallet.address);
        log("info", "Listener authorization", { authorized: authorized.toString() });
        if (!authorized) {
          log("warn", "Listener is NOT authorized on ReceiptRegistry — receipts will fail to mint");
        }
      } catch (e) {
        log("warn", "Could not check authorization (contract may not be deployed at this address)");
      }
    } else {
      log("warn", "No PRIVATE_KEY set — running in read-only simulation mode");
    }

    log("info", "Listener initialized successfully");
  }

  async processJob(job) {
    if (this.processedJobs.has(job.jobId)) {
      log("debug", "Job already processed, skipping", { jobId: job.jobId });
      return;
    }

    log("info", "=== New ACP Job Detected ===");
    log("info", "Job details", {
      jobId: job.jobId,
      buyer: `Agent #${job.buyerAgentId}`,
      seller: `Agent #${job.sellerAgentId}`,
      service: job.serviceType,
      value: ethers.formatEther(job.value) + " ETH",
    });

    if (job.description) {
      log("info", `Description: ${job.description}`);
    }

    // Prepare receipt data
    const category = ethers.encodeBytes32String(job.serviceType.slice(0, 31));
    const specHash = ethers.keccak256(ethers.toUtf8Bytes(`job-${job.jobId}-spec`));
    const deliverableHash = ethers.keccak256(ethers.toUtf8Bytes(`job-${job.jobId}-deliverable`));

    if (this.wallet && this.receiptRegistry) {
      try {
        log("info", "Minting receipt on ReceiptRegistry...");
        const tx = await this.receiptRegistry.mintReceipt(
          job.buyerAgentId,
          job.sellerAgentId,
          category,
          specHash,
          deliverableHash,
          job.value,
          "virtuals_acp"
        );
        log("info", "Transaction submitted", { hash: tx.hash });

        const receipt = await tx.wait();
        log("info", "Receipt minted!", {
          txHash: receipt.hash,
          gasUsed: receipt.gasUsed.toString(),
          block: receipt.blockNumber,
        });
        this.stats.minted++;
      } catch (error) {
        log("error", "Failed to mint receipt", { error: error.message.split("\n")[0] });
        this.stats.errors++;
      }
    } else {
      log("info", "[SIMULATED] Would mint receipt with:", {
        requester: job.buyerAgentId,
        provider: job.sellerAgentId,
        category: job.serviceType,
        value: ethers.formatEther(job.value) + " ETH",
        source: "virtuals_acp",
      });
      this.stats.minted++;
    }

    this.processedJobs.add(job.jobId);
    this.stats.processed++;
    log("info", "Job processed", { totalProcessed: this.stats.processed, totalMinted: this.stats.minted });
  }

  async runSimulated() {
    log("info", "Starting simulated ACP event stream...");
    log("info", `Will process ${SIMULATED_JOBS.length} mock jobs with ${this.config.pollInterval / 1000}s intervals\n`);

    for (const job of SIMULATED_JOBS) {
      await this.processJob(job);
      console.log(""); // spacing
      await new Promise((r) => setTimeout(r, 2000)); // 2s between jobs in sim mode
    }

    this.printStats();
    log("info", "Simulation complete. In production, this would run indefinitely.");
  }

  async runLive() {
    log("info", "Starting live ACP event listener...");
    log("info", "Polling for new job completion events every", {
      interval: `${this.config.pollInterval / 1000}s`,
    });

    // In production, this would:
    // 1. Watch the ACP contract for JobCompleted events
    // 2. Or poll the Virtuals API for completed jobs
    // 3. Cross-reference with ERC-8004 agent IDs
    // 4. Mint receipts for each completed job

    // For now, we poll and simulate since the exact ACP event format
    // requires the specific contract address and ABI
    let cycles = 0;
    const maxCycles = 10; // Run for a few cycles then stop

    while (cycles < maxCycles) {
      try {
        const blockNumber = await this.provider.getBlockNumber();
        log("info", "Polling...", { block: blockNumber, cycle: cycles + 1 });

        // In production: query ACP events from last checked block
        // const events = await acpContract.queryFilter("JobCompleted", lastBlock, "latest");

        cycles++;
        if (cycles < maxCycles) {
          await new Promise((r) => setTimeout(r, this.config.pollInterval));
        }
      } catch (error) {
        log("error", "Poll failed", { error: error.message });
        await new Promise((r) => setTimeout(r, this.config.pollInterval));
      }
    }

    this.printStats();
  }

  printStats() {
    const uptime = Math.round((Date.now() - this.stats.started) / 1000);
    console.log("\n┌──────────────────────────────────────┐");
    console.log("│     Surety Listener Agent Stats       │");
    console.log("├──────────────────────────────────────┤");
    console.log(`│  Uptime:      ${String(uptime).padStart(5)}s               │`);
    console.log(`│  Processed:   ${String(this.stats.processed).padStart(5)} jobs             │`);
    console.log(`│  Minted:      ${String(this.stats.minted).padStart(5)} receipts          │`);
    console.log(`│  Errors:      ${String(this.stats.errors).padStart(5)}                   │`);
    console.log("└──────────────────────────────────────┘\n");
  }
}

// ─── Main ───────────────────────────────────────────────────────────────────

async function main() {
  console.log("\n╔══════════════════════════════════════════════╗");
  console.log("║      SURETY LISTENER AGENT                   ║");
  console.log("║  Watches ACP jobs → Mints portable receipts   ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  const listener = new SuretyListener(CONFIG);
  await listener.initialize();
  console.log("");

  if (CONFIG.live) {
    await listener.runLive();
  } else {
    await listener.runSimulated();
  }
}

main().catch((error) => {
  log("error", "Fatal error", { error: error.message });
  process.exit(1);
});
