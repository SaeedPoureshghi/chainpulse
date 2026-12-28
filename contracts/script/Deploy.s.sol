// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {SkillDuel} from "../src/SkillDuel.sol";

contract Deploy is Script {
    function run() external returns (SkillDuel duel) {
        vm.startBroadcast();
        duel = new SkillDuel();
        vm.stopBroadcast();
        console2.log("SkillDuel deployed at", address(duel));
    }
}
