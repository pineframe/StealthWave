// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint128, euint32, externalEuint128} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title StealthWave
/// @notice Wave-based encrypted group messaging using Zama FHE
contract StealthWave is ZamaEthereumConfig {
    struct Wave {
        string name;
        address creator;
        euint32 secretKey;
        uint256 createdAt;
        uint256 messageCount;
    }

    struct EncryptedMessage {
        address sender;
        euint128 lockedPayload;
        uint256 timestamp;
    }

    uint256 private _waveCount;
    mapping(uint256 => Wave) private _waves;
    mapping(uint256 => mapping(address => bool)) private _members;
    mapping(uint256 => address[]) private _memberList;
    mapping(uint256 => EncryptedMessage[]) private _messages;

    event WaveCreated(uint256 indexed waveId, address indexed creator, string name);
    event WaveJoined(uint256 indexed waveId, address indexed member);
    event MessageSent(uint256 indexed waveId, address indexed sender, uint256 indexed messageIndex);

    error WaveNotFound(uint256 waveId);
    error AlreadyMember(uint256 waveId, address account);
    error NotMember(uint256 waveId, address account);
    error InvalidMessageIndex(uint256 waveId, uint256 index);

    modifier waveExists(uint256 waveId) {
        if (bytes(_waves[waveId].name).length == 0) {
            revert WaveNotFound(waveId);
        }
        _;
    }

    /// @notice Create a new wave with a random 8-digit secret
    function createWave(string calldata name) external returns (uint256 waveId) {
        require(bytes(name).length > 0, "Name required");

        waveId = ++_waveCount;

        // Generate an 8-digit secret between 10,000,000 and 99,999,999
        euint32 randomBase = FHE.randEuint32();
        euint32 bounded = FHE.rem(randomBase, 90_000_000);
        euint32 secretKey = FHE.add(bounded, FHE.asEuint32(10_000_000));

        Wave storage wave = _waves[waveId];
        wave.name = name;
        wave.creator = msg.sender;
        wave.secretKey = secretKey;
        wave.createdAt = block.timestamp;

        _members[waveId][msg.sender] = true;
        _memberList[waveId].push(msg.sender);

        FHE.allowThis(secretKey);
        FHE.allow(secretKey, msg.sender);

        emit WaveCreated(waveId, msg.sender, name);
    }

    /// @notice Join an existing wave and receive decryption rights for the wave secret and messages
    function joinWave(uint256 waveId) external waveExists(waveId) {
        if (_members[waveId][msg.sender]) {
            revert AlreadyMember(waveId, msg.sender);
        }

        _members[waveId][msg.sender] = true;
        _memberList[waveId].push(msg.sender);

        FHE.allow(_waves[waveId].secretKey, msg.sender);
        _allowMessageHistory(waveId, msg.sender);

        emit WaveJoined(waveId, msg.sender);
    }

    /// @notice Post a new encrypted message that is locked with the wave secret
    function sendMessage(
        uint256 waveId,
        externalEuint128 encryptedContent,
        bytes calldata inputProof
    ) external waveExists(waveId) {
        if (!_members[waveId][msg.sender]) {
            revert NotMember(waveId, msg.sender);
        }

        euint128 content = FHE.fromExternal(encryptedContent, inputProof);
        euint128 lockedPayload = FHE.add(content, FHE.asEuint128(_waves[waveId].secretKey));

        EncryptedMessage memory messageData =
            EncryptedMessage({sender: msg.sender, lockedPayload: lockedPayload, timestamp: block.timestamp});

        _messages[waveId].push(messageData);
        _waves[waveId].messageCount++;

        FHE.allowThis(lockedPayload);
        address[] storage members = _memberList[waveId];
        for (uint256 i = 0; i < members.length; i++) {
            FHE.allow(lockedPayload, members[i]);
        }

        emit MessageSent(waveId, msg.sender, _messages[waveId].length - 1);
    }

    function _allowMessageHistory(uint256 waveId, address account) internal {
        EncryptedMessage[] storage messages = _messages[waveId];
        for (uint256 i = 0; i < messages.length; i++) {
            FHE.allow(messages[i].lockedPayload, account);
        }
    }

    /// @notice Get summary details for a wave
    function getWave(
        uint256 waveId
    )
        external
        view
        waveExists(waveId)
        returns (string memory name, address creator, uint256 createdAt, uint256 memberCount, uint256 messageCount)
    {
        Wave storage wave = _waves[waveId];
        return (wave.name, wave.creator, wave.createdAt, _memberList[waveId].length, wave.messageCount);
    }

    /// @notice Retrieve the encrypted secret for a member
    function getWaveSecret(uint256 waveId, address requester) external view waveExists(waveId) returns (euint32) {
        if (!_members[waveId][requester]) {
            revert NotMember(waveId, requester);
        }
        return _waves[waveId].secretKey;
    }

    /// @notice Total number of created waves
    function getTotalWaves() external view returns (uint256) {
        return _waveCount;
    }

    /// @notice Check membership for a wave
    function isMember(uint256 waveId, address account) external view returns (bool) {
        return _members[waveId][account];
    }

    /// @notice Get all member addresses of a wave
    function getMembers(uint256 waveId) external view waveExists(waveId) returns (address[] memory) {
        return _memberList[waveId];
    }

    /// @notice Retrieve a specific message for a member
    function getMessage(
        uint256 waveId,
        uint256 index,
        address requester
    ) external view waveExists(waveId) returns (address sender, euint128 lockedPayload, uint256 timestamp) {
        if (!_members[waveId][requester]) {
            revert NotMember(waveId, requester);
        }
        if (index >= _messages[waveId].length) {
            revert InvalidMessageIndex(waveId, index);
        }

        EncryptedMessage storage messageData = _messages[waveId][index];
        return (messageData.sender, messageData.lockedPayload, messageData.timestamp);
    }

    /// @notice Get how many messages were posted in a wave
    function getMessageCount(uint256 waveId) external view waveExists(waveId) returns (uint256) {
        return _messages[waveId].length;
    }
}
