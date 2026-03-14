import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

describe("ReceiptRegistry", function () {
  let registry, identity, reputation;
  let owner, listener, requesterWallet, providerWallet, other;
  let reqAgentId, provAgentId;
  let category, specHash, deliverableHash;

  beforeEach(async function () {
    [owner, listener, requesterWallet, providerWallet, other] = await ethers.getSigners();

    const MockIdentityRegistry = await ethers.getContractFactory("MockIdentityRegistry");
    identity = await MockIdentityRegistry.deploy();

    const MockReputationRegistry = await ethers.getContractFactory("MockReputationRegistry");
    reputation = await MockReputationRegistry.deploy();

    const ReceiptRegistry = await ethers.getContractFactory("ReceiptRegistry");
    registry = await ReceiptRegistry.deploy(
      await identity.getAddress(),
      await reputation.getAddress()
    );

    // Register agents
    reqAgentId = await identity.connect(requesterWallet).register.staticCall("requester-agent");
    await identity.connect(requesterWallet).register("requester-agent");

    provAgentId = await identity.connect(providerWallet).register.staticCall("provider-agent");
    await identity.connect(providerWallet).register("provider-agent");

    // Authorize listener
    await registry.setListenerAuthorized(listener.address, true);

    category = ethers.encodeBytes32String("solidity_audit");
    specHash = ethers.keccak256(ethers.toUtf8Bytes("audit this contract"));
    deliverableHash = ethers.keccak256(ethers.toUtf8Bytes("audit report v1"));
  });

  async function mintReceipt() {
    await registry.connect(listener).mintReceipt(
      reqAgentId, provAgentId, category, specHash, deliverableHash,
      ethers.parseEther("0.1"), "virtuals_acp"
    );
    return 0n;
  }

  async function fullRatingCycle(rating1 = 4, rating2 = 5) {
    await mintReceipt();
    const salt1 = ethers.randomBytes(32);
    const salt2 = ethers.randomBytes(32);
    const commit1 = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [rating1, salt1]));
    const commit2 = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [rating2, salt2]));

    await registry.connect(requesterWallet).commitRating(0, reqAgentId, commit1);
    await registry.connect(providerWallet).commitRating(0, provAgentId, commit2);
    await registry.connect(requesterWallet).revealRating(0, reqAgentId, rating1, salt1);
    await registry.connect(providerWallet).revealRating(0, provAgentId, rating2, salt2);
    return { salt1, salt2 };
  }

  describe("Deployment", function () {
    it("should deploy with correct name and symbol", async function () {
      expect(await registry.name()).to.equal("Surety Receipt");
      expect(await registry.symbol()).to.equal("SRCT");
    });

    it("should set identity and reputation registries", async function () {
      expect(await registry.identityRegistry()).to.equal(await identity.getAddress());
      expect(await registry.reputationRegistry()).to.equal(await reputation.getAddress());
    });
  });

  describe("Listener Authorization", function () {
    it("should authorize listeners", async function () {
      expect(await registry.authorizedListeners(listener.address)).to.be.true;
    });

    it("should reject unauthorized minting", async function () {
      await expect(
        registry.connect(other).mintReceipt(reqAgentId, provAgentId, category, specHash, deliverableHash, 0, "test")
      ).to.be.revertedWithCustomError(registry, "NotAuthorizedListener");
    });

    it("should only allow owner to set listeners", async function () {
      await expect(
        registry.connect(other).setListenerAuthorized(other.address, true)
      ).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");
    });
  });

  describe("Receipt Minting", function () {
    it("should mint a receipt", async function () {
      await mintReceipt();
      const receipt = await registry.getReceipt(0);
      expect(receipt.requesterAgentId).to.equal(reqAgentId);
      expect(receipt.providerAgentId).to.equal(provAgentId);
      expect(receipt.category).to.equal(category);
      expect(receipt.sourceProtocol).to.equal("virtuals_acp");
      expect(receipt.status).to.equal(1); // Completed
      expect(receipt.ratingPhase).to.equal(1); // Commit
    });

    it("should track receipts for both agents", async function () {
      await mintReceipt();
      expect(await registry.getAgentReceiptCount(reqAgentId)).to.equal(1);
      expect(await registry.getAgentReceiptCount(provAgentId)).to.equal(1);
    });

    it("should increment receipt IDs", async function () {
      await mintReceipt();
      await registry.connect(listener).mintReceipt(
        reqAgentId, provAgentId, category, specHash, deliverableHash, ethers.parseEther("0.2"), "the_board"
      );
      expect(await registry.totalReceipts()).to.equal(2);
    });

    it("should emit ReceiptMinted event", async function () {
      await expect(
        registry.connect(listener).mintReceipt(
          reqAgentId, provAgentId, category, specHash, deliverableHash, ethers.parseEther("0.1"), "virtuals_acp"
        )
      ).to.emit(registry, "ReceiptMinted")
        .withArgs(0, reqAgentId, provAgentId, category, "virtuals_acp");
    });
  });

  describe("Bilateral Ratings (Commit-Reveal)", function () {
    it("should allow both parties to commit ratings", async function () {
      await mintReceipt();
      const salt1 = ethers.randomBytes(32);
      const salt2 = ethers.randomBytes(32);
      const commit1 = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [4, salt1]));
      const commit2 = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [5, salt2]));

      await registry.connect(requesterWallet).commitRating(0, reqAgentId, commit1);
      await registry.connect(providerWallet).commitRating(0, provAgentId, commit2);

      const receipt = await registry.getReceipt(0);
      expect(receipt.ratingPhase).to.equal(2); // Reveal
    });

    it("should reject non-participant commits", async function () {
      await mintReceipt();
      const thirdAgentId = await identity.connect(other).register.staticCall("third-agent");
      await identity.connect(other).register("third-agent");

      const commit = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [3, ethers.randomBytes(32)]));
      await expect(
        registry.connect(other).commitRating(0, thirdAgentId, commit)
      ).to.be.revertedWithCustomError(registry, "NotParticipant");
    });

    it("should reject double commits", async function () {
      await mintReceipt();
      const commit = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [4, ethers.randomBytes(32)]));
      await registry.connect(requesterWallet).commitRating(0, reqAgentId, commit);

      await expect(
        registry.connect(requesterWallet).commitRating(0, reqAgentId, commit)
      ).to.be.revertedWithCustomError(registry, "AlreadyCommitted");
    });

    it("should complete the full commit-reveal cycle", async function () {
      await fullRatingCycle(4, 5);

      const receipt = await registry.getReceipt(0);
      expect(receipt.ratingPhase).to.equal(3); // Finalized

      const ratingData = await registry.getRating(0);
      expect(ratingData.requesterRating).to.equal(4);
      expect(ratingData.providerRating).to.equal(5);
    });

    it("should write ratings to ERC-8004 reputation registry", async function () {
      await fullRatingCycle(4, 5);

      const feedbackCount = await reputation.getFeedbackCount();
      expect(feedbackCount).to.equal(2);

      // Provider got rated 4 by requester
      const feedback0 = await reputation.getFeedback(0);
      expect(feedback0.agentId).to.equal(provAgentId);
      expect(feedback0.value).to.equal(4);

      // Requester got rated 5 by provider
      const feedback1 = await reputation.getFeedback(1);
      expect(feedback1.agentId).to.equal(reqAgentId);
      expect(feedback1.value).to.equal(5);
    });

    it("should update agent category stats on finalization", async function () {
      await fullRatingCycle(4, 3);

      const provStats = await registry.getAgentCategoryStats(provAgentId, category);
      expect(provStats.totalJobs).to.equal(1);
      expect(provStats.totalRatingPoints).to.equal(4);
      expect(provStats.totalValue).to.equal(ethers.parseEther("0.1"));

      const avgRating = await registry.getAgentAverageRating(provAgentId, category);
      expect(avgRating).to.equal(400n); // 4.00 * 100
    });

    it("should reject invalid ratings (0 or 6+)", async function () {
      await mintReceipt();
      const salt = ethers.randomBytes(32);
      const commitBad = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [0, salt]));
      const commitGood = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [3, ethers.randomBytes(32)]));

      await registry.connect(requesterWallet).commitRating(0, reqAgentId, commitBad);
      await registry.connect(providerWallet).commitRating(0, provAgentId, commitGood);

      await expect(
        registry.connect(requesterWallet).revealRating(0, reqAgentId, 0, salt)
      ).to.be.revertedWithCustomError(registry, "InvalidRating");
    });

    it("should reject mismatched commit/reveal", async function () {
      await mintReceipt();
      const salt = ethers.randomBytes(32);
      const commit = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [4, salt]));
      const commitOther = ethers.keccak256(ethers.solidityPacked(["uint8", "bytes32"], [3, ethers.randomBytes(32)]));

      await registry.connect(requesterWallet).commitRating(0, reqAgentId, commit);
      await registry.connect(providerWallet).commitRating(0, provAgentId, commitOther);

      await expect(
        registry.connect(requesterWallet).revealRating(0, reqAgentId, 3, salt)
      ).to.be.revertedWithCustomError(registry, "CommitMismatch");
    });
  });

  describe("Disputes", function () {
    it("should allow participants to dispute", async function () {
      await mintReceipt();
      await registry.connect(requesterWallet).disputeReceipt(0, reqAgentId);

      const receipt = await registry.getReceipt(0);
      expect(receipt.status).to.equal(2); // Disputed
    });

    it("should reject dispute from non-participant", async function () {
      await mintReceipt();
      const thirdAgentId = await identity.connect(other).register.staticCall("third");
      await identity.connect(other).register("third");

      await expect(
        registry.connect(other).disputeReceipt(0, thirdAgentId)
      ).to.be.revertedWithCustomError(registry, "NotParticipant");
    });

    it("should allow owner to resolve disputes", async function () {
      await mintReceipt();
      await registry.connect(requesterWallet).disputeReceipt(0, reqAgentId);
      await registry.resolveDispute(0, 3); // Resolved

      const receipt = await registry.getReceipt(0);
      expect(receipt.status).to.equal(3); // Resolved
    });
  });

  describe("Soulbound", function () {
    it("receipts should be owned by contract", async function () {
      await mintReceipt();
      const registryAddr = await registry.getAddress();
      expect(await registry.ownerOf(0)).to.equal(registryAddr);
    });
  });

  describe("Paginated Queries", function () {
    it("should return paginated receipts", async function () {
      for (let i = 0; i < 3; i++) {
        await registry.connect(listener).mintReceipt(
          reqAgentId, provAgentId, category, specHash, deliverableHash, ethers.parseEther("0.1"), "acp"
        );
      }

      const page1 = await registry.getAgentReceipts(reqAgentId, 0, 2);
      expect(page1.length).to.equal(2);
      expect(page1[0]).to.equal(0);
      expect(page1[1]).to.equal(1);

      const page2 = await registry.getAgentReceipts(reqAgentId, 2, 2);
      expect(page2.length).to.equal(1);
      expect(page2[0]).to.equal(2);
    });
  });
});
