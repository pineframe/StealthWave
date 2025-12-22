import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { StealthWave, StealthWave__factory } from "../types";

type Signers = {
  owner: HardhatEthersSigner;
  alice: HardhatEthersSigner;
  bob: HardhatEthersSigner;
};

async function deployFixture() {
  const factory = (await ethers.getContractFactory("StealthWave")) as StealthWave__factory;
  const contract = (await factory.deploy()) as StealthWave;
  const contractAddress = await contract.getAddress();

  return { contract, contractAddress };
}

describe("StealthWave", function () {
  let signers: Signers;
  let contract: StealthWave;
  let contractAddress: string;

  before(async function () {
    const ethSigners: HardhatEthersSigner[] = await ethers.getSigners();
    signers = { owner: ethSigners[0], alice: ethSigners[1], bob: ethSigners[2] };
  });

  beforeEach(async function () {
    if (!fhevm.isMock) {
      console.warn(`This hardhat test suite cannot run on Sepolia Testnet`);
      this.skip();
    }

    ({ contract, contractAddress } = await deployFixture());
  });

  it("creates a wave with an 8-digit secret and sets metadata", async function () {
    const tx = await contract.connect(signers.owner).createWave("First Wave");
    await tx.wait();

    const [name, creator, createdAt, memberCount, messageCount] = await contract.getWave(1);
    expect(name).to.eq("First Wave");
    expect(creator).to.eq(signers.owner.address);
    expect(Number(createdAt)).to.be.greaterThan(0);
    expect(memberCount).to.eq(1);
    expect(messageCount).to.eq(0);

    const encryptedSecret = await contract.getWaveSecret(1, signers.owner.address);
    const clearSecret = await fhevm.userDecryptEuint(
      FhevmType.euint32,
      encryptedSecret,
      contractAddress,
      signers.owner,
    );

    expect(clearSecret).to.be.greaterThanOrEqual(10_000_000n);
    expect(clearSecret).to.be.lessThanOrEqual(99_999_999n);
  });

  it("allows members to join and decrypt the shared secret", async function () {
    const tx = await contract.connect(signers.owner).createWave("Members");
    await tx.wait();

    await expect(contract.connect(signers.bob).joinWave(1)).to.emit(contract, "WaveJoined");

    const encryptedSecret = await contract.getWaveSecret(1, signers.bob.address);
    const bobSecret = await fhevm.userDecryptEuint(FhevmType.euint32, encryptedSecret, contractAddress, signers.bob);

    const ownerSecret = await fhevm.userDecryptEuint(
      FhevmType.euint32,
      await contract.getWaveSecret(1, signers.owner.address),
      contractAddress,
      signers.owner,
    );

    expect(bobSecret).to.eq(ownerSecret);
    expect(await contract.isMember(1, signers.bob.address)).to.eq(true);
  });

  it("locks messages with the wave secret and lets members recover them", async function () {
    const tx = await contract.connect(signers.owner).createWave("Messenger");
    await tx.wait();
    await contract.connect(signers.alice).joinWave(1);

    const messageValue = 42n;
    const encryptedInput = await fhevm
      .createEncryptedInput(contractAddress, signers.owner.address)
      .add128(messageValue)
      .encrypt();

    await contract
      .connect(signers.owner)
      .sendMessage(1, encryptedInput.handles[0], encryptedInput.inputProof);

    const [, lockedPayload] = await contract.getMessage(1, 0, signers.alice.address);

    const secret = await fhevm.userDecryptEuint(
      FhevmType.euint32,
      await contract.getWaveSecret(1, signers.alice.address),
      contractAddress,
      signers.alice,
    );

    const sealed = await fhevm.userDecryptEuint(
      FhevmType.euint128,
      lockedPayload,
      contractAddress,
      signers.alice,
    );

    const recoveredMessage = sealed - secret;
    expect(recoveredMessage).to.eq(messageValue);
  });

  it("grants history access to new members", async function () {
    await contract.connect(signers.owner).createWave("History");

    const firstMessage = 777n;
    const encryptedFirst = await fhevm
      .createEncryptedInput(contractAddress, signers.owner.address)
      .add128(firstMessage)
      .encrypt();
    await contract
      .connect(signers.owner)
      .sendMessage(1, encryptedFirst.handles[0], encryptedFirst.inputProof);

    await contract.connect(signers.bob).joinWave(1);

    const [, lockedPayload] = await contract.getMessage(1, 0, signers.bob.address);
    const secret = await fhevm.userDecryptEuint(
      FhevmType.euint32,
      await contract.getWaveSecret(1, signers.bob.address),
      contractAddress,
      signers.bob,
    );
    const sealed = await fhevm.userDecryptEuint(
      FhevmType.euint128,
      lockedPayload,
      contractAddress,
      signers.bob,
    );

    expect(sealed - secret).to.eq(firstMessage);
  });
});
