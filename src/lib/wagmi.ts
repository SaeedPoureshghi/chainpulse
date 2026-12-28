import { http, createConfig, injected } from "wagmi";
import { bscTestnet } from "wagmi/chains";
import { BSC_TESTNET_RPC } from "@/lib/skill-duel";

export const wagmiConfig = createConfig({
  chains: [bscTestnet],
  connectors: [injected()],
  transports: {
    [bscTestnet.id]: http(BSC_TESTNET_RPC),
  },
  ssr: true,
});
