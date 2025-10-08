import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";

const config: HardhatUserConfig = {
  solidity: "0.8.28",
  mocha: {
    timeout: 1e7,
  },
  networks: {
    hardhat: {
      accounts: {
        count: 2000,
      }
    }
  },
  gasReporter: {
    enabled: true,
    L1: "ethereum",
    L2: "arbitrum",
    currency: "USD",
    coinmarketcap: process.env.CMC_KEY,
    etherscan: process.env.ETHERSCAN_KEY,
  }
};

export default config;
