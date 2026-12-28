import { type Address, type Hex, encodePacked, keccak256, parseAbi } from "viem";

export const BSC_TESTNET_ID = 97;
export const BSC_TESTNET_RPC = "https://bsc-testnet-dataseed.bnbchain.org";
export const BSC_TESTNET_EXPLORER = "https://testnet.bscscan.com";
export const FAUCET_URL = "https://www.bnbchain.org/en/testnet-faucet";

export const MIN_STAKE_BNB = "0.001";
export const MAX_STAKE_BNB = "0.05";
export const DEFAULT_STAKE_BNB = "0.01";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

// Public testnet deployment. Override with NEXT_PUBLIC_SKILL_DUEL_ADDRESS if needed.
export const DEPLOYED_SKILL_DUEL_ADDRESS = ZERO_ADDRESS;

export const skillDuelAbi = parseAbi([
  "function MIN_STAKE() view returns (uint256)",
  "function MAX_STAKE() view returns (uint256)",
  "function matchCount() view returns (uint256)",
  "function pendingWithdrawals(address player) view returns (uint256)",
  "function createMatch() payable returns (uint256)",
  "function joinMatch(uint256 matchId) payable",
  "function commitMove(uint256 matchId, bytes32 commitment)",
  "function revealMove(uint256 matchId, uint8 move, bytes32 salt)",
  "function cancelOpenMatch(uint256 matchId)",
  "function claimCommitTimeout(uint256 matchId)",
  "function claimRevealTimeout(uint256 matchId)",
  "function withdraw()",
  "function commitmentHash(uint256 matchId, uint8 move, bytes32 salt, address player) view returns (bytes32)",
  "function getMatch(uint256 matchId) view returns ((address playerA, address playerB, uint96 stake, uint64 joinDeadline, uint64 phaseDeadline, bytes32 commitA, bytes32 commitB, uint8 moveA, uint8 moveB, uint8 phase, address winner, bool draw))",
  "event MatchCreated(uint256 indexed matchId, address indexed playerA, uint256 stake, uint64 joinDeadline)",
  "event MatchJoined(uint256 indexed matchId, address indexed playerB, uint64 commitDeadline)",
  "event MoveCommitted(uint256 indexed matchId, address indexed player)",
  "event MoveRevealed(uint256 indexed matchId, address indexed player, uint8 move)",
  "event MatchSettled(uint256 indexed matchId, address winner, bool draw, uint8 moveA, uint8 moveB)",
  "event MatchCancelled(uint256 indexed matchId, string reason)",
  "event Withdrawal(address indexed player, uint256 amount)",
]);

export const Move = {
  None: 0,
  Rock: 1,
  Paper: 2,
  Scissors: 3,
} as const;

export type MoveValue = (typeof Move)[keyof typeof Move];

export const Phase = {
  None: 0,
  Open: 1,
  Active: 2,
  Settled: 3,
  Cancelled: 4,
} as const;

export type MatchData = {
  playerA: Address;
  playerB: Address;
  stake: bigint;
  joinDeadline: bigint;
  phaseDeadline: bigint;
  commitA: Hex;
  commitB: Hex;
  moveA: number;
  moveB: number;
  phase: number;
  winner: Address;
  draw: boolean;
};

export type StoredSecret = {
  move: MoveValue;
  salt: Hex;
};

export function getContractAddress(): Address {
  const value = process.env.NEXT_PUBLIC_SKILL_DUEL_ADDRESS;
  if (value && /^0x[a-fA-F0-9]{40}$/.test(value)) {
    return value as Address;
  }
  return DEPLOYED_SKILL_DUEL_ADDRESS;
}

export function isContractConfigured(address: Address) {
  return address !== ZERO_ADDRESS;
}

export function moveLabel(move: number) {
  if (move === Move.Rock) return "Rock";
  if (move === Move.Paper) return "Paper";
  if (move === Move.Scissors) return "Scissors";
  return "Hidden";
}

export function phaseLabel(phase: number) {
  if (phase === Phase.Open) return "Waiting for opponent";
  if (phase === Phase.Active) return "In play";
  if (phase === Phase.Settled) return "Settled";
  if (phase === Phase.Cancelled) return "Cancelled";
  return "Unknown";
}

export function shortenAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function makeSalt(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}` as Hex;
}

// Must mirror SkillDuel.commitmentHash: binds the commit to the contract, the match and the player.
export function hashCommitment(contract: Address, matchId: bigint, move: MoveValue, salt: Hex, player: Address): Hex {
  return keccak256(
    encodePacked(["address", "uint256", "uint8", "bytes32", "address"], [contract, matchId, move, salt, player]),
  );
}

export function secretKey(contract: Address, matchId: bigint, player: Address) {
  return `skill-duel:${BSC_TESTNET_ID}:${contract.toLowerCase()}:${matchId.toString()}:${player.toLowerCase()}`;
}

export function loadSecret(contract: Address, matchId: bigint, player: Address): StoredSecret | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(secretKey(contract, matchId, player));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSecret;
    if (!parsed?.salt || !parsed?.move) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSecret(contract: Address, matchId: bigint, player: Address, secret: StoredSecret) {
  window.localStorage.setItem(secretKey(contract, matchId, player), JSON.stringify(secret));
}

export function formatCountdown(deadline: bigint, nowMs: number) {
  const remaining = Number(deadline) * 1000 - nowMs;
  if (remaining <= 0) return "Expired";
  const totalSeconds = Math.floor(remaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
}

export function explorerAddress(address: string) {
  return `${BSC_TESTNET_EXPLORER}/address/${address}`;
}

export function explorerTx(hash: string) {
  return `${BSC_TESTNET_EXPLORER}/tx/${hash}`;
}
