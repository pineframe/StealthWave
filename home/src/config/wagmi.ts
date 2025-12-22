import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { sepolia } from 'wagmi/chains';

export const config = getDefaultConfig({
  appName: 'StealthWave',
  projectId: 'stealthwave-relayer',
  chains: [sepolia],
  ssr: false,
});
