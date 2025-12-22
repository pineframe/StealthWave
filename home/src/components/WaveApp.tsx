import { useEffect, useMemo, useState } from 'react';
import { useAccount, usePublicClient } from 'wagmi';
import { Contract } from 'ethers';
import { CONTRACT_ABI, CONTRACT_ADDRESS } from '../config/contracts';
import { useEthersSigner } from '../hooks/useEthersSigner';
import { useZamaInstance } from '../hooks/useZamaInstance';
import '../styles/WaveApp.css';

type WaveSummary = {
  id: number;
  name: string;
  creator: string;
  createdAt: number;
  memberCount: number;
  messageCount: number;
  isMember: boolean;
};

type EncryptedMessage = {
  index: number;
  sender: string;
  lockedPayload: string;
  timestamp: number;
};

type DecodedMessage = {
  index: number;
  sender: string;
  timestamp: number;
  sealedValue: string;
  plaintext: string;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAX_MESSAGE_BYTES = 15;

function textToBigInt(text: string): bigint {
  const bytes = encoder.encode(text.trim());
  if (bytes.length === 0) {
    throw new Error('Message cannot be empty');
  }
  if (bytes.length > MAX_MESSAGE_BYTES) {
    throw new Error('Message is too long for the encrypted channel (max 15 bytes)');
  }

  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) + BigInt(byte);
  }
  return value;
}

function bigIntToText(value: bigint): string {
  if (value === 0n) {
    return '';
  }

  const bytes: number[] = [];
  let working = value;
  while (working > 0n) {
    bytes.unshift(Number(working & 0xffn));
    working >>= 8n;
  }

  return decoder.decode(Uint8Array.from(bytes));
}

function formatRelative(timestamp: number) {
  const diff = Date.now() - timestamp * 1000;
  if (diff < 60_000) return 'just now';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function WaveApp() {
  const { address, isConnected } = useAccount();
  const publicClient = usePublicClient();
  const signerPromise = useEthersSigner();
  const { instance, isLoading: zamaLoading, error: zamaError } = useZamaInstance();

  const [waveName, setWaveName] = useState('');
  const [messageText, setMessageText] = useState('');
  const [waves, setWaves] = useState<WaveSummary[]>([]);
  const [selectedWaveId, setSelectedWaveId] = useState<number | null>(null);
  const [members, setMembers] = useState<string[]>([]);
  const [messages, setMessages] = useState<EncryptedMessage[]>([]);
  const [decodedMessages, setDecodedMessages] = useState<DecodedMessage[]>([]);
  const [waveSecrets, setWaveSecrets] = useState<Record<number, bigint>>({});
  const [status, setStatus] = useState('');
  const [loadingWaves, setLoadingWaves] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [busy, setBusy] = useState(false);

  const currentWave = useMemo(
    () => waves.find((wave) => wave.id === selectedWaveId) || null,
    [waves, selectedWaveId]
  );

  useEffect(() => {
    if (!publicClient) return;
    loadWaves();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicClient, address]);

  useEffect(() => {
    if (!selectedWaveId) return;
    loadWaveDetails(selectedWaveId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWaveId, address]);

  const loadWaves = async () => {
    if (!publicClient) return;
    setLoadingWaves(true);
    try {
      const totalWaves = (await publicClient.readContract({
        address: CONTRACT_ADDRESS,
        abi: CONTRACT_ABI,
        functionName: 'getTotalWaves',
      })) as bigint;

      const summaries: WaveSummary[] = [];
      for (let i = 1; i <= Number(totalWaves); i += 1) {
        const waveId = BigInt(i);
        const waveData = await publicClient.readContract({
          address: CONTRACT_ADDRESS,
          abi: CONTRACT_ABI,
          functionName: 'getWave',
          args: [waveId],
        });

        const [name, creator, createdAt, memberCount, messageCount] = waveData as [
          string,
          string,
          bigint,
          bigint,
          bigint
        ];

        let isMember = false;
        if (address) {
          isMember = (await publicClient.readContract({
            address: CONTRACT_ADDRESS,
            abi: CONTRACT_ABI,
            functionName: 'isMember',
            args: [waveId, address],
          })) as boolean;
        }

        summaries.push({
          id: i,
          name,
          creator,
          createdAt: Number(createdAt),
          memberCount: Number(memberCount),
          messageCount: Number(messageCount),
          isMember,
        });
      }

      setWaves(summaries);
      if (summaries.length === 0) {
        setSelectedWaveId(null);
      } else if (!selectedWaveId) {
        setSelectedWaveId(summaries[0].id);
      }
    } catch (err) {
      console.error('Failed to load waves', err);
      setStatus('Unable to load waves, please check your network connection.');
    } finally {
      setLoadingWaves(false);
    }
  };

  const loadWaveDetails = async (waveId: number) => {
    if (!publicClient) return;
    setLoadingMessages(true);
    try {
      const waveKey = BigInt(waveId);
      const memberList = (await publicClient.readContract({
        address: CONTRACT_ADDRESS,
        abi: CONTRACT_ABI,
        functionName: 'getMembers',
        args: [waveKey],
      })) as string[];
      setMembers(memberList);

      let isMember = false;
      if (address) {
        isMember = (await publicClient.readContract({
          address: CONTRACT_ADDRESS,
          abi: CONTRACT_ABI,
          functionName: 'isMember',
          args: [waveKey, address],
        })) as boolean;
      }

      const messageCount = isMember
        ? (await publicClient.readContract({
            address: CONTRACT_ADDRESS,
            abi: CONTRACT_ABI,
            functionName: 'getMessageCount',
            args: [waveKey],
          })) as bigint
        : 0n;

      if (!isMember || !address) {
        setMessages([]);
        setDecodedMessages([]);
        return;
      }

      const requester = address as `0x${string}`;
      const fetchedMessages: EncryptedMessage[] = [];
      for (let i = 0; i < Number(messageCount); i += 1) {
        const [sender, lockedPayload, timestamp] = (await publicClient.readContract({
          address: CONTRACT_ADDRESS,
          abi: CONTRACT_ABI,
          functionName: 'getMessage',
          args: [waveKey, BigInt(i), requester],
        })) as [string, string, bigint];

        fetchedMessages.push({
          index: i,
          sender,
          lockedPayload,
          timestamp: Number(timestamp),
        });
      }
      setMessages(fetchedMessages);
      setDecodedMessages([]);
    } catch (err) {
      console.error('Failed to load wave details', err);
      setStatus('Unable to load this wave right now.');
    } finally {
      setLoadingMessages(false);
    }
  };

  const createWave = async () => {
    if (!signerPromise) {
      setStatus('Connect a wallet to create a wave.');
      return;
    }
    if (!waveName.trim()) {
      setStatus('Wave name cannot be empty.');
      return;
    }
    setBusy(true);
    setStatus('Creating wave and generating a shared secret...');
    try {
      const signer = await signerPromise;
      if (!signer) throw new Error('Signer not available');
      const contract = new Contract(CONTRACT_ADDRESS, CONTRACT_ABI, signer);
      const tx = await contract.createWave(waveName.trim());
      await tx.wait();
      setWaveName('');
      await loadWaves();
    } catch (err) {
      console.error('Create wave failed', err);
      setStatus('Failed to create wave.');
    } finally {
      setBusy(false);
    }
  };

  const joinWave = async (waveId: number) => {
    if (!signerPromise) {
      setStatus('Connect a wallet to join.');
      return;
    }
    setBusy(true);
    setStatus('Joining wave and requesting access...');
    try {
      const signer = await signerPromise;
      if (!signer) throw new Error('Signer not available');
      const contract = new Contract(CONTRACT_ADDRESS, CONTRACT_ABI, signer);
      const tx = await contract.joinWave(BigInt(waveId));
      await tx.wait();
      await loadWaves();
      await loadWaveDetails(waveId);
    } catch (err) {
      console.error('Join failed', err);
      setStatus('Unable to join this wave.');
    } finally {
      setBusy(false);
    }
  };

  const sendMessage = async () => {
    if (!instance || !address) {
      setStatus('Encryption service not ready.');
      return;
    }
    if (!signerPromise) {
      setStatus('Connect a wallet to send messages.');
      return;
    }
    if (!currentWave) {
      setStatus('Select a wave first.');
      return;
    }
    try {
      const messageValue = textToBigInt(messageText);
      const signer = await signerPromise;
      if (!signer) throw new Error('Signer not available');

      setBusy(true);
      setStatus('Encrypting with Zama and locking message...');

      const input = instance.createEncryptedInput(CONTRACT_ADDRESS, address);
      input.add128(messageValue);
      const encrypted = await input.encrypt();

      const contract = new Contract(CONTRACT_ADDRESS, CONTRACT_ABI, signer);
      const tx = await contract.sendMessage(
        BigInt(currentWave.id),
        encrypted.handles[0],
        encrypted.inputProof
      );
      await tx.wait();
      setMessageText('');
      await loadWaveDetails(currentWave.id);
    } catch (err) {
      console.error('Message send failed', err);
      setStatus(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setBusy(false);
    }
  };

  const decryptSecret = async (waveId: number) => {
    if (!instance || !address) {
      setStatus('Encryption service not ready.');
      return;
    }
    if (!signerPromise) {
      setStatus('Connect a wallet to decrypt secrets.');
      return;
    }
    if (!publicClient) {
      setStatus('RPC client not ready.');
      return;
    }
    try {
      setStatus('Requesting re-encryption for your keypair...');
      const signer = await signerPromise;
      if (!signer) throw new Error('Signer not available');

      const encryptedSecret = await publicClient.readContract({
        address: CONTRACT_ADDRESS,
        abi: CONTRACT_ABI,
        functionName: 'getWaveSecret',
        args: [BigInt(waveId), address],
      });

      if (!encryptedSecret) {
        throw new Error('Secret not found');
      }

      const keypair = instance.generateKeypair();
      const contractAddresses = [CONTRACT_ADDRESS];
      const startTimeStamp = Math.floor(Date.now() / 1000).toString();
      const durationDays = '10';
      const eip712 = instance.createEIP712(
        keypair.publicKey,
        contractAddresses,
        startTimeStamp,
        durationDays
      );

      const signature = await signer.signTypedData(
        eip712.domain,
        { UserDecryptRequestVerification: eip712.types.UserDecryptRequestVerification },
        eip712.message
      );

      const result = await instance.userDecrypt(
        [{ handle: encryptedSecret as string, contractAddress: CONTRACT_ADDRESS }],
        keypair.privateKey,
        keypair.publicKey,
        signature.replace('0x', ''),
        contractAddresses,
        address,
        startTimeStamp,
        durationDays
      );

      const clearSecret = BigInt(result[encryptedSecret as string] || '0');
      setWaveSecrets((prev) => ({ ...prev, [waveId]: clearSecret }));
      setStatus('Wave secret decrypted for your session.');
      return clearSecret;
    } catch (err) {
      console.error('Secret decrypt failed', err);
      setStatus('Could not decrypt the wave secret.');
      return undefined;
    }
  };

  const decryptMessages = async () => {
    if (!instance || !address || !currentWave) {
      setStatus('Select a wave and connect wallet first.');
      return;
    }
    if (messages.length === 0) {
      setStatus('No messages to decrypt.');
      return;
    }

    let secret: bigint;
    const cachedSecret = waveSecrets[currentWave.id];
    if (cachedSecret !== undefined) {
      secret = cachedSecret;
    } else {
      const freshSecret = await decryptSecret(currentWave.id);
      if (freshSecret === undefined) return;
      secret = freshSecret;
    }

    try {
      setStatus('Decrypting message payloads with your keypair...');
      const signer = await signerPromise;
      if (!signer) throw new Error('Signer not available');

      const keypair = instance.generateKeypair();
      const contractAddresses = [CONTRACT_ADDRESS];
      const startTimeStamp = Math.floor(Date.now() / 1000).toString();
      const durationDays = '10';
      const eip712 = instance.createEIP712(
        keypair.publicKey,
        contractAddresses,
        startTimeStamp,
        durationDays
      );

      const signature = await signer.signTypedData(
        eip712.domain,
        { UserDecryptRequestVerification: eip712.types.UserDecryptRequestVerification },
        eip712.message
      );

      const handlePairs = messages.map((msg) => ({
        handle: msg.lockedPayload,
        contractAddress: CONTRACT_ADDRESS,
      }));

      const result = await instance.userDecrypt(
        handlePairs,
        keypair.privateKey,
        keypair.publicKey,
        signature.replace('0x', ''),
        contractAddresses,
        address,
        startTimeStamp,
        durationDays
      );

      const decoded: DecodedMessage[] = messages.map((msg) => {
        const sealedStr = result[msg.lockedPayload] || '0';
        const sealedValue = BigInt(sealedStr);
        const plaintext = sealedValue - secret;
        return {
          index: msg.index,
          sender: msg.sender,
          timestamp: msg.timestamp,
          sealedValue: sealedValue.toString(),
          plaintext: bigIntToText(plaintext),
        };
      });

      setDecodedMessages(decoded);
      setStatus('Messages decrypted with the shared secret.');
    } catch (err) {
      console.error('Message decrypt failed', err);
      setStatus('Unable to decrypt messages right now.');
    }
  };

  const isMember = currentWave?.isMember ?? false;

  return (
    <div className="wave-app">
      <section className="wave-grid">
        <div className="panel create-panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Create</p>
              <h3>Launch a Wave</h3>
            </div>
            <span className={`badge ${zamaLoading ? 'badge-warn' : 'badge-ok'}`}>
              {zamaLoading ? 'Encryptor warming up' : 'Zama relayer ready'}
            </span>
          </div>
          <p className="muted">
            Generate a shared 8-digit secret with Zama FHE. Members can decrypt it, use it to lock
            their messages, and everyone in the wave can recover the plaintext.
          </p>
          <div className="field">
            <label>Wave name</label>
            <input
              value={waveName}
              onChange={(e) => setWaveName(e.target.value)}
              placeholder="e.g. Midnight Builders"
            />
          </div>
          <button
            className="primary"
            onClick={createWave}
            disabled={busy || zamaLoading || !isConnected}
          >
            {busy ? 'Working...' : 'Create wave'}
          </button>
          {zamaError ? <p className="error">Encryption init failed: {zamaError}</p> : null}
        </div>

        <div className="panel waves-panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Waves</p>
              <h3>Active groups</h3>
            </div>
            {loadingWaves ? <span className="badge badge-warn">Refreshing...</span> : null}
          </div>
          {waves.length === 0 ? (
            <div className="empty">No waves yet — be the first to launch one.</div>
          ) : (
            <div className="wave-list">
              {waves.map((wave) => (
                <button
                  key={wave.id}
                  className={`wave-card ${wave.id === selectedWaveId ? 'selected' : ''}`}
                  onClick={() => setSelectedWaveId(wave.id)}
                >
                  <div className="wave-card-top">
                    <div>
                      <p className="wave-name">{wave.name}</p>
                      <p className="muted">#{wave.id} • {wave.memberCount} members</p>
                    </div>
                    {wave.isMember ? <span className="pill">Member</span> : <span className="pill ghost">Locked</span>}
                  </div>
                  <div className="wave-stats">
                    <span>{wave.messageCount} messages</span>
                    <span>Owner: {wave.creator.slice(0, 6)}...{wave.creator.slice(-4)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="panel detail-panel">
        {!currentWave ? (
          <div className="empty">Pick a wave to see encrypted traffic.</div>
        ) : (
          <>
            <div className="panel-header">
              <div>
                <p className="eyebrow">Wave #{currentWave.id}</p>
                <h3>{currentWave.name}</h3>
              </div>
              {!isMember ? (
                <button className="primary" onClick={() => joinWave(currentWave.id)} disabled={busy || !isConnected}>
                  {busy ? 'Joining...' : 'Join wave'}
                </button>
              ) : (
                <div className="pill success">You have decrypt permission</div>
              )}
            </div>
            <div className="meta">
              <span>Created by {currentWave.creator}</span>
              <span>{currentWave.messageCount} encrypted messages</span>
              <span>{members.length} members</span>
            </div>

            <div className="actions">
              <button className="ghost" onClick={() => decryptSecret(currentWave.id)} disabled={!isMember || zamaLoading}>
                Decrypt wave secret
              </button>
              <button className="ghost" onClick={decryptMessages} disabled={!isMember || zamaLoading || messages.length === 0}>
                Decrypt messages
              </button>
              <button className="ghost" onClick={() => loadWaveDetails(currentWave.id)}>
                Refresh data
              </button>
            </div>

            {waveSecrets[currentWave.id] ? (
              <div className="secret-box">
                <p className="muted">Your decrypted wave key</p>
                <p className="secret-value">{waveSecrets[currentWave.id].toString()}</p>
              </div>
            ) : null}

            <div className="composer">
              <div>
                <p className="eyebrow">Send</p>
                <h4>Lock a message with the shared secret</h4>
              </div>
              <textarea
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                placeholder="Max 15 ASCII chars — we pack text into a uint128 then add the wave secret."
              />
              <button className="primary" onClick={sendMessage} disabled={!isMember || busy || zamaLoading}>
                {busy ? 'Encrypting...' : 'Send encrypted message'}
              </button>
            </div>

            <div className="messages">
              <div className="panel-header">
                <div>
                  <p className="eyebrow">Messages</p>
                  <h4>{messages.length} encrypted payloads</h4>
                </div>
                {loadingMessages ? <span className="badge badge-warn">Loading...</span> : null}
              </div>

              {messages.length === 0 ? (
                <div className="empty">No traffic yet.</div>
              ) : (
                <div className="message-list">
                  {messages.map((msg) => {
                    const decoded = decodedMessages.find((m) => m.index === msg.index);
                    return (
                      <div key={msg.index} className="message-card">
                        <div className="message-top">
                          <span className="pill">{msg.sender.slice(0, 6)}...{msg.sender.slice(-4)}</span>
                          <span className="muted">{formatRelative(msg.timestamp)}</span>
                        </div>
                        <p className="muted">Locked handle: {msg.lockedPayload}</p>
                        {decoded ? (
                          <div className="decoded">
                            <p className="label">Sealed value: {decoded.sealedValue}</p>
                            <p className="decoded-text">Plaintext: {decoded.plaintext || '(empty text)'}</p>
                          </div>
                        ) : (
                          <p className="muted">Decrypt with the shared secret to view the plaintext.</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </section>
      {status && <div className="status">{status}</div>}
    </div>
  );
}
