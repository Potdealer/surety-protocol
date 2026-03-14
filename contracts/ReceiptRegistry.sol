// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "./interfaces/IERC8004.sol";

/// @title ReceiptRegistry — Soulbound Work Receipts for AI Agents
/// @notice Portable, verifiable proof that Agent A did work for Agent B
/// @dev Receipts are soulbound (non-transferable) and tied to ERC-8004 identities
contract ReceiptRegistry is ERC721, Ownable {
    // ─── Types ───────────────────────────────────────────────────────────

    enum ReceiptStatus { Pending, Completed, Disputed, Resolved }
    enum RatingPhase { None, Commit, Reveal, Finalized }

    struct Receipt {
        uint256 requesterAgentId;   // ERC-8004 ID of the agent who requested work
        uint256 providerAgentId;    // ERC-8004 ID of the agent who did the work
        bytes32 category;           // Service category (e.g., "solidity_audit")
        bytes32 specHash;           // IPFS hash of what was requested
        bytes32 deliverableHash;    // IPFS hash of what was delivered
        uint256 jobValue;           // Value of the job in wei (for insurance pricing)
        uint256 timestamp;          // When the receipt was minted
        ReceiptStatus status;
        RatingPhase ratingPhase;
        string sourceProtocol;      // Where the job happened (e.g., "virtuals_acp")
    }

    struct Rating {
        bytes32 requesterCommit;    // Commit hash from requester
        bytes32 providerCommit;     // Commit hash from provider
        uint8 requesterRating;      // 1-5 revealed rating
        uint8 providerRating;       // 1-5 revealed rating
        bool requesterRevealed;
        bool providerRevealed;
    }

    // ─── State ───────────────────────────────────────────────────────────

    IIdentityRegistry public identityRegistry;
    IReputationRegistry public reputationRegistry;

    uint256 private _nextReceiptId;
    mapping(uint256 => Receipt) public receipts;
    mapping(uint256 => Rating) public ratings;

    /// @notice Authorized listener agents that can mint receipts
    mapping(address => bool) public authorizedListeners;

    /// @notice Agent's receipt history: agentId => receiptId[]
    mapping(uint256 => uint256[]) public agentReceipts;

    /// @notice Agent stats: agentId => category => (totalJobs, totalRating, totalValue)
    mapping(uint256 => mapping(bytes32 => AgentCategoryStats)) public agentStats;

    struct AgentCategoryStats {
        uint256 totalJobs;
        uint256 totalRatingPoints;  // Sum of ratings received
        uint256 totalValue;         // Total job value in wei
        uint256 disputes;           // Number of disputes
    }

    // ─── Events ──────────────────────────────────────────────────────────

    event ReceiptMinted(
        uint256 indexed receiptId,
        uint256 indexed requesterAgentId,
        uint256 indexed providerAgentId,
        bytes32 category,
        string sourceProtocol
    );

    event RatingCommitted(uint256 indexed receiptId, uint256 indexed agentId);
    event RatingRevealed(uint256 indexed receiptId, uint256 indexed agentId, uint8 rating);
    event RatingsFinalized(uint256 indexed receiptId, uint8 requesterRating, uint8 providerRating);
    event ReceiptDisputed(uint256 indexed receiptId, uint256 indexed disputerAgentId);
    event DisputeResolved(uint256 indexed receiptId, ReceiptStatus outcome);
    event ListenerAuthorized(address indexed listener, bool authorized);

    // ─── Errors ──────────────────────────────────────────────────────────

    error NotAuthorizedListener();
    error InvalidAgentId();
    error InvalidRating();
    error NotParticipant();
    error WrongPhase();
    error AlreadyCommitted();
    error AlreadyRevealed();
    error CommitMismatch();
    error SoulboundToken();
    error ReceiptNotFound();

    // ─── Constructor ─────────────────────────────────────────────────────

    constructor(
        address _identityRegistry,
        address _reputationRegistry
    ) ERC721("Surety Receipt", "SRCT") Ownable(msg.sender) {
        identityRegistry = IIdentityRegistry(_identityRegistry);
        reputationRegistry = IReputationRegistry(_reputationRegistry);
    }

    // ─── Listener Management ─────────────────────────────────────────────

    function setListenerAuthorized(address listener, bool authorized) external onlyOwner {
        authorizedListeners[listener] = authorized;
        emit ListenerAuthorized(listener, authorized);
    }

    // ─── Receipt Minting ─────────────────────────────────────────────────

    /// @notice Mint a receipt for completed work. Called by authorized listener agents.
    /// @param requesterAgentId ERC-8004 ID of the requester
    /// @param providerAgentId ERC-8004 ID of the provider
    /// @param category Service category
    /// @param specHash Hash of the job specification
    /// @param deliverableHash Hash of the deliverable
    /// @param jobValue Value of the job in wei
    /// @param sourceProtocol Protocol where the job happened
    function mintReceipt(
        uint256 requesterAgentId,
        uint256 providerAgentId,
        bytes32 category,
        bytes32 specHash,
        bytes32 deliverableHash,
        uint256 jobValue,
        string calldata sourceProtocol
    ) external returns (uint256 receiptId) {
        if (!authorizedListeners[msg.sender]) revert NotAuthorizedListener();

        receiptId = _nextReceiptId++;

        receipts[receiptId] = Receipt({
            requesterAgentId: requesterAgentId,
            providerAgentId: providerAgentId,
            category: category,
            specHash: specHash,
            deliverableHash: deliverableHash,
            jobValue: jobValue,
            timestamp: block.timestamp,
            status: ReceiptStatus.Completed,
            ratingPhase: RatingPhase.Commit,
            sourceProtocol: sourceProtocol
        });

        // Mint soulbound NFT to the contract itself (non-transferable record)
        _mint(address(this), receiptId);

        // Track receipt for both agents
        agentReceipts[requesterAgentId].push(receiptId);
        agentReceipts[providerAgentId].push(receiptId);

        emit ReceiptMinted(receiptId, requesterAgentId, providerAgentId, category, sourceProtocol);
    }

    // ─── Bilateral Rating (Commit-Reveal) ────────────────────────────────

    /// @notice Commit a rating hash. Both parties commit before either reveals.
    /// @param receiptId The receipt to rate
    /// @param agentId The rater's ERC-8004 agent ID
    /// @param commitHash keccak256(abi.encodePacked(rating, salt))
    function commitRating(uint256 receiptId, uint256 agentId, bytes32 commitHash) external {
        Receipt storage receipt = receipts[receiptId];
        if (receipt.timestamp == 0) revert ReceiptNotFound();
        if (receipt.ratingPhase != RatingPhase.Commit) revert WrongPhase();

        _verifyAgentOwner(agentId);
        Rating storage rating = ratings[receiptId];

        if (agentId == receipt.requesterAgentId) {
            if (rating.requesterCommit != bytes32(0)) revert AlreadyCommitted();
            rating.requesterCommit = commitHash;
        } else if (agentId == receipt.providerAgentId) {
            if (rating.providerCommit != bytes32(0)) revert AlreadyCommitted();
            rating.providerCommit = commitHash;
        } else {
            revert NotParticipant();
        }

        emit RatingCommitted(receiptId, agentId);

        // Both committed? Move to reveal phase
        if (rating.requesterCommit != bytes32(0) && rating.providerCommit != bytes32(0)) {
            receipt.ratingPhase = RatingPhase.Reveal;
        }
    }

    /// @notice Reveal a previously committed rating
    /// @param receiptId The receipt being rated
    /// @param agentId The rater's agent ID
    /// @param ratingValue The actual rating (1-5)
    /// @param salt The salt used in the commit
    function revealRating(
        uint256 receiptId,
        uint256 agentId,
        uint8 ratingValue,
        bytes32 salt
    ) external {
        Receipt storage receipt = receipts[receiptId];
        if (receipt.ratingPhase != RatingPhase.Reveal) revert WrongPhase();
        if (ratingValue < 1 || ratingValue > 5) revert InvalidRating();

        _verifyAgentOwner(agentId);

        bytes32 commitHash = keccak256(abi.encodePacked(ratingValue, salt));
        Rating storage rating = ratings[receiptId];

        if (agentId == receipt.requesterAgentId) {
            if (rating.requesterRevealed) revert AlreadyRevealed();
            if (rating.requesterCommit != commitHash) revert CommitMismatch();
            rating.requesterRating = ratingValue;
            rating.requesterRevealed = true;
        } else if (agentId == receipt.providerAgentId) {
            if (rating.providerRevealed) revert AlreadyRevealed();
            if (rating.providerCommit != commitHash) revert CommitMismatch();
            rating.providerRating = ratingValue;
            rating.providerRevealed = true;
        } else {
            revert NotParticipant();
        }

        emit RatingRevealed(receiptId, agentId, ratingValue);

        // Both revealed? Finalize and write to 8004 reputation
        if (rating.requesterRevealed && rating.providerRevealed) {
            _finalizeRatings(receiptId);
        }
    }

    // ─── Disputes ────────────────────────────────────────────────────────

    /// @notice Dispute a receipt (e.g., ratings diverge significantly)
    function disputeReceipt(uint256 receiptId, uint256 agentId) external {
        Receipt storage receipt = receipts[receiptId];
        if (receipt.timestamp == 0) revert ReceiptNotFound();
        if (agentId != receipt.requesterAgentId && agentId != receipt.providerAgentId) {
            revert NotParticipant();
        }
        _verifyAgentOwner(agentId);

        receipt.status = ReceiptStatus.Disputed;
        agentStats[receipt.providerAgentId][receipt.category].disputes++;

        emit ReceiptDisputed(receiptId, agentId);
    }

    /// @notice Resolve a dispute (called by authorized arbiter)
    function resolveDispute(uint256 receiptId, ReceiptStatus outcome) external onlyOwner {
        Receipt storage receipt = receipts[receiptId];
        if (receipt.status != ReceiptStatus.Disputed) revert WrongPhase();
        receipt.status = outcome;
        emit DisputeResolved(receiptId, outcome);
    }

    // ─── Views ───────────────────────────────────────────────────────────

    function getReceipt(uint256 receiptId) external view returns (Receipt memory) {
        return receipts[receiptId];
    }

    function getRating(uint256 receiptId) external view returns (Rating memory) {
        return ratings[receiptId];
    }

    function getAgentReceiptCount(uint256 agentId) external view returns (uint256) {
        return agentReceipts[agentId].length;
    }

    function getAgentReceipts(uint256 agentId, uint256 offset, uint256 limit)
        external view returns (uint256[] memory)
    {
        uint256[] storage all = agentReceipts[agentId];
        uint256 end = offset + limit > all.length ? all.length : offset + limit;
        uint256[] memory result = new uint256[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            result[i - offset] = all[i];
        }
        return result;
    }

    function getAgentCategoryStats(uint256 agentId, bytes32 category)
        external view returns (AgentCategoryStats memory)
    {
        return agentStats[agentId][category];
    }

    /// @notice Get an agent's average rating in a category (scaled by 100 for precision)
    function getAgentAverageRating(uint256 agentId, bytes32 category)
        external view returns (uint256 averageRatingx100)
    {
        AgentCategoryStats memory stats = agentStats[agentId][category];
        if (stats.totalJobs == 0) return 0;
        return (stats.totalRatingPoints * 100) / stats.totalJobs;
    }

    function totalReceipts() external view returns (uint256) {
        return _nextReceiptId;
    }

    // ─── Internal ────────────────────────────────────────────────────────

    function _finalizeRatings(uint256 receiptId) internal {
        Receipt storage receipt = receipts[receiptId];
        Rating storage rating = ratings[receiptId];

        receipt.ratingPhase = RatingPhase.Finalized;

        // Update provider stats (rated BY requester)
        AgentCategoryStats storage providerStats = agentStats[receipt.providerAgentId][receipt.category];
        providerStats.totalJobs++;
        providerStats.totalRatingPoints += rating.requesterRating;
        providerStats.totalValue += receipt.jobValue;

        // Update requester stats (rated BY provider — bilateral)
        AgentCategoryStats storage requesterStats = agentStats[receipt.requesterAgentId][receipt.category];
        requesterStats.totalJobs++;
        requesterStats.totalRatingPoints += rating.providerRating;

        // Write to ERC-8004 Reputation Registry
        _writeToReputation(receipt.providerAgentId, rating.requesterRating, receipt.category);
        _writeToReputation(receipt.requesterAgentId, rating.providerRating, receipt.category);

        emit RatingsFinalized(receiptId, rating.requesterRating, rating.providerRating);
    }

    function _writeToReputation(uint256 agentId, uint8 ratingValue, bytes32 category) internal {
        reputationRegistry.giveFeedback(
            agentId,
            int256(uint256(ratingValue)),   // value: 1-5
            0,                               // decimals
            category,                        // tag1: service category
            bytes32("surety_receipt"),        // tag2: source identifier
            "",                              // endpoint
            "",                              // feedbackURI (could add IPFS later)
            bytes32(0)                       // feedbackHash
        );
    }

    /// @notice Verify msg.sender owns the agent's operator wallet
    function _verifyAgentOwner(uint256 agentId) internal view {
        if (identityRegistry.ownerOf(agentId) != msg.sender) revert InvalidAgentId();
    }

    // ─── Soulbound ───────────────────────────────────────────────────────

    /// @dev Override to prevent transfers — receipts are soulbound
    function _update(address to, uint256 tokenId, address auth)
        internal override returns (address)
    {
        address from = _ownerOf(tokenId);
        // Allow minting (from == address(0)) but block transfers
        if (from != address(0) && to != address(0)) revert SoulboundToken();
        return super._update(to, tokenId, auth);
    }
}
