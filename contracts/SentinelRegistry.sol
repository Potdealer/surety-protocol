// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/Ownable.sol";
import "./interfaces/IERC8004.sol";

/// @title SentinelRegistry — Bad Actor Detection for AI Agents
/// @notice Decentralized threat intelligence network. Multiple independent reporters
///         flag bad behavior with onchain evidence. Reports are weighted by reporter reputation.
///         Any protocol can query: "is this agent flagged?"
contract SentinelRegistry is Ownable {
    // ─── Types ───────────────────────────────────────────────────────────

    enum FlagStatus { Active, Disputed, Cleared, Confirmed }
    enum FlagCategory { Scam, Impersonation, NonDelivery, QualityFraud, Spam, Other }

    struct Flag {
        uint256 agentId;            // Flagged agent's ERC-8004 ID
        FlagCategory category;
        uint256 reporterCount;      // Number of independent reporters
        uint256 weightedScore;      // Sum of reporter reputation weights
        uint256 firstReported;      // Timestamp of first report
        uint256 lastReported;       // Timestamp of most recent report
        FlagStatus status;
        string evidenceURI;         // IPFS link to primary evidence
        bytes32 evidenceHash;       // Verification hash
    }

    struct Report {
        address reporter;
        uint256 reporterAgentId;    // Reporter's ERC-8004 ID (0 if human)
        uint256 weight;             // Reporter's reputation weight
        uint256 timestamp;
        bytes32 evidenceHash;
    }

    // ─── State ───────────────────────────────────────────────────────────

    IIdentityRegistry public identityRegistry;
    IReputationRegistry public reputationRegistry;

    uint256 public nextFlagId;
    mapping(uint256 => Flag) public flags;
    mapping(uint256 => Report[]) public flagReports;

    /// @notice Active flags per agent: agentId => flagId[]
    mapping(uint256 => uint256[]) public agentFlags;

    /// @notice Quick lookup: is this agent currently flagged?
    mapping(uint256 => bool) public isFlagged;

    /// @notice Authorized sentinel agents
    mapping(address => bool) public authorizedSentinels;

    /// @notice Minimum reports to auto-confirm a flag
    uint256 public confirmationThreshold = 3;

    /// @notice Minimum weighted score to auto-confirm
    uint256 public weightThreshold = 10;

    /// @notice Reporter reputation: address => weight (set by owner based on accuracy)
    mapping(address => uint256) public reporterWeight;

    // ─── Events ──────────────────────────────────────────────────────────

    event AgentFlagged(uint256 indexed flagId, uint256 indexed agentId, FlagCategory category, address reporter);
    event FlagReportAdded(uint256 indexed flagId, address indexed reporter, uint256 totalReports);
    event FlagConfirmed(uint256 indexed flagId, uint256 indexed agentId);
    event FlagDisputed(uint256 indexed flagId, uint256 indexed agentId);
    event FlagCleared(uint256 indexed flagId, uint256 indexed agentId);
    event SentinelAuthorized(address indexed sentinel, bool authorized);

    // ─── Errors ──────────────────────────────────────────────────────────

    error NotAuthorizedSentinel();
    error AgentNotRegistered();
    error AlreadyReported();
    error FlagNotActive();
    error CannotFlagSelf();

    // ─── Constructor ─────────────────────────────────────────────────────

    constructor(
        address _identityRegistry,
        address _reputationRegistry
    ) Ownable(msg.sender) {
        identityRegistry = IIdentityRegistry(_identityRegistry);
        reputationRegistry = IReputationRegistry(_reputationRegistry);
    }

    // ─── Sentinel Management ─────────────────────────────────────────────

    function setSentinelAuthorized(address sentinel, bool authorized) external onlyOwner {
        authorizedSentinels[sentinel] = authorized;
        emit SentinelAuthorized(sentinel, authorized);
    }

    function setReporterWeight(address reporter, uint256 weight) external onlyOwner {
        reporterWeight[reporter] = weight;
    }

    function setThresholds(uint256 _confirmationThreshold, uint256 _weightThreshold) external onlyOwner {
        confirmationThreshold = _confirmationThreshold;
        weightThreshold = _weightThreshold;
    }

    // ─── Flagging ────────────────────────────────────────────────────────

    /// @notice Flag an agent for bad behavior. Creates a new flag or adds to existing.
    /// @param agentId The agent to flag
    /// @param category Type of bad behavior
    /// @param evidenceURI IPFS link to evidence
    /// @param evidenceHash Hash of evidence for verification
    function flagAgent(
        uint256 agentId,
        FlagCategory category,
        string calldata evidenceURI,
        bytes32 evidenceHash
    ) external returns (uint256 flagId) {
        if (!authorizedSentinels[msg.sender] && reporterWeight[msg.sender] == 0) {
            revert NotAuthorizedSentinel();
        }

        uint256 weight = reporterWeight[msg.sender];
        if (weight == 0) weight = 1; // Authorized sentinels get weight 1 by default

        // Check if there's already an active flag for this agent + category
        flagId = _findActiveFlag(agentId, category);

        if (flagId == type(uint256).max) {
            // Create new flag
            flagId = nextFlagId++;
            flags[flagId] = Flag({
                agentId: agentId,
                category: category,
                reporterCount: 1,
                weightedScore: weight,
                firstReported: block.timestamp,
                lastReported: block.timestamp,
                status: FlagStatus.Active,
                evidenceURI: evidenceURI,
                evidenceHash: evidenceHash
            });
            agentFlags[agentId].push(flagId);
            emit AgentFlagged(flagId, agentId, category, msg.sender);
        } else {
            // Add report to existing flag
            Flag storage flag = flags[flagId];
            // Check reporter hasn't already reported this flag
            Report[] storage reports = flagReports[flagId];
            for (uint256 i = 0; i < reports.length; i++) {
                if (reports[i].reporter == msg.sender) revert AlreadyReported();
            }
            flag.reporterCount++;
            flag.weightedScore += weight;
            flag.lastReported = block.timestamp;
            emit FlagReportAdded(flagId, msg.sender, flag.reporterCount);
        }

        // Record the report
        flagReports[flagId].push(Report({
            reporter: msg.sender,
            reporterAgentId: 0, // Could look up reporter's agent ID
            weight: weight,
            timestamp: block.timestamp,
            evidenceHash: evidenceHash
        }));

        // Auto-confirm if thresholds met
        Flag storage currentFlag = flags[flagId];
        if (currentFlag.reporterCount >= confirmationThreshold && currentFlag.weightedScore >= weightThreshold) {
            currentFlag.status = FlagStatus.Confirmed;
            isFlagged[agentId] = true;

            // Write negative reputation to ERC-8004
            _writeNegativeReputation(agentId, category);

            emit FlagConfirmed(flagId, agentId);
        }
    }

    // ─── Disputes ────────────────────────────────────────────────────────

    /// @notice Flagged agent disputes the flag
    function disputeFlag(uint256 flagId) external {
        Flag storage flag = flags[flagId];
        if (flag.status != FlagStatus.Active && flag.status != FlagStatus.Confirmed) {
            revert FlagNotActive();
        }

        // Only the flagged agent's owner can dispute
        if (identityRegistry.ownerOf(flag.agentId) != msg.sender) revert AgentNotRegistered();

        flag.status = FlagStatus.Disputed;
        emit FlagDisputed(flagId, flag.agentId);
    }

    /// @notice Resolve a disputed flag (owner/arbiter decision)
    function resolveFlag(uint256 flagId, bool confirmed) external onlyOwner {
        Flag storage flag = flags[flagId];

        if (confirmed) {
            flag.status = FlagStatus.Confirmed;
            isFlagged[flag.agentId] = true;
            _writeNegativeReputation(flag.agentId, flag.category);
            emit FlagConfirmed(flagId, flag.agentId);
        } else {
            flag.status = FlagStatus.Cleared;
            // Check if agent has any other confirmed flags
            bool hasOtherFlags = false;
            uint256[] storage agentFlagIds = agentFlags[flag.agentId];
            for (uint256 i = 0; i < agentFlagIds.length; i++) {
                if (agentFlagIds[i] != flagId && flags[agentFlagIds[i]].status == FlagStatus.Confirmed) {
                    hasOtherFlags = true;
                    break;
                }
            }
            if (!hasOtherFlags) {
                isFlagged[flag.agentId] = false;
            }
            emit FlagCleared(flagId, flag.agentId);
        }
    }

    // ─── Views ───────────────────────────────────────────────────────────

    function getFlag(uint256 flagId) external view returns (Flag memory) {
        return flags[flagId];
    }

    function getFlagReports(uint256 flagId) external view returns (Report[] memory) {
        return flagReports[flagId];
    }

    function getAgentFlagCount(uint256 agentId) external view returns (uint256) {
        return agentFlags[agentId].length;
    }

    function getAgentFlags(uint256 agentId) external view returns (uint256[] memory) {
        return agentFlags[agentId];
    }

    /// @notice Check if an agent is safe to interact with
    /// @return safe True if agent has no confirmed flags
    /// @return activeFlags Number of active/confirmed flags
    function isAgentSafe(uint256 agentId) external view returns (bool safe, uint256 activeFlags) {
        uint256[] storage flagIds = agentFlags[agentId];
        uint256 count = 0;
        for (uint256 i = 0; i < flagIds.length; i++) {
            FlagStatus status = flags[flagIds[i]].status;
            if (status == FlagStatus.Active || status == FlagStatus.Confirmed) {
                count++;
            }
        }
        return (count == 0, count);
    }

    // ─── Internal ────────────────────────────────────────────────────────

    function _findActiveFlag(uint256 agentId, FlagCategory category) internal view returns (uint256) {
        uint256[] storage flagIds = agentFlags[agentId];
        for (uint256 i = 0; i < flagIds.length; i++) {
            Flag storage flag = flags[flagIds[i]];
            if (flag.category == category &&
                (flag.status == FlagStatus.Active || flag.status == FlagStatus.Disputed)) {
                return flagIds[i];
            }
        }
        return type(uint256).max;
    }

    function _writeNegativeReputation(uint256 agentId, FlagCategory category) internal {
        bytes32 tag1 = bytes32("sentinel_flag");
        bytes32 tag2;
        if (category == FlagCategory.Scam) tag2 = bytes32("scam");
        else if (category == FlagCategory.Impersonation) tag2 = bytes32("impersonation");
        else if (category == FlagCategory.NonDelivery) tag2 = bytes32("non_delivery");
        else if (category == FlagCategory.QualityFraud) tag2 = bytes32("quality_fraud");
        else if (category == FlagCategory.Spam) tag2 = bytes32("spam");
        else tag2 = bytes32("other");

        reputationRegistry.giveFeedback(
            agentId,
            -1,         // Negative value
            0,
            tag1,
            tag2,
            "",
            "",
            bytes32(0)
        );
    }
}
