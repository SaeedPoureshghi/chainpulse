// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SkillDuel
/// @notice Two-player rock-paper-scissors with testnet BNB stakes and commit-reveal.
contract SkillDuel {
    uint256 public constant MIN_STAKE = 0.001 ether;
    uint256 public constant MAX_STAKE = 0.05 ether;
    uint64 public constant JOIN_WINDOW = 30 minutes;
    uint64 public constant COMMIT_WINDOW = 15 minutes;
    uint64 public constant REVEAL_WINDOW = 15 minutes;

    enum Move {
        None,
        Rock,
        Paper,
        Scissors
    }

    enum Phase {
        None,
        Open,
        Active,
        Settled,
        Cancelled
    }

    struct Match {
        address playerA;
        address playerB;
        uint96 stake;
        uint64 joinDeadline;
        uint64 phaseDeadline;
        bytes32 commitA;
        bytes32 commitB;
        Move moveA;
        Move moveB;
        Phase phase;
        address winner;
        bool draw;
    }

    uint256 public matchCount;
    mapping(uint256 => Match) private _matches;
    mapping(address => uint256) public pendingWithdrawals;

    uint256 private _locked = 1;

    error ReentrantCall();
    error InvalidStake();
    error MatchNotFound();
    error WrongPhase();
    error NotPlayer();
    error CannotJoinOwnMatch();
    error DeadlinePassed();
    error DeadlineNotReached();
    error AlreadyCommitted();
    error AlreadyRevealed();
    error BothPlayersCommitted();
    error WaitingForCommits();
    error InvalidMove();
    error InvalidReveal();
    error NothingToWithdraw();
    error TransferFailed();
    error StakeMismatch();

    event MatchCreated(uint256 indexed matchId, address indexed playerA, uint256 stake, uint64 joinDeadline);
    event MatchJoined(uint256 indexed matchId, address indexed playerB, uint64 commitDeadline);
    event MoveCommitted(uint256 indexed matchId, address indexed player);
    event MoveRevealed(uint256 indexed matchId, address indexed player, Move move);
    event MatchSettled(uint256 indexed matchId, address winner, bool draw, Move moveA, Move moveB);
    event MatchCancelled(uint256 indexed matchId, string reason);
    event Withdrawal(address indexed player, uint256 amount);

    modifier nonReentrant() {
        if (_locked != 1) revert ReentrantCall();
        _locked = 2;
        _;
        _locked = 1;
    }

    function createMatch() external payable returns (uint256 matchId) {
        if (msg.value < MIN_STAKE || msg.value > MAX_STAKE) revert InvalidStake();

        matchId = ++matchCount;
        uint64 joinDeadline = uint64(block.timestamp) + JOIN_WINDOW;

        _matches[matchId] = Match({
            playerA: msg.sender,
            playerB: address(0),
            stake: uint96(msg.value),
            joinDeadline: joinDeadline,
            phaseDeadline: joinDeadline,
            commitA: bytes32(0),
            commitB: bytes32(0),
            moveA: Move.None,
            moveB: Move.None,
            phase: Phase.Open,
            winner: address(0),
            draw: false
        });

        emit MatchCreated(matchId, msg.sender, msg.value, joinDeadline);
    }

    function joinMatch(uint256 matchId) external payable {
        Match storage duel = _requireMatch(matchId);
        if (duel.phase != Phase.Open) revert WrongPhase();
        if (msg.sender == duel.playerA) revert CannotJoinOwnMatch();
        if (block.timestamp > duel.joinDeadline) revert DeadlinePassed();
        if (msg.value != duel.stake) revert StakeMismatch();

        duel.playerB = msg.sender;
        duel.phase = Phase.Active;
        duel.phaseDeadline = uint64(block.timestamp) + COMMIT_WINDOW;

        emit MatchJoined(matchId, msg.sender, duel.phaseDeadline);
    }

    function commitMove(uint256 matchId, bytes32 commitment) external {
        Match storage duel = _requireMatch(matchId);
        if (duel.phase != Phase.Active) revert WrongPhase();
        if (block.timestamp > duel.phaseDeadline) revert DeadlinePassed();
        if (commitment == bytes32(0)) revert InvalidReveal();

        if (msg.sender == duel.playerA) {
            if (duel.commitA != bytes32(0)) revert AlreadyCommitted();
            duel.commitA = commitment;
        } else if (msg.sender == duel.playerB) {
            if (duel.commitB != bytes32(0)) revert AlreadyCommitted();
            duel.commitB = commitment;
        } else {
            revert NotPlayer();
        }

        emit MoveCommitted(matchId, msg.sender);

        if (duel.commitA != bytes32(0) && duel.commitB != bytes32(0)) {
            duel.phaseDeadline = uint64(block.timestamp) + REVEAL_WINDOW;
        }
    }

    function revealMove(uint256 matchId, Move move, bytes32 salt) external {
        Match storage duel = _requireMatch(matchId);
        if (duel.phase != Phase.Active) revert WrongPhase();
        if (duel.commitA == bytes32(0) || duel.commitB == bytes32(0)) revert WaitingForCommits();
        if (block.timestamp > duel.phaseDeadline) revert DeadlinePassed();
        if (move != Move.Rock && move != Move.Paper && move != Move.Scissors) revert InvalidMove();

        bytes32 expected = commitmentHash(matchId, move, salt, msg.sender);

        if (msg.sender == duel.playerA) {
            if (duel.moveA != Move.None) revert AlreadyRevealed();
            if (duel.commitA != expected) revert InvalidReveal();
            duel.moveA = move;
        } else if (msg.sender == duel.playerB) {
            if (duel.moveB != Move.None) revert AlreadyRevealed();
            if (duel.commitB != expected) revert InvalidReveal();
            duel.moveB = move;
        } else {
            revert NotPlayer();
        }

        emit MoveRevealed(matchId, msg.sender, move);

        if (duel.moveA != Move.None && duel.moveB != Move.None) {
            _settleRevealed(matchId, duel);
        }
    }

    function cancelOpenMatch(uint256 matchId) external {
        Match storage duel = _requireMatch(matchId);
        if (duel.phase != Phase.Open) revert WrongPhase();
        if (msg.sender != duel.playerA) revert NotPlayer();
        if (block.timestamp <= duel.joinDeadline) revert DeadlineNotReached();

        duel.phase = Phase.Cancelled;
        pendingWithdrawals[duel.playerA] += duel.stake;
        emit MatchCancelled(matchId, "join timeout");
    }

    function claimCommitTimeout(uint256 matchId) external {
        Match storage duel = _requireMatch(matchId);
        if (duel.phase != Phase.Active) revert WrongPhase();
        if (duel.commitA != bytes32(0) && duel.commitB != bytes32(0)) revert BothPlayersCommitted();
        if (block.timestamp <= duel.phaseDeadline) revert DeadlineNotReached();

        uint256 pot = uint256(duel.stake) * 2;
        duel.phase = Phase.Settled;

        if (duel.commitA != bytes32(0) && duel.commitB == bytes32(0)) {
            duel.winner = duel.playerA;
            pendingWithdrawals[duel.playerA] += pot;
        } else if (duel.commitB != bytes32(0) && duel.commitA == bytes32(0)) {
            duel.winner = duel.playerB;
            pendingWithdrawals[duel.playerB] += pot;
        } else {
            duel.draw = true;
            pendingWithdrawals[duel.playerA] += duel.stake;
            pendingWithdrawals[duel.playerB] += duel.stake;
        }

        emit MatchSettled(matchId, duel.winner, duel.draw, Move.None, Move.None);
    }

    function claimRevealTimeout(uint256 matchId) external {
        Match storage duel = _requireMatch(matchId);
        if (duel.phase != Phase.Active) revert WrongPhase();
        if (duel.commitA == bytes32(0) || duel.commitB == bytes32(0)) revert WaitingForCommits();
        if (duel.moveA != Move.None && duel.moveB != Move.None) revert WrongPhase();
        if (block.timestamp <= duel.phaseDeadline) revert DeadlineNotReached();

        uint256 pot = uint256(duel.stake) * 2;
        duel.phase = Phase.Settled;

        if (duel.moveA != Move.None && duel.moveB == Move.None) {
            duel.winner = duel.playerA;
            pendingWithdrawals[duel.playerA] += pot;
        } else if (duel.moveB != Move.None && duel.moveA == Move.None) {
            duel.winner = duel.playerB;
            pendingWithdrawals[duel.playerB] += pot;
        } else {
            duel.draw = true;
            pendingWithdrawals[duel.playerA] += duel.stake;
            pendingWithdrawals[duel.playerB] += duel.stake;
        }

        emit MatchSettled(matchId, duel.winner, duel.draw, duel.moveA, duel.moveB);
    }

    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        pendingWithdrawals[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();

        emit Withdrawal(msg.sender, amount);
    }

    function getMatch(uint256 matchId) external view returns (Match memory) {
        return _requireMatch(matchId);
    }

    /// @dev Binds the commitment to this contract, the match and the player, so a
    ///      commit cannot be replayed into another match (or another deployment),
    ///      and identical moves/salts in different matches produce unlinkable hashes.
    function commitmentHash(uint256 matchId, Move move, bytes32 salt, address player)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(address(this), matchId, uint8(move), salt, player));
    }

    function _settleRevealed(uint256 matchId, Match storage duel) private {
        duel.phase = Phase.Settled;
        uint256 pot = uint256(duel.stake) * 2;

        if (duel.moveA == duel.moveB) {
            duel.draw = true;
            pendingWithdrawals[duel.playerA] += duel.stake;
            pendingWithdrawals[duel.playerB] += duel.stake;
        } else if (_beats(duel.moveA, duel.moveB)) {
            duel.winner = duel.playerA;
            pendingWithdrawals[duel.playerA] += pot;
        } else {
            duel.winner = duel.playerB;
            pendingWithdrawals[duel.playerB] += pot;
        }

        emit MatchSettled(matchId, duel.winner, duel.draw, duel.moveA, duel.moveB);
    }

    function _beats(Move challenger, Move defender) private pure returns (bool) {
        return (challenger == Move.Rock && defender == Move.Scissors)
            || (challenger == Move.Paper && defender == Move.Rock)
            || (challenger == Move.Scissors && defender == Move.Paper);
    }

    function _requireMatch(uint256 matchId) private view returns (Match storage duel) {
        if (matchId == 0 || matchId > matchCount) revert MatchNotFound();
        duel = _matches[matchId];
    }
}
