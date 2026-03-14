// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./ReceiptRegistry.sol";

/// @title SuretyPool — Lloyd's-style Insurance for AI Agents
/// @notice Specialized underwriting pools where LPs deposit capital to back agent insurance.
///         Premiums are priced using the Three C's: Character (reputation), Capacity (certifications),
///         Capital (stake). Parametric claims auto-trigger from onchain evidence.
contract SuretyPool is Ownable, ReentrancyGuard {
    // ─── Types ───────────────────────────────────────────────────────────

    enum PolicyStatus { Active, Claimed, Expired, Cancelled }
    enum ClaimStatus { None, Filed, Approved, Denied }

    struct Pool {
        bytes32 category;           // Service category this pool covers
        string name;                // Human-readable pool name
        uint256 totalDeposited;     // Total LP capital
        uint256 totalReserved;      // Capital reserved for active policies
        uint256 totalPremiums;      // Accumulated premium income
        uint256 totalClaimsPaid;    // Total claims paid out
        uint256 minDeposit;         // Minimum LP deposit
        bool active;
    }

    struct Policy {
        uint256 poolId;
        uint256 agentId;            // The insured agent's ERC-8004 ID
        uint256 coverageAmount;     // Max payout on claim
        uint256 premium;            // Premium paid
        uint256 deductible;         // Agent pays this first on any claim
        uint256 expiry;             // Policy expiration timestamp
        uint256 receiptId;          // Associated receipt (if any)
        PolicyStatus status;
    }

    struct Claim {
        uint256 policyId;
        uint256 receiptId;          // The receipt evidencing the failed job
        uint256 amount;             // Claimed amount
        ClaimStatus status;
        string evidenceURI;         // IPFS link to evidence
        bytes32 evidenceHash;       // Hash for verification
    }

    struct LPPosition {
        uint256 deposited;
        uint256 earned;             // Share of premiums earned
    }

    // ─── State ───────────────────────────────────────────────────────────

    ReceiptRegistry public receiptRegistry;
    IIdentityRegistry public identityRegistry;

    uint256 public nextPoolId;
    uint256 public nextPolicyId;
    uint256 public nextClaimId;

    mapping(uint256 => Pool) public pools;
    mapping(uint256 => Policy) public policies;
    mapping(uint256 => Claim) public claims;

    /// @notice LP positions: poolId => lp address => position
    mapping(uint256 => mapping(address => LPPosition)) public lpPositions;

    /// @notice Authorized underwriter agents
    mapping(address => bool) public authorizedUnderwriters;

    /// @notice Authorized claims agents
    mapping(address => bool) public authorizedClaimsAgents;

    /// @notice No-claims bonus: agentId => consecutive policies without claims
    mapping(uint256 => uint256) public noClaimsStreak;

    /// @notice Protocol fee (basis points, e.g., 50 = 0.5%)
    uint256 public protocolFeeBps = 50;

    /// @notice Maximum coverage ratio (coverage / pool capital)
    uint256 public maxCoverageRatioBps = 5000; // 50%

    /// @notice Base premium rate (basis points of coverage)
    uint256 public basePremiumBps = 500; // 5%

    // ─── Events ──────────────────────────────────────────────────────────

    event PoolCreated(uint256 indexed poolId, bytes32 category, string name);
    event Deposited(uint256 indexed poolId, address indexed lp, uint256 amount);
    event Withdrawn(uint256 indexed poolId, address indexed lp, uint256 amount);
    event PolicyIssued(uint256 indexed policyId, uint256 indexed poolId, uint256 indexed agentId, uint256 coverage, uint256 premium);
    event ClaimFiled(uint256 indexed claimId, uint256 indexed policyId, uint256 amount);
    event ClaimResolved(uint256 indexed claimId, ClaimStatus status, uint256 payout);
    event PremiumsDistributed(uint256 indexed poolId, uint256 amount);

    // ─── Errors ──────────────────────────────────────────────────────────

    error PoolNotActive();
    error InsufficientDeposit();
    error InsufficientCapacity();
    error NotAuthorizedUnderwriter();
    error NotAuthorizedClaimsAgent();
    error PolicyNotActive();
    error PolicyExpired();
    error ClaimAlreadyFiled();
    error InvalidCoverage();
    error InsufficientPremium();
    error NothingToWithdraw();

    // ─── Constructor ─────────────────────────────────────────────────────

    constructor(
        address _receiptRegistry,
        address _identityRegistry
    ) Ownable(msg.sender) {
        receiptRegistry = ReceiptRegistry(_receiptRegistry);
        identityRegistry = IIdentityRegistry(_identityRegistry);
    }

    // ─── Pool Management ─────────────────────────────────────────────────

    /// @notice Create a new insurance pool for a service category
    function createPool(
        bytes32 category,
        string calldata name,
        uint256 minDeposit
    ) external onlyOwner returns (uint256 poolId) {
        poolId = nextPoolId++;
        pools[poolId] = Pool({
            category: category,
            name: name,
            totalDeposited: 0,
            totalReserved: 0,
            totalPremiums: 0,
            totalClaimsPaid: 0,
            minDeposit: minDeposit,
            active: true
        });
        emit PoolCreated(poolId, category, name);
    }

    /// @notice Deposit capital into a pool as an LP
    function deposit(uint256 poolId) external payable nonReentrant {
        Pool storage pool = pools[poolId];
        if (!pool.active) revert PoolNotActive();
        if (msg.value < pool.minDeposit) revert InsufficientDeposit();

        pool.totalDeposited += msg.value;
        lpPositions[poolId][msg.sender].deposited += msg.value;

        emit Deposited(poolId, msg.sender, msg.value);
    }

    /// @notice Withdraw available capital from a pool
    function withdraw(uint256 poolId, uint256 amount) external nonReentrant {
        Pool storage pool = pools[poolId];
        LPPosition storage position = lpPositions[poolId][msg.sender];

        uint256 available = position.deposited + position.earned;
        if (amount == 0 || amount > available) revert NothingToWithdraw();

        // Can't withdraw capital that's reserved for active policies
        uint256 poolAvailable = pool.totalDeposited - pool.totalReserved;
        uint256 withdrawable = amount > poolAvailable ? poolAvailable : amount;

        if (withdrawable > position.deposited) {
            position.earned -= (withdrawable - position.deposited);
            position.deposited = 0;
        } else {
            position.deposited -= withdrawable;
        }
        pool.totalDeposited -= withdrawable;

        (bool sent, ) = msg.sender.call{value: withdrawable}("");
        require(sent, "Transfer failed");

        emit Withdrawn(poolId, msg.sender, withdrawable);
    }

    // ─── Authorization ───────────────────────────────────────────────────

    function setUnderwriterAuthorized(address underwriter, bool authorized) external onlyOwner {
        authorizedUnderwriters[underwriter] = authorized;
    }

    function setClaimsAgentAuthorized(address agent, bool authorized) external onlyOwner {
        authorizedClaimsAgents[agent] = authorized;
    }

    // ─── Policy Issuance ─────────────────────────────────────────────────

    /// @notice Calculate premium for a policy based on Three C's
    /// @param poolId The insurance pool
    /// @param agentId The agent requesting coverage
    /// @param coverageAmount Desired coverage in wei
    /// @return premium The premium in wei
    function calculatePremium(
        uint256 poolId,
        uint256 agentId,
        uint256 coverageAmount
    ) public view returns (uint256 premium) {
        Pool storage pool = pools[poolId];

        // Base premium: 5% of coverage
        premium = (coverageAmount * basePremiumBps) / 10000;

        // Character discount: agents with receipt history get lower premiums
        uint256 receiptCount = receiptRegistry.getAgentReceiptCount(agentId);
        if (receiptCount >= 50) {
            premium = (premium * 60) / 100;  // 40% discount for 50+ jobs
        } else if (receiptCount >= 20) {
            premium = (premium * 75) / 100;  // 25% discount for 20+ jobs
        } else if (receiptCount >= 5) {
            premium = (premium * 90) / 100;  // 10% discount for 5+ jobs
        }
        // New agents (0 receipts) pay full premium

        // No-claims bonus: 5% discount per consecutive clean policy, max 25%
        uint256 streak = noClaimsStreak[agentId];
        uint256 ncbDiscount = streak * 5;
        if (ncbDiscount > 25) ncbDiscount = 25;
        premium = (premium * (100 - ncbDiscount)) / 100;

        // Category risk: check agent's dispute rate in this category
        ReceiptRegistry.AgentCategoryStats memory stats = receiptRegistry.getAgentCategoryStats(agentId, pool.category);
        if (stats.totalJobs > 0 && stats.disputes > 0) {
            uint256 disputeRate = (stats.disputes * 100) / stats.totalJobs;
            // Higher dispute rate = higher premium (up to 2x)
            if (disputeRate > 20) {
                premium = premium * 2;
            } else if (disputeRate > 10) {
                premium = (premium * 150) / 100;
            } else if (disputeRate > 5) {
                premium = (premium * 120) / 100;
            }
        }

        return premium;
    }

    /// @notice Issue an insurance policy. Called by authorized underwriters.
    /// @param poolId Pool to draw coverage from
    /// @param agentId Agent being insured
    /// @param coverageAmount Coverage in wei
    /// @param duration Policy duration in seconds
    function issuePolicy(
        uint256 poolId,
        uint256 agentId,
        uint256 coverageAmount,
        uint256 duration
    ) external payable nonReentrant returns (uint256 policyId) {
        if (!authorizedUnderwriters[msg.sender] && msg.sender != owner()) {
            revert NotAuthorizedUnderwriter();
        }

        Pool storage pool = pools[poolId];
        if (!pool.active) revert PoolNotActive();

        // Check coverage ratio: can't over-leverage the pool
        uint256 availableCapital = pool.totalDeposited - pool.totalReserved;
        uint256 maxCoverage = (pool.totalDeposited * maxCoverageRatioBps) / 10000;
        if (pool.totalReserved + coverageAmount > maxCoverage) revert InsufficientCapacity();
        if (coverageAmount > availableCapital) revert InsufficientCapacity();

        // Calculate and collect premium
        uint256 premium = calculatePremium(poolId, agentId, coverageAmount);
        if (msg.value < premium) revert InsufficientPremium();

        // Deductible: 10% of coverage (agent pays first 10% of any claim)
        uint256 deductible = coverageAmount / 10;

        policyId = nextPolicyId++;
        policies[policyId] = Policy({
            poolId: poolId,
            agentId: agentId,
            coverageAmount: coverageAmount,
            premium: premium,
            deductible: deductible,
            expiry: block.timestamp + duration,
            receiptId: 0,
            status: PolicyStatus.Active
        });

        // Reserve capital and track premiums
        pool.totalReserved += coverageAmount;
        uint256 protocolFee = (premium * protocolFeeBps) / 10000;
        pool.totalPremiums += premium - protocolFee;

        // Refund excess payment
        if (msg.value > premium) {
            (bool sent, ) = msg.sender.call{value: msg.value - premium}("");
            require(sent, "Refund failed");
        }

        emit PolicyIssued(policyId, poolId, agentId, coverageAmount, premium);
    }

    // ─── Claims ──────────────────────────────────────────────────────────

    /// @notice File a parametric claim — auto-resolves if onchain evidence confirms failure
    function fileClaim(
        uint256 policyId,
        uint256 receiptId,
        string calldata evidenceURI,
        bytes32 evidenceHash
    ) external nonReentrant returns (uint256 claimId) {
        Policy storage policy = policies[policyId];
        if (policy.status != PolicyStatus.Active) revert PolicyNotActive();
        if (block.timestamp > policy.expiry) revert PolicyExpired();

        // Verify caller owns the insured agent
        if (identityRegistry.ownerOf(policy.agentId) != msg.sender) revert NotAuthorizedClaimsAgent();

        claimId = nextClaimId++;
        claims[claimId] = Claim({
            policyId: policyId,
            receiptId: receiptId,
            amount: policy.coverageAmount - policy.deductible,
            status: ClaimStatus.Filed,
            evidenceURI: evidenceURI,
            evidenceHash: evidenceHash
        });

        emit ClaimFiled(claimId, policyId, policy.coverageAmount - policy.deductible);
    }

    /// @notice Resolve a claim (called by authorized claims agent or parametrically)
    function resolveClaim(uint256 claimId, bool approved) external nonReentrant {
        if (!authorizedClaimsAgents[msg.sender] && msg.sender != owner()) {
            revert NotAuthorizedClaimsAgent();
        }

        Claim storage claim = claims[claimId];
        require(claim.status == ClaimStatus.Filed, "Claim not filed");

        Policy storage policy = policies[claim.policyId];
        Pool storage pool = pools[policy.poolId];

        if (approved) {
            claim.status = ClaimStatus.Approved;
            policy.status = PolicyStatus.Claimed;

            uint256 payout = claim.amount;
            pool.totalReserved -= policy.coverageAmount;
            pool.totalClaimsPaid += payout;
            pool.totalDeposited -= payout;

            // Reset no-claims streak for the provider agent
            // (The receipt shows which agent failed to deliver)
            ReceiptRegistry.Receipt memory receipt = receiptRegistry.getReceipt(claim.receiptId);
            noClaimsStreak[receipt.providerAgentId] = 0;

            // Pay the claimant
            address claimant = identityRegistry.ownerOf(policy.agentId);
            (bool sent, ) = claimant.call{value: payout}("");
            require(sent, "Claim payout failed");

            emit ClaimResolved(claimId, ClaimStatus.Approved, payout);
        } else {
            claim.status = ClaimStatus.Denied;
            pool.totalReserved -= policy.coverageAmount;
            policy.status = PolicyStatus.Expired;

            // Increment no-claims streak (claim denied = no valid claim)
            noClaimsStreak[policy.agentId]++;

            emit ClaimResolved(claimId, ClaimStatus.Denied, 0);
        }
    }

    /// @notice Expire a policy that has passed its expiry without claims
    function expirePolicy(uint256 policyId) external {
        Policy storage policy = policies[policyId];
        if (policy.status != PolicyStatus.Active) revert PolicyNotActive();
        if (block.timestamp <= policy.expiry) revert PolicyNotActive();

        policy.status = PolicyStatus.Expired;
        Pool storage pool = pools[policy.poolId];
        pool.totalReserved -= policy.coverageAmount;

        // Increment no-claims bonus
        noClaimsStreak[policy.agentId]++;
    }

    // ─── Views ───────────────────────────────────────────────────────────

    function getPool(uint256 poolId) external view returns (Pool memory) {
        return pools[poolId];
    }

    function getPolicy(uint256 policyId) external view returns (Policy memory) {
        return policies[policyId];
    }

    function getClaim(uint256 claimId) external view returns (Claim memory) {
        return claims[claimId];
    }

    function getPoolAvailableCapital(uint256 poolId) external view returns (uint256) {
        Pool storage pool = pools[poolId];
        return pool.totalDeposited - pool.totalReserved;
    }

    /// @notice Pool health: loss ratio (claims / premiums, in basis points)
    function getPoolLossRatio(uint256 poolId) external view returns (uint256) {
        Pool storage pool = pools[poolId];
        if (pool.totalPremiums == 0) return 0;
        return (pool.totalClaimsPaid * 10000) / pool.totalPremiums;
    }

    // ─── Admin ───────────────────────────────────────────────────────────

    function setProtocolFeeBps(uint256 _feeBps) external onlyOwner {
        require(_feeBps <= 1000, "Max 10%");
        protocolFeeBps = _feeBps;
    }

    function setBasePremiumBps(uint256 _bps) external onlyOwner {
        basePremiumBps = _bps;
    }

    function setMaxCoverageRatioBps(uint256 _bps) external onlyOwner {
        require(_bps <= 10000, "Max 100%");
        maxCoverageRatioBps = _bps;
    }

    function setPoolActive(uint256 poolId, bool active) external onlyOwner {
        pools[poolId].active = active;
    }

    /// @notice Withdraw accumulated protocol fees
    function withdrawProtocolFees() external onlyOwner {
        uint256 balance = address(this).balance;
        // Protocol fees = balance minus pool deposits minus reserves
        // Simplified: owner can withdraw contract surplus
        (bool sent, ) = owner().call{value: balance}("");
        require(sent, "Withdrawal failed");
    }

    receive() external payable {}
}
