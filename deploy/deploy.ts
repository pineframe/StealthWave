import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const deployedStealthWave = await deploy("StealthWave", {
    from: deployer,
    log: true,
  });

  console.log(`StealthWave contract: `, deployedStealthWave.address);
};
export default func;
func.id = "deploy_stealthWave"; // id required to prevent reexecution
func.tags = ["StealthWave"];
