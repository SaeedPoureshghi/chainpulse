"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { formatEther, parseEther, type Address, type Hex } from "viem";
import {
  useAccount,
  useBalance,
  useChainId,
  useConnect,
  useDisconnect,
  usePublicClient,
  useReadContract,
  useReadContracts,
  useSwitchChain,
  useWriteContract,
} from "wagmi";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  BSC_TESTNET_ID,
  DEFAULT_STAKE_BNB,
  FAUCET_URL,
  MAX_STAKE_BNB,
  MIN_STAKE_BNB,
  Move,
  Phase,
  explorerAddress,
  explorerTx,
  formatCountdown,
  getContractAddress,
  hashCommitment,
  isContractConfigured,
  loadSecret,
  makeSalt,
  moveLabel,
  phaseLabel,
  saveSecret,
  shortenAddress,
  skillDuelAbi,
  type MatchData,
  type MoveValue,
} from "@/lib/skill-duel";

const MOVES: { value: MoveValue; label: string; hint: string }[] = [
  { value: Move.Rock, label: "Rock", hint: "Crushes scissors" },
  { value: Move.Paper, label: "Paper", hint: "Covers rock" },
  { value: Move.Scissors, label: "Scissors", hint: "Cuts paper" },
];

function normalizeMatch(value: unknown): MatchData | null {
  if (!value) return null;
  if (Array.isArray(value)) {
    return {
      playerA: value[0] as Address,
      playerB: value[1] as Address,
      stake: value[2] as bigint,
      joinDeadline: BigInt(value[3] as bigint | number),
      phaseDeadline: BigInt(value[4] as bigint | number),
      commitA: value[5] as Hex,
      commitB: value[6] as Hex,
      moveA: Number(value[7]),
      moveB: Number(value[8]),
      phase: Number(value[9]),
      winner: value[10] as Address,
      draw: Boolean(value[11]),
    };
  }
  const match = value as MatchData;
  return {
    ...match,
    joinDeadline: BigInt(match.joinDeadline),
    phaseDeadline: BigInt(match.phaseDeadline),
    moveA: Number(match.moveA),
    moveB: Number(match.moveB),
    phase: Number(match.phase),
  };
}

function subscribeToUrl(onStoreChange: () => void) {
  window.addEventListener("popstate", onStoreChange);
  return () => window.removeEventListener("popstate", onStoreChange);
}

function getMatchParam() {
  return new URLSearchParams(window.location.search).get("match");
}

function errorMessage(error: unknown) {
  if (!error) return "Transaction failed.";
  if (typeof error === "object" && error && "shortMessage" in error) {
    return String((error as { shortMessage: string }).shortMessage);
  }
  if (error instanceof Error) return error.message;
  return "Transaction failed.";
}

export function SkillDuelApp() {
  const contractAddress = getContractAddress();
  const configured = isContractConfigured(contractAddress);
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connect, connectors, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();
  const publicClient = usePublicClient();
  const { writeContractAsync, isPending: isWriting } = useWriteContract();
  const { data: balance } = useBalance({ address, chainId: BSC_TESTNET_ID });

  const [stakeInput, setStakeInput] = useState(DEFAULT_STAKE_BNB);
  const matchParam = useSyncExternalStore(subscribeToUrl, getMatchParam, () => null);
  const [selectedMatchId, setSelectedMatchId] = useState<bigint | null>(null);
  const activeMatchId =
    selectedMatchId ?? (matchParam && /^\d+$/.test(matchParam) ? BigInt(matchParam) : null);
  const [selectedMove, setSelectedMove] = useState<MoveValue>(Move.Rock);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<Hex | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyLabel, setBusyLabel] = useState<string | null>(null);

  const wrongNetwork = isConnected && chainId !== BSC_TESTNET_ID;

  const matchCountQuery = useReadContract({
    address: contractAddress,
    abi: skillDuelAbi,
    functionName: "matchCount",
    chainId: BSC_TESTNET_ID,
    query: { enabled: configured, refetchInterval: 4000 },
  });

  const pendingQuery = useReadContract({
    address: contractAddress,
    abi: skillDuelAbi,
    functionName: "pendingWithdrawals",
    args: address ? [address] : undefined,
    chainId: BSC_TESTNET_ID,
    query: { enabled: configured && Boolean(address), refetchInterval: 4000 },
  });

  const matchCount = matchCountQuery.data ?? BigInt(0);
  const matchIds = useMemo(() => {
    const ids: bigint[] = [];
    for (let id = matchCount; id >= BigInt(1) && ids.length < 40; id -= BigInt(1)) {
      ids.push(id);
    }
    return ids;
  }, [matchCount]);

  const matchesQuery = useReadContracts({
    contracts: matchIds.map((id) => ({
      address: contractAddress,
      abi: skillDuelAbi,
      functionName: "getMatch" as const,
      args: [id] as const,
      chainId: BSC_TESTNET_ID,
    })),
    query: { enabled: configured && matchIds.length > 0, refetchInterval: 4000 },
  });

  const matches = useMemo(() => {
    return matchIds
      .map((id, index) => {
        const result = matchesQuery.data?.[index];
        if (!result || result.status !== "success") return null;
        const data = normalizeMatch(result.result);
        return data ? { id, data } : null;
      })
      .filter((item): item is { id: bigint; data: MatchData } => item !== null);
  }, [matchIds, matchesQuery.data]);

  const selected = matches.find((item) => item.id === activeMatchId) ?? null;
  const secret =
    address && activeMatchId ? loadSecret(contractAddress, activeMatchId, address) : null;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  function openMatch(id: bigint) {
    setSelectedMatchId(id);
    const url = new URL(window.location.href);
    url.searchParams.set("match", id.toString());
    window.history.replaceState({}, "", url);
  }

  async function refresh() {
    await Promise.all([matchCountQuery.refetch(), matchesQuery.refetch(), pendingQuery.refetch()]);
  }

  async function runTx(label: string, action: () => Promise<Hex>) {
    setError(null);
    setStatus(null);
    setTxHash(null);
    setBusyLabel(label);
    try {
      const hash = await action();
      setTxHash(hash);
      setStatus(`${label} submitted. Waiting for confirmation…`);
      if (publicClient) {
        await publicClient.waitForTransactionReceipt({ hash });
      }
      setStatus(`${label} confirmed.`);
      await refresh();
      return hash;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setBusyLabel(null);
    }
  }

  async function createMatch() {
    let stake: bigint;
    try {
      stake = parseEther(stakeInput);
    } catch {
      setError("Enter a valid BNB stake.");
      return;
    }
    const hash = await runTx("Create match", () =>
      writeContractAsync({
        address: contractAddress,
        abi: skillDuelAbi,
        functionName: "createMatch",
        value: stake,
        chainId: BSC_TESTNET_ID,
      }),
    );
    if (hash && publicClient) {
      const nextCount = await publicClient.readContract({
        address: contractAddress,
        abi: skillDuelAbi,
        functionName: "matchCount",
      });
      openMatch(nextCount);
    }
  }

  async function joinMatch(id: bigint, stake: bigint) {
    await runTx("Join match", () =>
      writeContractAsync({
        address: contractAddress,
        abi: skillDuelAbi,
        functionName: "joinMatch",
        args: [id],
        value: stake,
        chainId: BSC_TESTNET_ID,
      }),
    );
    openMatch(id);
  }

  async function commitSelected() {
    if (!address || !activeMatchId) return;
    const salt = makeSalt();
    const commitment = hashCommitment(contractAddress, activeMatchId, selectedMove, salt, address);
    saveSecret(contractAddress, activeMatchId, address, { move: selectedMove, salt });
    const hash = await runTx("Commit move", () =>
      writeContractAsync({
        address: contractAddress,
        abi: skillDuelAbi,
        functionName: "commitMove",
        args: [activeMatchId, commitment],
        chainId: BSC_TESTNET_ID,
      }),
    );
    if (!hash) {
      window.localStorage.removeItem(
        `skill-duel:${BSC_TESTNET_ID}:${contractAddress.toLowerCase()}:${activeMatchId.toString()}:${address.toLowerCase()}`,
      );
    }
  }

  async function revealSelected() {
    if (!address || !activeMatchId || !secret) {
      setError("This browser does not have the saved move and salt for the reveal.");
      return;
    }
    await runTx("Reveal move", () =>
      writeContractAsync({
        address: contractAddress,
        abi: skillDuelAbi,
        functionName: "revealMove",
        args: [activeMatchId, secret.move, secret.salt],
        chainId: BSC_TESTNET_ID,
      }),
    );
  }

  const pending = pendingQuery.data ?? BigInt(0);
  const openMatches = matches.filter((item) => item.data.phase === Phase.Open);
  const myMatches = address
    ? matches.filter(
        (item) =>
          item.data.playerA.toLowerCase() === address.toLowerCase() ||
          item.data.playerB.toLowerCase() === address.toLowerCase(),
      )
    : [];

  return (
    <div className="min-h-full bg-[radial-gradient(circle_at_top,_rgba(245,184,66,0.16),_transparent_32%),linear-gradient(180deg,#14110c_0%,#0c0b09_100%)] text-zinc-50">
      <header className="border-b border-white/10">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-medium tracking-[0.22em] text-amber-300 uppercase">BNB Smart Chain testnet</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">Skill Duel</h1>
            <p className="mt-1 max-w-xl text-sm text-zinc-400">
              Rock-paper-scissors with hidden commits, public reveals, and capped testnet BNB stakes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isConnected && address ? (
              <>
                <Badge variant="secondary" className="bg-white/10 text-zinc-100">
                  {shortenAddress(address)}
                </Badge>
                <Button variant="outline" onClick={() => disconnect()}>
                  Disconnect
                </Button>
              </>
            ) : (
              <Button
                onClick={() => connect({ connector: connectors[0] })}
                disabled={!connectors[0] || isConnecting}
              >
                {isConnecting ? "Connecting…" : "Connect wallet"}
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6">
        {!configured ? (
          <Alert>
            <AlertTitle>Contract address missing</AlertTitle>
            <AlertDescription>
              Set `NEXT_PUBLIC_SKILL_DUEL_ADDRESS` to the deployed BNB testnet contract, then rebuild the site.
            </AlertDescription>
          </Alert>
        ) : null}

        {!isConnected ? (
          <Alert>
            <AlertTitle>Wallet needed for play</AlertTitle>
            <AlertDescription>
              You can browse matches without a wallet. Connect an injected wallet, switch to BNB testnet, and keep a little tBNB for the stake and gas.
            </AlertDescription>
          </Alert>
        ) : null}

        {isConnected && !connectors[0] ? (
          <Alert variant="destructive">
            <AlertTitle>No injected wallet found</AlertTitle>
            <AlertDescription>Install a browser wallet such as MetaMask, then reload this page.</AlertDescription>
          </Alert>
        ) : null}

        {wrongNetwork ? (
          <Alert>
            <AlertTitle>Wrong network</AlertTitle>
            <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span>Switch the wallet to BNB Smart Chain testnet (chain 97).</span>
              <Button size="sm" onClick={() => switchChain({ chainId: BSC_TESTNET_ID })} disabled={isSwitching}>
                {isSwitching ? "Switching…" : "Switch network"}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {matchCountQuery.isError ? (
          <Alert variant="destructive">
            <AlertTitle>Could not read the contract</AlertTitle>
            <AlertDescription>
              The public BNB testnet RPC did not return match data. Refresh in a moment, or check the contract address.
            </AlertDescription>
          </Alert>
        ) : null}

        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Action failed</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {status ? (
          <Alert>
            <AlertTitle>Match update</AlertTitle>
            <AlertDescription>
              {status}{" "}
              {txHash ? (
                <a href={explorerTx(txHash)} target="_blank" rel="noreferrer">
                  View transaction
                </a>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        <section className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <Card className="bg-zinc-950/70 text-zinc-50 ring-white/10">
            <CardHeader>
              <CardTitle>Create a duel</CardTitle>
              <CardDescription className="text-zinc-400">
                Lock {MIN_STAKE_BNB} to {MAX_STAKE_BNB} tBNB. The opponent must match the same stake.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid gap-2">
                <Label htmlFor="stake">Stake in tBNB</Label>
                <Input
                  id="stake"
                  value={stakeInput}
                  onChange={(event) => setStakeInput(event.target.value)}
                  inputMode="decimal"
                />
              </div>
              <div className="flex flex-wrap gap-2 text-xs text-zinc-400">
                <span>Wallet: {balance ? `${Number(formatEther(balance.value)).toFixed(4)} tBNB` : "—"}</span>
                <span>Pending withdraw: {formatEther(pending)} tBNB</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={createMatch} disabled={!configured || !isConnected || wrongNetwork || Boolean(busyLabel)}>
                  {busyLabel === "Create match" ? "Creating…" : "Create match"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() =>
                    runTx("Withdraw", () =>
                      writeContractAsync({
                        address: contractAddress,
                        abi: skillDuelAbi,
                        functionName: "withdraw",
                        chainId: BSC_TESTNET_ID,
                      }),
                    )
                  }
                  disabled={!configured || !isConnected || wrongNetwork || pending === BigInt(0) || Boolean(busyLabel)}
                >
                  Withdraw winnings
                </Button>
                <a
                  className="inline-flex h-8 items-center text-sm text-amber-300 underline-offset-4 hover:underline"
                  href={FAUCET_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  Get testnet BNB
                </a>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-zinc-950/70 text-zinc-50 ring-white/10">
            <CardHeader>
              <CardTitle>How a duel settles</CardTitle>
              <CardDescription className="text-zinc-400">
                Both players hide a move, then reveal it. The contract scores the game and credits the winner.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-zinc-300">
              <p>Rock beats scissors. Scissors beats paper. Paper beats rock. The same move is a draw and both stakes return.</p>
              <p>If a player never commits or never reveals, the other player can claim after the deadline.</p>
              <p>The salt stays in this browser until reveal. Download it if you might switch devices.</p>
              {configured ? (
                <a className="text-amber-300 underline-offset-4 hover:underline" href={explorerAddress(contractAddress)} target="_blank" rel="noreferrer">
                  View contract on BscScan
                </a>
              ) : null}
            </CardContent>
          </Card>
        </section>

        <Tabs defaultValue="open">
          <TabsList>
            <TabsTrigger value="open">Open matches</TabsTrigger>
            <TabsTrigger value="mine">My matches</TabsTrigger>
            <TabsTrigger value="all">Recent</TabsTrigger>
          </TabsList>
          <TabsContent value="open" className="mt-4">
            <MatchList
              loading={matchCountQuery.isLoading || matchesQuery.isLoading}
              empty="No open matches yet. Create one and share the link."
              items={openMatches}
              nowMs={nowMs}
              address={address}
              onOpen={openMatch}
              onJoin={joinMatch}
              canPlay={configured && isConnected && !wrongNetwork && !busyLabel}
            />
          </TabsContent>
          <TabsContent value="mine" className="mt-4">
            <MatchList
              loading={matchCountQuery.isLoading || matchesQuery.isLoading}
              empty={address ? "You have no matches yet." : "Connect a wallet to see your matches."}
              items={myMatches}
              nowMs={nowMs}
              address={address}
              onOpen={openMatch}
              onJoin={joinMatch}
              canPlay={configured && isConnected && !wrongNetwork && !busyLabel}
            />
          </TabsContent>
          <TabsContent value="all" className="mt-4">
            <MatchList
              loading={matchCountQuery.isLoading || matchesQuery.isLoading}
              empty="No matches have been created on this contract yet."
              items={matches}
              nowMs={nowMs}
              address={address}
              onOpen={openMatch}
              onJoin={joinMatch}
              canPlay={configured && isConnected && !wrongNetwork && !busyLabel}
            />
          </TabsContent>
        </Tabs>

        {selected ? (
          <MatchPanel
            id={selected.id}
            data={selected.data}
            nowMs={nowMs}
            address={address}
            secret={secret}
            selectedMove={selectedMove}
            onSelectMove={setSelectedMove}
            busy={Boolean(busyLabel) || isWriting}
            canPlay={configured && isConnected && !wrongNetwork}
            onJoin={() => joinMatch(selected.id, selected.data.stake)}
            onCommit={commitSelected}
            onReveal={revealSelected}
            onCancel={() =>
              runTx("Cancel match", () =>
                writeContractAsync({
                  address: contractAddress,
                  abi: skillDuelAbi,
                  functionName: "cancelOpenMatch",
                  args: [selected.id],
                  chainId: BSC_TESTNET_ID,
                }),
              )
            }
            onCommitTimeout={() =>
              runTx("Claim commit timeout", () =>
                writeContractAsync({
                  address: contractAddress,
                  abi: skillDuelAbi,
                  functionName: "claimCommitTimeout",
                  args: [selected.id],
                  chainId: BSC_TESTNET_ID,
                }),
              )
            }
            onRevealTimeout={() =>
              runTx("Claim reveal timeout", () =>
                writeContractAsync({
                  address: contractAddress,
                  abi: skillDuelAbi,
                  functionName: "claimRevealTimeout",
                  args: [selected.id],
                  chainId: BSC_TESTNET_ID,
                }),
              )
            }
          />
        ) : activeMatchId ? (
          <Alert>
            <AlertTitle>Loading match {activeMatchId.toString()}</AlertTitle>
            <AlertDescription>If this match does not appear, it may not exist on the current contract.</AlertDescription>
          </Alert>
        ) : null}
      </main>
    </div>
  );
}

function MatchList({
  loading,
  empty,
  items,
  nowMs,
  address,
  onOpen,
  onJoin,
  canPlay,
}: {
  loading: boolean;
  empty: string;
  items: { id: bigint; data: MatchData }[];
  nowMs: number;
  address?: Address;
  onOpen: (id: bigint) => void;
  onJoin: (id: bigint, stake: bigint) => void;
  canPlay: boolean;
}) {
  if (loading) {
    return <p className="text-sm text-zinc-400">Loading matches from BNB testnet…</p>;
  }
  if (items.length === 0) {
    return <p className="text-sm text-zinc-400">{empty}</p>;
  }

  return (
    <div className="grid gap-3">
      {items.map(({ id, data }) => {
        const isCreator = address && data.playerA.toLowerCase() === address.toLowerCase();
        return (
          <Card key={id.toString()} className="bg-zinc-950/70 text-zinc-50 ring-white/10">
            <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">Match #{id.toString()}</p>
                  <Badge variant="outline">{phaseLabel(data.phase)}</Badge>
                </div>
                <p className="mt-1 text-sm text-zinc-400">
                  {formatEther(data.stake)} tBNB · {shortenAddress(data.playerA)}
                  {data.playerB !== "0x0000000000000000000000000000000000000000"
                    ? ` vs ${shortenAddress(data.playerB)}`
                    : " waiting"}
                </p>
                <p className="text-xs text-zinc-500">Deadline {formatCountdown(data.phaseDeadline, nowMs)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => onOpen(id)}>
                  Open
                </Button>
                {data.phase === Phase.Open && !isCreator ? (
                  <Button onClick={() => onJoin(id, data.stake)} disabled={!canPlay}>
                    Join
                  </Button>
                ) : null}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function MatchPanel({
  id,
  data,
  nowMs,
  address,
  secret,
  selectedMove,
  onSelectMove,
  busy,
  canPlay,
  onJoin,
  onCommit,
  onReveal,
  onCancel,
  onCommitTimeout,
  onRevealTimeout,
}: {
  id: bigint;
  data: MatchData;
  nowMs: number;
  address?: Address;
  secret: { move: MoveValue; salt: Hex } | null;
  selectedMove: MoveValue;
  onSelectMove: (move: MoveValue) => void;
  busy: boolean;
  canPlay: boolean;
  onJoin: () => void;
  onCommit: () => void;
  onReveal: () => void;
  onCancel: () => void;
  onCommitTimeout: () => void;
  onRevealTimeout: () => void;
}) {
  const isA = address && data.playerA.toLowerCase() === address.toLowerCase();
  const isB = address && data.playerB.toLowerCase() === address.toLowerCase();
  const isPlayer = Boolean(isA || isB);
  const myCommit = isA ? data.commitA : isB ? data.commitB : "0x";
  const myMove = isA ? data.moveA : isB ? data.moveB : 0;
  const bothCommitted = data.commitA !== "0x0000000000000000000000000000000000000000000000000000000000000000" && data.commitB !== "0x0000000000000000000000000000000000000000000000000000000000000000";
  const expired = Number(data.phaseDeadline) * 1000 <= nowMs;
  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}?match=${id.toString()}` : `?match=${id.toString()}`;

  return (
    <Card className="bg-zinc-950/80 text-zinc-50 ring-amber-300/20">
      <CardHeader>
        <CardTitle>Match #{id.toString()}</CardTitle>
        <CardDescription className="text-zinc-400">
          {phaseLabel(data.phase)} · pot {formatEther(data.stake * (data.playerB === "0x0000000000000000000000000000000000000000" ? BigInt(1) : BigInt(2)))} tBNB
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <PlayerCard title="Player A" address={data.playerA} commit={data.commitA} move={data.moveA} revealed={data.phase === Phase.Settled || data.moveA !== 0} />
          <PlayerCard title="Player B" address={data.playerB} commit={data.commitB} move={data.moveB} revealed={data.phase === Phase.Settled || data.moveB !== 0} />
        </div>
        <p className="text-sm text-zinc-400">Current deadline: {formatCountdown(data.phaseDeadline, nowMs)}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={async () => {
              await navigator.clipboard.writeText(shareUrl);
            }}
          >
            Copy match link
          </Button>
        </div>
        <Separator className="bg-white/10" />

        {data.phase === Phase.Open && !isA ? (
          <Button onClick={onJoin} disabled={!canPlay || busy || expired}>
            Join for {formatEther(data.stake)} tBNB
          </Button>
        ) : null}

        {data.phase === Phase.Open && isA && expired ? (
          <Button onClick={onCancel} disabled={!canPlay || busy}>
            Cancel and reclaim stake
          </Button>
        ) : null}

        {data.phase === Phase.Active && isPlayer && myCommit === "0x0000000000000000000000000000000000000000000000000000000000000000" && !expired ? (
          <div className="space-y-3">
            <p className="text-sm text-zinc-300">Pick a move. Only the hash goes on-chain.</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {MOVES.map((move) => (
                <button
                  key={move.value}
                  type="button"
                  onClick={() => onSelectMove(move.value)}
                  className={`rounded-xl border px-3 py-4 text-left transition ${
                    selectedMove === move.value
                      ? "border-amber-300 bg-amber-300/10"
                      : "border-white/10 bg-white/5 hover:border-white/25"
                  }`}
                >
                  <p className="font-medium">{move.label}</p>
                  <p className="text-xs text-zinc-400">{move.hint}</p>
                </button>
              ))}
            </div>
            <Button onClick={onCommit} disabled={!canPlay || busy}>
              Commit hidden move
            </Button>
          </div>
        ) : null}

        {data.phase === Phase.Active && isPlayer && myCommit !== "0x0000000000000000000000000000000000000000000000000000000000000000" && myMove === 0 ? (
          <div className="space-y-3">
            {!bothCommitted ? (
              <p className="text-sm text-zinc-300">Your commit is in. Waiting for the other player.</p>
            ) : (
              <>
                <p className="text-sm text-zinc-300">Both commits are in. Reveal your move before the deadline.</p>
                {secret ? (
                  <div className="rounded-lg border border-white/10 bg-white/5 p-3 text-sm">
                    <p>Saved move: {moveLabel(secret.move)}</p>
                    <p className="mt-1 break-all font-mono text-xs text-zinc-400">Salt: {secret.salt}</p>
                    <Button
                      className="mt-3"
                      variant="outline"
                      onClick={() => {
                        const blob = new Blob([JSON.stringify({ matchId: id.toString(), ...secret }, null, 2)], {
                          type: "application/json",
                        });
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement("a");
                        link.href = url;
                        link.download = `skill-duel-match-${id.toString()}.json`;
                        link.click();
                        URL.revokeObjectURL(url);
                      }}
                    >
                      Download salt
                    </Button>
                  </div>
                ) : (
                  <Alert variant="destructive">
                    <AlertTitle>Salt missing</AlertTitle>
                    <AlertDescription>
                      This browser cannot find the secret for the reveal. Restore the downloaded salt file into local storage, or the timeout path will apply.
                    </AlertDescription>
                  </Alert>
                )}
                <Button onClick={onReveal} disabled={!canPlay || busy || !secret || expired}>
                  Reveal move
                </Button>
              </>
            )}
          </div>
        ) : null}

        {data.phase === Phase.Active && expired && !bothCommitted ? (
          <Button onClick={onCommitTimeout} disabled={!canPlay || busy}>
            Settle commit timeout
          </Button>
        ) : null}

        {data.phase === Phase.Active && expired && bothCommitted && (data.moveA === 0 || data.moveB === 0) ? (
          <Button onClick={onRevealTimeout} disabled={!canPlay || busy}>
            Settle reveal timeout
          </Button>
        ) : null}

        {data.phase === Phase.Settled ? (
          <div className="rounded-lg border border-white/10 bg-white/5 p-3 text-sm">
            {data.draw ? (
              <p>Draw. Each player can withdraw their own stake.</p>
            ) : (
              <p>Winner: {shortenAddress(data.winner)}. Withdraw from the panel above.</p>
            )}
          </div>
        ) : null}

        {data.phase === Phase.Cancelled ? <p className="text-sm text-zinc-300">This match was cancelled. The creator can withdraw the refund.</p> : null}
      </CardContent>
    </Card>
  );
}

function PlayerCard({
  title,
  address,
  commit,
  move,
  revealed,
}: {
  title: string;
  address: Address;
  commit: Hex;
  move: number;
  revealed: boolean;
}) {
  const empty = address === "0x0000000000000000000000000000000000000000";
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3">
      <p className="text-xs tracking-wide text-zinc-500 uppercase">{title}</p>
      <p className="mt-1 font-medium">{empty ? "Waiting" : shortenAddress(address)}</p>
      <p className="mt-2 break-all font-mono text-[11px] text-zinc-500">
        {commit === "0x0000000000000000000000000000000000000000000000000000000000000000" ? "No commit yet" : commit}
      </p>
      <p className="mt-2 text-sm text-amber-200">{revealed ? moveLabel(move) : "Move hidden"}</p>
    </div>
  );
}
