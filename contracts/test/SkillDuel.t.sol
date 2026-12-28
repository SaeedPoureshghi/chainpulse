// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SkillDuel} from "../src/SkillDuel.sol";

contract SkillDuelTest is Test {
    SkillDuel internal duel;
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    uint256 internal stake = 0.01 ether;

    function setUp() public {
        duel = new SkillDuel();
        vm.deal(alice, 1 ether);
        vm.deal(bob, 1 ether);
    }

    function testCreateAndJoin() public {
        vm.prank(alice);
        uint256 id = duel.createMatch{value: stake}();
        assertEq(id, 1);

        vm.prank(bob);
        duel.joinMatch{value: stake}(id);

        SkillDuel.Match memory matchData = duel.getMatch(id);
        assertEq(matchData.playerB, bob);
        assertEq(uint256(matchData.phase), uint256(SkillDuel.Phase.Active));
    }

    function testPaperBeatsRock() public {
        uint256 id = _openAndJoin();
        bytes32 saltA = keccak256("alice-salt");
        bytes32 saltB = keccak256("bob-salt");

        bytes32 commitA = duel.commitmentHash(id, SkillDuel.Move.Paper, saltA, alice);
        bytes32 commitB = duel.commitmentHash(id, SkillDuel.Move.Rock, saltB, bob);
        vm.prank(alice);
        duel.commitMove(id, commitA);
        vm.prank(bob);
        duel.commitMove(id, commitB);

        vm.prank(alice);
        duel.revealMove(id, SkillDuel.Move.Paper, saltA);
        vm.prank(bob);
        duel.revealMove(id, SkillDuel.Move.Rock, saltB);

        SkillDuel.Match memory matchData = duel.getMatch(id);
        assertEq(matchData.winner, alice);
        assertEq(duel.pendingWithdrawals(alice), stake * 2);

        uint256 before = alice.balance;
        vm.prank(alice);
        duel.withdraw();
        assertEq(alice.balance, before + stake * 2);
    }

    function testDrawRefundsBoth() public {
        uint256 id = _openAndJoin();
        bytes32 saltA = keccak256("a");
        bytes32 saltB = keccak256("b");

        bytes32 commitA = duel.commitmentHash(id, SkillDuel.Move.Scissors, saltA, alice);
        bytes32 commitB = duel.commitmentHash(id, SkillDuel.Move.Scissors, saltB, bob);
        vm.prank(alice);
        duel.commitMove(id, commitA);
        vm.prank(bob);
        duel.commitMove(id, commitB);
        vm.prank(alice);
        duel.revealMove(id, SkillDuel.Move.Scissors, saltA);
        vm.prank(bob);
        duel.revealMove(id, SkillDuel.Move.Scissors, saltB);

        SkillDuel.Match memory matchData = duel.getMatch(id);
        assertTrue(matchData.draw);
        assertEq(duel.pendingWithdrawals(alice), stake);
        assertEq(duel.pendingWithdrawals(bob), stake);
    }

    function testRejectsWrongReveal() public {
        uint256 id = _openAndJoin();
        bytes32 saltA = keccak256("a");
        bytes32 saltB = keccak256("b");

        bytes32 commitA = duel.commitmentHash(id, SkillDuel.Move.Rock, saltA, alice);
        bytes32 commitB = duel.commitmentHash(id, SkillDuel.Move.Paper, saltB, bob);
        vm.prank(alice);
        duel.commitMove(id, commitA);
        vm.prank(bob);
        duel.commitMove(id, commitB);

        vm.prank(alice);
        vm.expectRevert(SkillDuel.InvalidReveal.selector);
        duel.revealMove(id, SkillDuel.Move.Paper, saltA);
    }

    function testCancelAfterJoinTimeout() public {
        vm.prank(alice);
        uint256 id = duel.createMatch{value: stake}();

        uint64 joinWindow = duel.JOIN_WINDOW();
        vm.warp(block.timestamp + joinWindow + 1);
        vm.prank(alice);
        duel.cancelOpenMatch(id);

        assertEq(duel.pendingWithdrawals(alice), stake);
    }

    function testCommitTimeoutAwardsCommitter() public {
        uint256 id = _openAndJoin();
        bytes32 saltA = keccak256("a");

        bytes32 commitA = duel.commitmentHash(id, SkillDuel.Move.Rock, saltA, alice);
        vm.prank(alice);
        duel.commitMove(id, commitA);

        uint64 commitWindow = duel.COMMIT_WINDOW();
        vm.warp(block.timestamp + commitWindow + 1);
        duel.claimCommitTimeout(id);

        SkillDuel.Match memory matchData = duel.getMatch(id);
        assertEq(matchData.winner, alice);
        assertEq(duel.pendingWithdrawals(alice), stake * 2);
    }

    function testRevealTimeoutAwardsRevealer() public {
        uint256 id = _openAndJoin();
        bytes32 saltA = keccak256("a");
        bytes32 saltB = keccak256("b");

        bytes32 commitA = duel.commitmentHash(id, SkillDuel.Move.Rock, saltA, alice);
        bytes32 commitB = duel.commitmentHash(id, SkillDuel.Move.Paper, saltB, bob);
        vm.prank(alice);
        duel.commitMove(id, commitA);
        vm.prank(bob);
        duel.commitMove(id, commitB);
        vm.prank(alice);
        duel.revealMove(id, SkillDuel.Move.Rock, saltA);

        uint64 revealWindow = duel.REVEAL_WINDOW();
        vm.warp(block.timestamp + revealWindow + 1);
        duel.claimRevealTimeout(id);

        SkillDuel.Match memory matchData = duel.getMatch(id);
        assertEq(matchData.winner, alice);
        assertEq(duel.pendingWithdrawals(alice), stake * 2);
    }

    function testCannotJoinOwnMatch() public {
        vm.prank(alice);
        uint256 id = duel.createMatch{value: stake}();
        vm.prank(alice);
        vm.expectRevert(SkillDuel.CannotJoinOwnMatch.selector);
        duel.joinMatch{value: stake}(id);
    }

    function testStakeBounds() public {
        vm.prank(alice);
        vm.expectRevert(SkillDuel.InvalidStake.selector);
        duel.createMatch{value: 0.0001 ether}();
    }

    function testCommitFromOtherMatchCannotBeRevealed() public {
        uint256 firstId = _openAndJoin();
        bytes32 saltA = keccak256("replay-a");
        bytes32 commitA1 = duel.commitmentHash(firstId, SkillDuel.Move.Rock, saltA, alice);
        bytes32 commitB1 = duel.commitmentHash(firstId, SkillDuel.Move.Paper, keccak256("b1"), bob);
        vm.prank(alice);
        duel.commitMove(firstId, commitA1);
        vm.prank(bob);
        duel.commitMove(firstId, commitB1);

        // Second match: alice replays the commitment she made in the first match.
        uint256 secondId = _openAndJoin();
        vm.prank(alice);
        duel.commitMove(secondId, commitA1);
        vm.prank(bob);
        duel.commitMove(secondId, duel.commitmentHash(secondId, SkillDuel.Move.Scissors, keccak256("b2"), bob));

        vm.prank(alice);
        vm.expectRevert(SkillDuel.InvalidReveal.selector);
        duel.revealMove(secondId, SkillDuel.Move.Rock, saltA);
    }

    function testSameMoveAndSaltAreUnlinkableAcrossMatches() public view {
        bytes32 salt = keccak256("reused");
        bytes32 inMatchOne = duel.commitmentHash(1, SkillDuel.Move.Rock, salt, alice);
        bytes32 inMatchTwo = duel.commitmentHash(2, SkillDuel.Move.Rock, salt, alice);
        assertTrue(inMatchOne != inMatchTwo);
    }

    function testCommitmentBoundToContract() public {
        SkillDuel other = new SkillDuel();
        bytes32 salt = keccak256("same");
        assertTrue(
            duel.commitmentHash(1, SkillDuel.Move.Rock, salt, alice)
                != other.commitmentHash(1, SkillDuel.Move.Rock, salt, alice)
        );
    }

    function _openAndJoin() internal returns (uint256 id) {
        vm.prank(alice);
        id = duel.createMatch{value: stake}();
        vm.prank(bob);
        duel.joinMatch{value: stake}(id);
    }
}
