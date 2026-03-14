/**
 * Set up roles on deployed contracts (retry-friendly)
 */
import { network } from "hardhat";

const { ethers } = await network.connect();

const RECEIPT_REGISTRY = "0x1148cDAaaB4fB9e0c93F43AFe12a7CEE945e40e7";
const SURETY_POOL = "0xa66CBD3D1ABFD706C0F9E0AEDfFB5a818790c920";

const pause = (ms) => new Promise(r => setTimeout(r, ms));

async function sendWithRetry(fn, label) {
  for (let i = 0; i < 3; i++) {
    try {
      console.log(`${label}...`);
      const tx = await fn();
      await tx.wait();
      console.log(`  Done. TX: ${tx.hash}`);
      return;
    } catch (e) {
      console.log(`  Attempt ${i+1} failed: ${e.message.split('\n')[0]}`);
      await pause(5000);
    }
  }
  console.log(`  FAILED after 3 attempts: ${label}`);
}

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Setting up roles with:", deployer.address);
  console.log("Balance:", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "ETH\n");

  const receiptRegistry = await ethers.getContractAt("ReceiptRegistry", RECEIPT_REGISTRY);
  const suretyPool = await ethers.getContractAt("SuretyPool", SURETY_POOL);

  await sendWithRetry(
    () => receiptRegistry.setListenerAuthorized(deployer.address, true),
    "Authorizing deployer as listener"
  );
  await pause(5000);

  const category = ethers.encodeBytes32String("solidity_audit");
  await sendWithRetry(
    () => suretyPool.createPool(category, "Solidity Audit Pool", ethers.parseEther("0.001")),
    "Creating solidity_audit pool"
  );
  await pause(5000);

  await sendWithRetry(
    () => suretyPool.setUnderwriterAuthorized(deployer.address, true),
    "Authorizing deployer as underwriter"
  );
  await pause(5000);

  await sendWithRetry(
    () => suretyPool.setClaimsAgentAuthorized(deployer.address, true),
    "Authorizing deployer as claims agent"
  );

  console.log("\n=== Setup Complete ===");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
