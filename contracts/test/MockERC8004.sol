// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../interfaces/IERC8004.sol";

/// @title Mock Identity Registry for testing
contract MockIdentityRegistry is IIdentityRegistry {
    uint256 private _nextId = 1;
    mapping(uint256 => address) private _owners;
    mapping(uint256 => string) private _uris;

    function register(string calldata agentURI) external returns (uint256 agentId) {
        agentId = _nextId++;
        _owners[agentId] = msg.sender;
        _uris[agentId] = agentURI;
    }

    function registerFor(address owner, string calldata agentURI) external returns (uint256 agentId) {
        agentId = _nextId++;
        _owners[agentId] = owner;
        _uris[agentId] = agentURI;
    }

    function agentURI(uint256 agentId) external view returns (string memory) {
        return _uris[agentId];
    }

    function ownerOf(uint256 agentId) external view returns (address) {
        return _owners[agentId];
    }

    function totalSupply() external view returns (uint256) {
        return _nextId - 1;
    }
}

/// @title Mock Reputation Registry for testing
contract MockReputationRegistry is IReputationRegistry {
    struct FeedbackEntry {
        uint256 agentId;
        int256 value;
        uint8 decimals;
        bytes32 tag1;
        bytes32 tag2;
        string endpoint;
        string feedbackURI;
        bytes32 feedbackHash;
    }

    FeedbackEntry[] public feedbackEntries;

    function giveFeedback(
        uint256 agentId,
        int256 value,
        uint8 decimals,
        bytes32 tag1,
        bytes32 tag2,
        string calldata endpoint,
        string calldata feedbackURI,
        bytes32 feedbackHash
    ) external {
        feedbackEntries.push(FeedbackEntry({
            agentId: agentId,
            value: value,
            decimals: decimals,
            tag1: tag1,
            tag2: tag2,
            endpoint: endpoint,
            feedbackURI: feedbackURI,
            feedbackHash: feedbackHash
        }));
    }

    function getFeedbackCount() external view returns (uint256) {
        return feedbackEntries.length;
    }

    function getFeedback(uint256 index) external view returns (FeedbackEntry memory) {
        return feedbackEntries[index];
    }
}

/// @title Mock Validation Registry for testing
contract MockValidationRegistry is IValidationRegistry {
    uint256 private _nextRequestId = 1;

    struct Request {
        uint256 agentId;
        address validator;
        string validationURI;
        bool responded;
        bool approved;
    }

    mapping(uint256 => Request) public requests;

    function validationRequest(
        uint256 agentId,
        address validator,
        string calldata validationURI
    ) external returns (uint256 requestId) {
        requestId = _nextRequestId++;
        requests[requestId] = Request({
            agentId: agentId,
            validator: validator,
            validationURI: validationURI,
            responded: false,
            approved: false
        });
    }

    function validationResponse(
        uint256 requestId,
        bool approved,
        string calldata,
        bytes32
    ) external {
        Request storage req = requests[requestId];
        require(msg.sender == req.validator, "Not validator");
        req.responded = true;
        req.approved = approved;
    }
}
