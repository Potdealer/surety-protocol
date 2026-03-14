/**
 * Deploy Surety Protocol to Base Sepolia
 *
 * Usage: npx hardhat run scripts/deploy.js --network baseSepolia
 *
 * Deploys:
 *   1. ReceiptRegistry (connected to real ERC-8004 registries)
 *   2. SuretyPool (connected to ReceiptRegistry + Identity)
 *   3. SentinelRegistry (connected to real ERC-8004 registries)
 *
 * Then sets up:
 *   - Deployer as authorized listener (ReceiptRegistry)
 *   - "solidity_audit" pool on SuretyPool
 *   - Deployer as authorized underwriter + claims agent (SuretyPool)
 */

import { network } from "hardhat";

const { ethers } = await network.connect();

// Real ERC-8004 registry addresses on Base (and Base Sepolia)
const IDENTITY_REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";
const REPUTATION_REGISTRY = "0x8004BAa17C55a88189AE136b182e5fdA19dE9b63";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying Surety Protocol with:", deployer.address);
  console.log("Balance:", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "ETH\n");

  // Helper: wait between deploys to avoid nonce issues on public RPCs
  const pause = (ms) => new Promise(r => setTimeout(r, ms));

  // 1. Deploy ReceiptRegistry
  console.log("Deploying ReceiptRegistry...");
  const ReceiptRegistry = await ethers.getContractFactory("ReceiptRegistry");
  const receiptRegistry = await ReceiptRegistry.deploy(IDENTITY_REGISTRY, REPUTATION_REGISTRY);
  await receiptRegistry.waitForDeployment();
  const receiptAddr = await receiptRegistry.getAddress();
  console.log("  ReceiptRegistry:", receiptAddr);

  await pause(3000);

  // 2. Deploy SuretyPool
  console.log("Deploying SuretyPool...");
  const SuretyPool = await ethers.getContractFactory("SuretyPool");
  const suretyPool = await SuretyPool.deploy(receiptAddr, IDENTITY_REGISTRY);
  await suretyPool.waitForDeployment();
  const poolAddr = await suretyPool.getAddress();
  console.log("  SuretyPool:", poolAddr);

  await pause(3000);

  // 3. Deploy SentinelRegistry
  console.log("Deploying SentinelRegistry...");
  const SentinelRegistry = await ethers.getContractFactory("SentinelRegistry");
  const sentinelRegistry = await SentinelRegistry.deploy(IDENTITY_REGISTRY, REPUTATION_REGISTRY);
  await sentinelRegistry.waitForDeployment();
  const sentinelAddr = await sentinelRegistry.getAddress();
  console.log("  SentinelRegistry:", sentinelAddr);

  console.log("\n--- Setting up roles ---\n");

  // Authorize deployer as listener on ReceiptRegistry
  console.log("Authorizing deployer as listener...");
  const tx1 = await receiptRegistry.setListenerAuthorized(deployer.address, true);
  await tx1.wait();
  console.log("  Done.");

  // Create a "solidity_audit" pool
  const category = ethers.encodeBytes32String("solidity_audit");
  console.log("Creating 'solidity_audit' pool...");
  const tx2 = await suretyPool.createPool(category, "Solidity Audit Pool", ethers.parseEther("0.001"));
  await tx2.wait();
  console.log("  Pool 0 created.");

  // Authorize deployer as underwriter
  console.log("Authorizing deployer as underwriter...");
  const tx3 = await suretyPool.setUnderwriterAuthorized(deployer.address, true);
  await tx3.wait();
  console.log("  Done.");

  // Authorize deployer as claims agent
  console.log("Authorizing deployer as claims agent...");
  const tx4 = await suretyPool.setClaimsAgentAuthorized(deployer.address, true);
  await tx4.wait();
  console.log("  Done.");

  console.log("\n=== Surety Protocol Deployed ===\n");
  console.log("ReceiptRegistry:  ", receiptAddr);
  console.log("SuretyPool:       ", poolAddr);
  console.log("SentinelRegistry: ", sentinelAddr);
  console.log("\nIdentity Registry (ERC-8004):", IDENTITY_REGISTRY);
  console.log("Reputation Registry (ERC-8004):", REPUTATION_REGISTRY);
  console.log("\nDeployer roles: listener, underwriter, claims agent");
  console.log("Pool 0: solidity_audit (min deposit: 0.001 ETH)");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
