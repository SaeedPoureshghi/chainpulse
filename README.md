# Skill Duel

Skill Duel is a two-player rock-paper-scissors game on BNB Smart Chain testnet. Each player locks the same capped tBNB stake, commits a hidden move, then reveals it. The contract scores the game and credits the winner. Draws and timeouts refund or award the pot according to the on-chain rules.

The frontend is a static Next.js app. It talks to the wallet and to a public BNB testnet RPC. There is no backend.

## Play

1. Install a browser wallet and switch it to BNB Smart Chain testnet (chain ID 97).
2. Claim tBNB from a faucet, for example [BNB Chain testnet faucet](https://www.bnbchain.org/en/testnet-faucet).
3. Open the app, connect the wallet, and create a match with a stake between `0.001` and `0.05` tBNB.
4. Share the match link. The opponent joins with the same stake.
5. Both players commit a hidden move, then reveal it.
6. The winner withdraws the pot. A draw refunds both stakes.

Keep the salt shown after commit. The browser stores it until reveal. If the salt is lost, the reveal cannot be submitted.

## Run locally

```bash
yarn
yarn dev
```

Open the local URL printed by Next.js.

Contract tests:

```bash
forge test --root contracts
```

Production static build, ready for Cloudflare Pages or any static host:

```bash
yarn build
```

The export is written to `out/`.

## Deploy the contract to BNB testnet

Install [Foundry](https://book.getfoundry.sh/), fund a deployer wallet with tBNB, then:

```bash
cd contracts
forge script script/Deploy.s.sol:Deploy --rpc-url https://bsc-testnet-dataseed.bnbchain.org --broadcast --private-key $PRIVATE_KEY
```

Copy the deployed address into `src/lib/skill-duel.ts` as `DEPLOYED_SKILL_DUEL_ADDRESS`, or set `NEXT_PUBLIC_SKILL_DUEL_ADDRESS` before `yarn build`.

Never commit a private key.

## Rules in the contract

- Join window: 30 minutes
- Commit window: 15 minutes after the opponent joins
- Reveal window: 15 minutes after both commits
- If nobody joins, the creator can cancel and reclaim the stake
- If one player never commits or never reveals, the other player can claim the pot after the deadline
- Payouts use a withdraw function, so a failed transfer cannot block settlement
