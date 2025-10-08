import { expect } from "chai";
import { Duration, evmTimestamp } from "./utils/time"
import * as networkHelpers from "@nomicfoundation/hardhat-toolbox/network-helpers";
import * as fs from "node:fs";

const ZERO_ADDR = ethers.ZeroAddress;

let idosToken, idosStaking;
let owner, users, nodes;

const slash = async (nodeId) => {
  if (slashedNodeIds.has(nodeId)) return;

  slashedNodeIds.add(nodeId);

  await (await idosStaking.connect(owner).slash(nodes[nodeId].address)).wait();
}

const parseUnits = (n) => BigInt(n) * BigInt(1e18);
const formatUnits = (n) => BigInt(n) / BigInt(1e18);
const randomBetween = (min, max) => BigInt(Math.floor(Math.random() * (max - min + 1) + min));

const nodeIds = [0, 1, 2, 3];
const slashedNodeIds = new Set()
const unslashedNodeIds = () => nodeIds.filter(id => !slashedNodeIds.has(id));
const randomUnslashedNodeId = () => unslashedNodeIds()[randomBetween(0, unslashedNodeIds().length - 1)];

class Degen {
  balance = 0n;
  stakedByNode = {0: 0n, 1: 0n, 2: 0n, 3: 0n};
  txReceipts = [];
  lastUnstakeEpoch;
  unstakePending = 0n;
  active = false;

  constructor(id, account, balance) {
    this.id = id;
    this.account = account;
    this.balance = balance;
  }

  async stake() {
    const nodeId = randomUnslashedNodeId();

    const amount = parseUnits(randomBetween(10, 100));
    if (this.balance < amount) return;

    this.log(`stakes ${formatUnits(amount)} on node ${nodeId}`);

    this.stakedByNode[nodeId] += amount;
    this.balance -= amount;

    const tx = await idosStaking.connect(this.account).stake(ZERO_ADDR, nodes[nodeId].address, amount);
    const txReceipt = await tx.wait();
    this.txReceipts.push(txReceipt);
  }

  async unstake() {
    const nodeId = randomUnslashedNodeId();

    const amount = parseUnits(randomBetween(10, 100));
    if (this.stakedByNode[nodeId] < amount) return;

    this.log(`unstakes ${formatUnits(amount)} from node ${nodeId}`);

    this.stakedByNode[nodeId] -= amount;
    this.unstakePending += amount;
    this.lastUnstakeEpoch = this.epoch;

    const tx = await idosStaking.connect(this.account).unstake(nodes[nodeId].address, amount);
    const txReceipt = await tx.wait();
    this.txReceipts.push(txReceipt);
  }

  async withdrawReward() {
    if (this.totalActiveStake() === 0n) return;

    const withdrawable = (await idosStaking.withdrawableReward(this.account.address)).withdrawableAmount;

    this.log(`withdraws reward of ${formatUnits(withdrawable)}`);

    this.balance += withdrawable;

    const tx = await idosStaking.connect(this.account).withdrawReward();
    const txReceipt = await tx.wait();
    this.txReceipts.push(txReceipt);
  }

  async withdrawUnstaked() {
    if (this.unstakePending === 0n) return;
    if (this.epoch - this.lastUnstakeEpoch < 15) return;

    const tx = await idosStaking.connect(this.account).withdrawUnstaked();
    const txReceipt = await tx.wait();
    this.txReceipts.push(txReceipt);

    const withdrawn = idosStaking.interface.decodeFunctionResult("withdrawUnstaked", txReceipt.logs[0].data)[0];
    this.log(`withdraws unstaked ${formatUnits(withdrawn)}`);

    this.balance += withdrawn;
    this.unstakePending = 0n;
  }

  totalActiveStake() {
    return unslashedNodeIds().reduce((acc, cur) => acc += this.stakedByNode[cur], 0n);
  }

  log(message) {
    console.log(`  degen ${this.id} ${message}`);
  }

  activate() {
    this.active = true;
    this.log("went active");
  }

  inactivate() {
    this.active = false;
    this.log("went inactive");
  }

  updateStatus() {
    const random = randomBetween(0, 100);

    if (this.active) {
      random < 1 && this.inactivate();
    } else {
      random < 10 && this.activate();
    }
  }

  async act(epoch) {
    this.epoch = epoch;

    this.updateStatus();
    if (!this.active) return;

    let random = randomBetween(0, 100);
    if (0 > (random -= 20n)) return await this.withdrawReward();
    if (0 > (random -=  5n)) return await this.unstake();
    if (0 > (random -=  5n)) return await this.withdrawUnstaked();
    if (0 > (random -= 40n)) return await this.stake();
  }
}

describe("IDOSNodeStaking", function () {
  it("Guzzles gas", async function () {
    const EPOCHS = 700n;
    const EPOCH_REWARD = parseUnits(80e3);

    const accounts = await hre.ethers.getSigners();
    owner = accounts[0];
    nodes = accounts.slice(1, 5);
    users = accounts.slice(5);

    idosToken = await hre.ethers.deployContract("IDOSToken", [owner, owner]);
    idosStaking = await hre.ethers.deployContract("IDOSNodeStaking", [await idosToken.getAddress(), owner, evmTimestamp(2025, 11, 1), EPOCH_REWARD]);

    await idosToken.transfer(idosStaking, EPOCHS * EPOCH_REWARD);

    const degens = [];
    for (const [i, user] of users.entries()) {
      const initialBalance = parseUnits(randomBetween(15e3, 25e3));
      await idosToken.transfer(user, initialBalance);
      await idosToken.connect(user).approve(await idosStaking.getAddress(), hre.ethers.MaxUint256);
      degens.push(new Degen(i, user, initialBalance));
    }

    await networkHelpers.time.increaseTo(evmTimestamp(2025, 11, 1));

    for (let i = 0n; i < EPOCHS; i++) {
      console.log(`Epoch ${i}`);

      await networkHelpers.time.increase(Duration.days(1));

      if (i === EPOCHS/3n*1n) await slash(randomUnslashedNodeId());
      if (i === EPOCHS/3n*2n) await slash(randomUnslashedNodeId());

      for (const degen of degens) await degen.act(i);
    }

    /*
    for (const { id, stakedByNode, account, balance } of degens) {
      console.log(`Degen ${id}`);
      console.log(`  stakes: ${Object.values(stakedByNode).map(v => formatUnits(v)).join(", ")}`);
      console.log(`  balance: ${formatUnits(balance)} (${formatUnits(await idosToken.balanceOf(account.address))})`);
    }
    */

    fs.writeFileSync("./txs.txt", degens.flatMap(degen => degen.txReceipts.map(r => [r.blockNumber, r.gasUsed])).join("\n"));
  });
});
