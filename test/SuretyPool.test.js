import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

describe("SuretyPool", function () {
  let pool, receiptReg, identity, reputation;
  let owner, lp1, lp2, underwriter, claimsAgent, agentWallet, other;
  let agentId, category;

  beforeEach(async function () {
    [owner, lp1, lp2, underwriter, claimsAgent, agentWallet, other] = await ethers.getSigners();

    const MockIdentityRegistry = await ethers.getContractFactory("MockIdentityRegistry");
    identity = await MockIdentityRegistry.deploy();

    const MockReputationRegistry = await ethers.getContractFactory("MockReputationRegistry");
    reputation = await MockReputationRegistry.deploy();

    const ReceiptRegistry = await ethers.getContractFactory("ReceiptRegistry");
    receiptReg = await ReceiptRegistry.deploy(
      await identity.getAddress(),
      await reputation.getAddress()
    );

    const SuretyPool = await ethers.getContractFactory("SuretyPool");
    pool = await SuretyPool.deploy(
      await receiptReg.getAddress(),
      await identity.getAddress()
    );

    // Register agent
    agentId = await identity.connect(agentWallet).register.staticCall("test-agent");
    await identity.connect(agentWallet).register("test-agent");

    // Authorize
    await receiptReg.setListenerAuthorized(owner.address, true);
    await pool.setUnderwriterAuthorized(underwriter.address, true);
    await pool.setClaimsAgentAuthorized(claimsAgent.address, true);

    category = ethers.encodeBytes32String("solidity_audit");
    await pool.createPool(category, "Solidity Audit Pool", ethers.parseEther("0.01"));
  });

  describe("Pool Management", function () {
    it("should create a pool", async function () {
      const p = await pool.getPool(0);
      expect(p.category).to.equal(category);
      expect(p.name).to.equal("Solidity Audit Pool");
      expect(p.active).to.be.true;
    });

    it("should accept LP deposits", async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("1") });
      const p = await pool.getPool(0);
      expect(p.totalDeposited).to.equal(ethers.parseEther("1"));
    });

    it("should reject deposits below minimum", async function () {
      await expect(
        pool.connect(lp1).deposit(0, { value: ethers.parseEther("0.001") })
      ).to.be.revertedWithCustomError(pool, "InsufficientDeposit");
    });

    it("should allow LP withdrawals", async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("1") });
      const balBefore = await ethers.provider.getBalance(lp1.address);
      await pool.connect(lp1).withdraw(0, ethers.parseEther("0.5"));
      const balAfter = await ethers.provider.getBalance(lp1.address);
      expect(balAfter).to.be.gt(balBefore);
    });
  });

  describe("Premium Calculation", function () {
    it("should calculate base premium (5% of coverage)", async function () {
      const coverage = ethers.parseEther("1");
      const premium = await pool.calculatePremium(0, agentId, coverage);
      expect(premium).to.equal(ethers.parseEther("0.05"));
    });

    it("should apply receipt count discount", async function () {
      const otherAgentId = await identity.connect(owner).register.staticCall("other");
      await identity.connect(owner).register("other");

      for (let i = 0; i < 5; i++) {
        await receiptReg.mintReceipt(
          otherAgentId, agentId, category,
          ethers.randomBytes(32), ethers.randomBytes(32),
          ethers.parseEther("0.1"), "test"
        );
      }

      const coverage = ethers.parseEther("1");
      const premium = await pool.calculatePremium(0, agentId, coverage);
      expect(premium).to.equal(ethers.parseEther("0.045"));
    });

    it("should apply no-claims bonus", async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("10") });
      const coverage = ethers.parseEther("0.1");
      const premium = await pool.calculatePremium(0, agentId, coverage);
      await pool.connect(underwriter).issuePolicy(0, agentId, coverage, 1, { value: premium });

      await ethers.provider.send("evm_increaseTime", [2]);
      await ethers.provider.send("evm_mine", []);
      await pool.expirePolicy(0);

      const newPremium = await pool.calculatePremium(0, agentId, coverage);
      const basePremium = (coverage * 500n) / 10000n;
      const withNCB = (basePremium * 95n) / 100n;
      expect(newPremium).to.equal(withNCB);
    });
  });

  describe("Policy Issuance", function () {
    it("should issue a policy", async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("10") });
      const coverage = ethers.parseEther("1");
      const premium = await pool.calculatePremium(0, agentId, coverage);
      await pool.connect(underwriter).issuePolicy(0, agentId, coverage, 86400, { value: premium });

      const policy = await pool.getPolicy(0);
      expect(policy.agentId).to.equal(agentId);
      expect(policy.coverageAmount).to.equal(coverage);
      expect(policy.status).to.equal(0);
    });

    it("should reject policy if pool lacks capacity", async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("0.1") });
      const coverage = ethers.parseEther("0.1");
      const premium = await pool.calculatePremium(0, agentId, coverage);
      await expect(
        pool.connect(underwriter).issuePolicy(0, agentId, coverage, 86400, { value: premium })
      ).to.be.revertedWithCustomError(pool, "InsufficientCapacity");
    });

    it("should reject insufficient premium", async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("10") });
      await expect(
        pool.connect(underwriter).issuePolicy(0, agentId, ethers.parseEther("1"), 86400, { value: 1 })
      ).to.be.revertedWithCustomError(pool, "InsufficientPremium");
    });

    it("should reject unauthorized underwriters", async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("10") });
      await expect(
        pool.connect(other).issuePolicy(0, agentId, ethers.parseEther("0.1"), 86400, { value: ethers.parseEther("1") })
      ).to.be.revertedWithCustomError(pool, "NotAuthorizedUnderwriter");
    });
  });

  describe("Claims", function () {
    let otherAgentId;

    beforeEach(async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("10") });

      otherAgentId = await identity.connect(owner).register.staticCall("requester");
      await identity.connect(owner).register("requester");
      await receiptReg.mintReceipt(
        otherAgentId, agentId, category,
        ethers.randomBytes(32), ethers.randomBytes(32),
        ethers.parseEther("1"), "acp"
      );

      const coverage = ethers.parseEther("1");
      const premium = await pool.calculatePremium(0, agentId, coverage);
      await pool.connect(underwriter).issuePolicy(0, agentId, coverage, 86400, { value: premium });
    });

    it("should allow policyholder to file a claim", async function () {
      await pool.connect(agentWallet).fileClaim(0, 0, "ipfs://evidence", ethers.randomBytes(32));
      const claim = await pool.getClaim(0);
      expect(claim.status).to.equal(1);
    });

    it("should approve a claim and pay out", async function () {
      await pool.connect(agentWallet).fileClaim(0, 0, "ipfs://evidence", ethers.randomBytes(32));
      const balBefore = await ethers.provider.getBalance(agentWallet.address);
      await pool.connect(claimsAgent).resolveClaim(0, true);
      const balAfter = await ethers.provider.getBalance(agentWallet.address);

      const coverage = ethers.parseEther("1");
      const expectedPayout = coverage - coverage / 10n;
      expect(balAfter - balBefore).to.equal(expectedPayout);
    });

    it("should deny a claim without payout", async function () {
      await pool.connect(agentWallet).fileClaim(0, 0, "ipfs://evidence", ethers.randomBytes(32));
      await pool.connect(claimsAgent).resolveClaim(0, false);
      const claim = await pool.getClaim(0);
      expect(claim.status).to.equal(3);
    });
  });

  describe("Policy Expiry", function () {
    it("should expire policies after duration", async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("10") });
      const coverage = ethers.parseEther("0.1");
      const premium = await pool.calculatePremium(0, agentId, coverage);
      await pool.connect(underwriter).issuePolicy(0, agentId, coverage, 100, { value: premium });

      await ethers.provider.send("evm_increaseTime", [101]);
      await ethers.provider.send("evm_mine", []);
      await pool.expirePolicy(0);

      const policy = await pool.getPolicy(0);
      expect(policy.status).to.equal(2);
      expect(await pool.noClaimsStreak(agentId)).to.equal(1);
    });

    it("should not expire active policies before duration", async function () {
      await pool.connect(lp1).deposit(0, { value: ethers.parseEther("10") });
      const coverage = ethers.parseEther("0.1");
      const premium = await pool.calculatePremium(0, agentId, coverage);
      await pool.connect(underwriter).issuePolicy(0, agentId, coverage, 1000, { value: premium });
      await expect(pool.expirePolicy(0)).to.be.revertedWithCustomError(pool, "PolicyNotActive");
    });
  });

  describe("Admin", function () {
    it("should update protocol fee", async function () {
      await pool.setProtocolFeeBps(100);
      expect(await pool.protocolFeeBps()).to.equal(100);
    });

    it("should reject fee above 10%", async function () {
      await expect(pool.setProtocolFeeBps(1001)).to.be.revertedWith("Max 10%");
    });

    it("should deactivate pools", async function () {
      await pool.setPoolActive(0, false);
      await expect(
        pool.connect(lp1).deposit(0, { value: ethers.parseEther("1") })
      ).to.be.revertedWithCustomError(pool, "PoolNotActive");
    });
  });
});
