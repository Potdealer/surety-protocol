/**
 * Deploy just SentinelRegistry (ReceiptRegistry and SuretyPool already deployed)
 */
import { network } from "hardhat";

const { ethers } = await network.connect();

const IDENTITY_REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";
const REPUTATION_REGISTRY = "0x8004BAa17C55a88189AE136b182e5fdA19dE9b63";

// Already deployed
const RECEIPT_REGISTRY = "0x1148cDAaaB4fB9e0c93F43AFe12a7CEE945e40e7";
const SURETY_POOL = "0xa66CBD3D1ABFD706C0F9E0AEDfFB5a818790c920";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying SentinelRegistry with:", deployer.address);
  console.log("Balance:", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "ETH\n");

  const SentinelRegistry = await ethers.getContractFactory("SentinelRegistry");
  const sentinelRegistry = await SentinelRegistry.deploy(IDENTITY_REGISTRY, REPUTATION_REGISTRY);
  await sentinelRegistry.waitForDeployment();
  const sentinelAddr = await sentinelRegistry.getAddress();
  console.log("SentinelRegistry:", sentinelAddr);

  console.log("\nNow setting up roles on previously deployed contracts...\n");

  // Set up ReceiptRegistry
  const receiptRegistry = await ethers.getContractAt("ReceiptRegistry", RECEIPT_REGISTRY);
  console.log("Authorizing deployer as listener...");
  const tx1 = await receiptRegistry.setListenerAuthorized(deployer.address, true);
  await tx1.wait();
  console.log("  Done.");

  await new Promise(r => setTimeout(r, 3000));

  // Set up SuretyPool
  const suretyPool = await ethers.getContractAt("SuretyPool", SURETY_POOL);
  const category = ethers.encodeBytes32String("solidity_audit");
  console.log("Creating 'solidity_audit' pool...");
  const tx2 = await suretyPool.createPool(category, "Solidity Audit Pool", ethers.parseEther("0.001"));
  await tx2.wait();
  console.log("  Pool 0 created.");

  await new Promise(r => setTimeout(r, 3000));

  console.log("Authorizing deployer as underwriter...");
  const tx3 = await suretyPool.setUnderwriterAuthorized(deployer.address, true);
  await tx3.wait();
  console.log("  Done.");

  await new Promise(r => setTimeout(r, 3000));

  console.log("Authorizing deployer as claims agent...");
  const tx4 = await suretyPool.setClaimsAgentAuthorized(deployer.address, true);
  await tx4.wait();
  console.log("  Done.");

  console.log("\n=== Surety Protocol Fully Deployed ===\n");
  console.log("ReceiptRegistry:  ", RECEIPT_REGISTRY);
  console.log("SuretyPool:       ", SURETY_POOL);
  console.log("SentinelRegistry: ", sentinelAddr);
  console.log("\nIdentity Registry (ERC-8004):", IDENTITY_REGISTRY);
  console.log("Reputation Registry (ERC-8004):", REPUTATION_REGISTRY);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
