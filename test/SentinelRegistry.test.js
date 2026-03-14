import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

describe("SentinelRegistry", function () {
  let sentinel, identity, reputation;
  let owner, sentinel1, sentinel2, sentinel3, agentWallet, other;
  let agentId;

  beforeEach(async function () {
    [owner, sentinel1, sentinel2, sentinel3, agentWallet, other] = await ethers.getSigners();

    const MockIdentityRegistry = await ethers.getContractFactory("MockIdentityRegistry");
    identity = await MockIdentityRegistry.deploy();

    const MockReputationRegistry = await ethers.getContractFactory("MockReputationRegistry");
    reputation = await MockReputationRegistry.deploy();

    const SentinelRegistry = await ethers.getContractFactory("SentinelRegistry");
    sentinel = await SentinelRegistry.deploy(
      await identity.getAddress(),
      await reputation.getAddress()
    );

    // Register an agent
    agentId = await identity.connect(agentWallet).register.staticCall("test-agent");
    await identity.connect(agentWallet).register("test-agent");

    // Authorize sentinels and set weights
    await sentinel.setSentinelAuthorized(sentinel1.address, true);
    await sentinel.setSentinelAuthorized(sentinel2.address, true);
    await sentinel.setSentinelAuthorized(sentinel3.address, true);
    await sentinel.setReporterWeight(sentinel1.address, 5);
    await sentinel.setReporterWeight(sentinel2.address, 3);
    await sentinel.setReporterWeight(sentinel3.address, 4);
  });

  describe("Deployment", function () {
    it("should deploy with correct registries", async function () {
      expect(await sentinel.identityRegistry()).to.equal(await identity.getAddress());
      expect(await sentinel.reputationRegistry()).to.equal(await reputation.getAddress());
    });

    it("should set default thresholds", async function () {
      expect(await sentinel.confirmationThreshold()).to.equal(3);
      expect(await sentinel.weightThreshold()).to.equal(10);
    });
  });

  describe("Flagging", function () {
    it("should create a flag", async function () {
      await sentinel.connect(sentinel1).flagAgent(
        agentId, 0, "ipfs://evidence1", ethers.randomBytes(32)
      );

      const flag = await sentinel.getFlag(0);
      expect(flag.agentId).to.equal(agentId);
      expect(flag.category).to.equal(0);
      expect(flag.reporterCount).to.equal(1);
      expect(flag.weightedScore).to.equal(5);
      expect(flag.status).to.equal(0); // Active
    });

    it("should add reports to existing flags", async function () {
      await sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://ev1", ethers.randomBytes(32));
      await sentinel.connect(sentinel2).flagAgent(agentId, 0, "ipfs://ev2", ethers.randomBytes(32));

      const flag = await sentinel.getFlag(0);
      expect(flag.reporterCount).to.equal(2);
      expect(flag.weightedScore).to.equal(8);
    });

    it("should reject duplicate reports from same sentinel", async function () {
      await sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://ev", ethers.randomBytes(32));
      await expect(
        sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://ev2", ethers.randomBytes(32))
      ).to.be.revertedWithCustomError(sentinel, "AlreadyReported");
    });

    it("should reject unauthorized reporters", async function () {
      await expect(
        sentinel.connect(other).flagAgent(agentId, 0, "ipfs://ev", ethers.randomBytes(32))
      ).to.be.revertedWithCustomError(sentinel, "NotAuthorizedSentinel");
    });

    it("should auto-confirm when thresholds met", async function () {
      await sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://ev1", ethers.randomBytes(32));
      await sentinel.connect(sentinel2).flagAgent(agentId, 0, "ipfs://ev2", ethers.randomBytes(32));
      expect(await sentinel.isFlagged(agentId)).to.be.false;

      await sentinel.connect(sentinel3).flagAgent(agentId, 0, "ipfs://ev3", ethers.randomBytes(32));
      expect(await sentinel.isFlagged(agentId)).to.be.true;

      const flag = await sentinel.getFlag(0);
      expect(flag.status).to.equal(3); // Confirmed

      const feedbackCount = await reputation.getFeedbackCount();
      expect(feedbackCount).to.equal(1);

      const feedback = await reputation.getFeedback(0);
      expect(feedback.agentId).to.equal(agentId);
      expect(feedback.value).to.equal(-1);
    });
  });

  describe("Disputes", function () {
    it("should allow flagged agent to dispute", async function () {
      await sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://ev", ethers.randomBytes(32));
      await sentinel.connect(agentWallet).disputeFlag(0);

      const flag = await sentinel.getFlag(0);
      expect(flag.status).to.equal(1); // Disputed
    });

    it("should reject dispute from non-owner", async function () {
      await sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://ev", ethers.randomBytes(32));
      await expect(
        sentinel.connect(other).disputeFlag(0)
      ).to.be.revertedWithCustomError(sentinel, "AgentNotRegistered");
    });

    it("should clear a flag on successful dispute resolution", async function () {
      await sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://ev", ethers.randomBytes(32));
      await sentinel.connect(agentWallet).disputeFlag(0);
      await sentinel.resolveFlag(0, false);

      const flag = await sentinel.getFlag(0);
      expect(flag.status).to.equal(2); // Cleared
      expect(await sentinel.isFlagged(agentId)).to.be.false;
    });
  });

  describe("Safety Checks", function () {
    it("should report agent as safe with no flags", async function () {
      const [safe, activeFlags] = await sentinel.isAgentSafe(agentId);
      expect(safe).to.be.true;
      expect(activeFlags).to.equal(0);
    });

    it("should report agent as unsafe with active flags", async function () {
      await sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://ev", ethers.randomBytes(32));
      const [safe, activeFlags] = await sentinel.isAgentSafe(agentId);
      expect(safe).to.be.false;
      expect(activeFlags).to.equal(1);
    });
  });

  describe("Report History", function () {
    it("should track all reports for a flag", async function () {
      await sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://ev1", ethers.randomBytes(32));
      await sentinel.connect(sentinel2).flagAgent(agentId, 0, "ipfs://ev2", ethers.randomBytes(32));

      const reports = await sentinel.getFlagReports(0);
      expect(reports.length).to.equal(2);
      expect(reports[0].reporter).to.equal(sentinel1.address);
      expect(reports[0].weight).to.equal(5);
      expect(reports[1].reporter).to.equal(sentinel2.address);
      expect(reports[1].weight).to.equal(3);
    });
  });

  describe("Multiple Categories", function () {
    it("should track separate flags per category", async function () {
      await sentinel.connect(sentinel1).flagAgent(agentId, 0, "ipfs://scam", ethers.randomBytes(32));
      await sentinel.connect(sentinel1).flagAgent(agentId, 4, "ipfs://spam", ethers.randomBytes(32));

      const flagIds = await sentinel.getAgentFlags(agentId);
      expect(flagIds.length).to.equal(2);
    });
  });

  describe("Admin", function () {
    it("should update thresholds", async function () {
      await sentinel.setThresholds(5, 20);
      expect(await sentinel.confirmationThreshold()).to.equal(5);
      expect(await sentinel.weightThreshold()).to.equal(20);
    });

    it("should update reporter weights", async function () {
      await sentinel.setReporterWeight(sentinel1.address, 10);
      expect(await sentinel.reporterWeight(sentinel1.address)).to.equal(10);
    });
  });
});
