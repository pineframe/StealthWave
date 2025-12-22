import { ConnectButton } from '@rainbow-me/rainbowkit';
import '../styles/Header.css';

export function Header() {
  return (
    <header className="header">
      <div className="header-container">
        <div>
          <p className="eyebrow">Fully homomorphic chat</p>
          <h1 className="header-title">StealthWave</h1>
          <p className="header-subtitle">
            Create a wave, share an encrypted 8-digit key, and let every message ride on Zama FHE.
          </p>
        </div>
        <ConnectButton />
      </div>
    </header>
  );
}
