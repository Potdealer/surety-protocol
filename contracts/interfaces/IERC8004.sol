// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ERC-8004 Identity Registry Interface
/// @notice Agent identity as ERC-721 tokens linked to operator wallets
interface IIdentityRegistry {
    function register(string calldata agentURI) external returns (uint256 agentId);
    function agentURI(uint256 agentId) external view returns (string memory);
    function ownerOf(uint256 agentId) external view returns (address);
    function totalSupply() external view returns (uint256);
}

/// @title ERC-8004 Reputation Registry Interface
/// @notice Open feedback system for agent reputation
interface IReputationRegistry {
    /// @notice Submit feedback for an agent
    /// @param agentId The ERC-8004 agent identity
    /// @param value Numeric feedback value
    /// @param decimals Decimal places for value
    /// @param tag1 Primary category tag
    /// @param tag2 Secondary category tag
    /// @param endpoint Service endpoint being rated
    /// @param feedbackURI IPFS URI with detailed feedback
    /// @param feedbackHash Hash of feedback data for verification
    function giveFeedback(
        uint256 agentId,
        int256 value,
        uint8 decimals,
        bytes32 tag1,
        bytes32 tag2,
        string calldata endpoint,
        string calldata feedbackURI,
        bytes32 feedbackHash
    ) external;
}

/// @title ERC-8004 Validation Registry Interface
/// @notice Independent verification credentials for agents
interface IValidationRegistry {
    /// @notice Request validation from a specific validator
    function validationRequest(
        uint256 agentId,
        address validator,
        string calldata validationURI
    ) external returns (uint256 requestId);

    /// @notice Validator responds to a validation request
    function validationResponse(
        uint256 requestId,
        bool approved,
        string calldata responseURI,
        bytes32 responseHash
    ) external;
}
