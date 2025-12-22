import { FhevmType } from "@fhevm/hardhat-plugin";
import { task } from "hardhat/config";
import type { TaskArguments } from "hardhat/types";

task("task:wave-address", "Prints the StealthWave address").setAction(async function (_taskArguments, hre) {
  const { deployments } = hre;
  const deployed = await deployments.get("StealthWave");
  console.log("StealthWave address:", deployed.address);
});

task("task:create-wave", "Create a new wave")
  .addParam("name", "Wave name")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { deployments, ethers } = hre;
    const deployed = await deployments.get("StealthWave");
    const [signer] = await ethers.getSigners();
    const contract = await ethers.getContractAt("StealthWave", deployed.address);

    const tx = await contract.connect(signer).createWave(taskArguments.name);
    console.log("Creating wave...", tx.hash);
    const receipt = await tx.wait();

    const event = receipt?.logs?.find(
      (log) => log.topics[0] === contract.interface.getEvent("WaveCreated").topicHash,
    );
    const parsed = event ? contract.interface.parseLog(event) : null;
    console.log("Wave created", parsed ? parsed.args : "");
  });

task("task:join-wave", "Join an existing wave")
  .addParam("wave", "Wave id")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { deployments, ethers } = hre;
    const waveId = BigInt(taskArguments.wave);
    const deployed = await deployments.get("StealthWave");
    const [signer] = await ethers.getSigners();
    const contract = await ethers.getContractAt("StealthWave", deployed.address);

    const tx = await contract.connect(signer).joinWave(waveId);
    console.log(`Joining wave ${waveId}...`, tx.hash);
    await tx.wait();
    console.log("Joined wave", waveId.toString());
  });

task("task:send-message", "Encrypt and post a message value to a wave")
  .addParam("wave", "Wave id")
  .addParam("value", "Numeric message value to lock with the wave secret")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { deployments, ethers, fhevm } = hre;
    const waveId = BigInt(taskArguments.wave);
    const value = BigInt(taskArguments.value);

    await fhevm.initializeCLIApi();

    const deployed = await deployments.get("StealthWave");
    const [signer] = await ethers.getSigners();
    const contract = await ethers.getContractAt("StealthWave", deployed.address);

    const encryptedInput = await fhevm
      .createEncryptedInput(deployed.address, signer.address)
      .add128(value)
      .encrypt();

    const tx = await contract
      .connect(signer)
      .sendMessage(waveId, encryptedInput.handles[0], encryptedInput.inputProof);
    console.log(`Sending message to wave ${waveId}...`, tx.hash);
    await tx.wait();
    console.log("Message sent");
  });

task("task:decrypt-secret", "Decrypt the wave secret for the caller")
  .addParam("wave", "Wave id")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { deployments, ethers, fhevm } = hre;
    const waveId = BigInt(taskArguments.wave);

    await fhevm.initializeCLIApi();

    const deployed = await deployments.get("StealthWave");
    const [signer] = await ethers.getSigners();
    const contract = await ethers.getContractAt("StealthWave", deployed.address);

    const encryptedSecret = await contract.getWaveSecret(waveId, signer.address);
    const clearSecret = await fhevm.userDecryptEuint(
      FhevmType.euint32,
      encryptedSecret,
      deployed.address,
      signer,
    );
    console.log(`Wave ${waveId} secret:`, clearSecret.toString());
  });

task("task:decrypt-message", "Decrypt a message and unwrap it using the wave secret")
  .addParam("wave", "Wave id")
  .addParam("index", "Message index")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { deployments, ethers, fhevm } = hre;
    const waveId = BigInt(taskArguments.wave);
    const index = BigInt(taskArguments.index);

    await fhevm.initializeCLIApi();

    const deployed = await deployments.get("StealthWave");
    const [signer] = await ethers.getSigners();
    const contract = await ethers.getContractAt("StealthWave", deployed.address);

    const encryptedSecret = await contract.getWaveSecret(waveId, signer.address);
    const clearSecret = await fhevm.userDecryptEuint(
      FhevmType.euint32,
      encryptedSecret,
      deployed.address,
      signer,
    );

    const [, lockedPayload] = await contract.getMessage(waveId, index, signer.address);
    const decryptedPayload = await fhevm.userDecryptEuint(
      FhevmType.euint128,
      lockedPayload,
      deployed.address,
      signer,
    );

    const originalMessage = decryptedPayload - clearSecret;
    console.log(`Wave ${waveId} message ${index}:`, originalMessage.toString());
  });
