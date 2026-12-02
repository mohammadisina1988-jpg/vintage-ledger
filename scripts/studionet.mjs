import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { abi, createAccount, createClient } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { keccak256 } from "viem";

const verify = process.argv.includes("--verify");
const resume = process.argv.includes("--resume");
const journal = verify ? "proofs/studionet.json" : "proofs/work/proof.json";
const endpoint = "https://studio.genlayer.com/api";
const client = createClient({ chain: studionet });
const contractCode = await readFile("contracts/vintage_ledger.py");
const sourceHash = createHash("sha256").update(contractCode).digest("hex");
const estimateYear = 2022;
const states = ["06", "32", "36", "48"];
const source = vintage => `https://www2.census.gov/programs-surveys/popest/datasets/2020-${vintage}/state/totals/NST-EST${vintage}-ALLDATA.csv`;
const txPlan = [
  { label: "deploy" },
  { label: "book-2023", method: "post", vintage: 2023 },
  { label: "revise-2024", method: "post", vintage: 2024 },
  { label: "revise-2025", method: "post", vintage: 2025 },
];

async function rpc(method, params = []) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(25_000),
  });
  assert(response.ok, `RPC HTTP ${response.status}`);
  const result = await response.json();
  assert(!result.error, result.error?.message);
  return result.result;
}

async function read(operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (attempt === 3 || !/429|50[0234]|internal|timeout|fetch failed|temporarily|abort/i.test(String(error))) throw error;
      await sleep(3000 * (attempt + 1));
    }
  }
}

function canonical(value) {
  if (typeof value === "bigint") return Number(value);
  if (Array.isArray(value)) return value.map(canonical);
  if (value instanceof Map) return canonical(Object.fromEntries(value));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

async function verifyPostings() {
  let before = states.map(() => 0);
  const records = [];
  const sum = values => values.reduce((total, value) => total + value, 0);
  for (const step of txPlan.slice(1)) {
    const url = source(step.vintage);
    const snapshot = await read(async () => {
      const result = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      assert(result.ok, `Census HTTP ${result.status}`);
      return result.text();
    });
    const [header, ...rows] = snapshot.trim().split(/\r?\n/).map(row => row.split(","));
    const levelIndex = header.indexOf("SUMLEV");
    const stateIndex = header.indexOf("STATE");
    const countIndex = header.indexOf(`POPESTIMATE${estimateYear}`);
    assert([levelIndex, stateIndex, countIndex].every(index => index >= 0));
    const after = states.map(state => {
      const selected = rows.filter(row => row[levelIndex] === "040" && row[stateIndex] === state);
      assert.equal(selected.length, 1);
      assert.equal(selected[0].length, header.length);
      const value = selected[0][countIndex];
      assert.match(value, /^\d+$/);
      return Number(value);
    });
    const postings = states.map((state, i) => ({ state, before: before[i], after: after[i], delta: after[i] - before[i] }));
    const beforeTotal = sum(before);
    const afterTotal = sum(after);
    const upward = sum(postings.filter(row => row.delta > 0).map(row => row.delta));
    const downward = upward - (afterTotal - beforeTotal);
    const expected = canonical({ vintage: step.vintage, estimate_year: estimateYear, source: url,
      kind: records.length ? "revision" : "opening", postings, before_total: beforeTotal, after_total: afterTotal,
      upward, downward, net: afterTotal - beforeTotal });
    const stored = await view("get_posting", [BigInt(step.vintage)]);
    assert.deepEqual(stored, expected);
    assert.deepEqual(ledger.transactions.find(entry => entry.label === step.label).record, expected);
    records.push(stored);
    before = after;
  }
  assert.deepEqual(records.map(record => record.net), [91921085, 214680, -1719]);
  assert.deepEqual(await view("ledger", []), canonical({
    estimate_year: estimateYear, states, next_vintage: null, latest: records.at(-1),
  }));
  return records;
}

async function finalized(hash) {
  for (let attempt = 0; attempt < 95; attempt++) {
    let receipt;
    try {
      receipt = await rpc("eth_getTransactionByHash", [hash]);
    } catch (error) {
      if (attempt === 94) throw error;
    }
    const status = receipt?.status_name ?? receipt?.status;
    if (status === "FINALIZED") return receipt;
    assert.notEqual(status, "CANCELED");
    await sleep(5000);
  }
  throw new Error(`Finalization timed out for ${hash}`);
}

function checkReceipt(receipt, entry, address) {
  assert.equal(receipt.hash ?? receipt.tx_id, entry.hash);
  assert.equal((receipt.to_address ?? receipt.recipient).toLowerCase(), address.toLowerCase());
  assert.equal((receipt.from_address ?? receipt.sender).toLowerCase(), entry.sender.toLowerCase());
  assert.equal(receipt.result_name ?? receipt.result, "MAJORITY_AGREE");
  const leader = receipt.consensus_data.leader_receipt[0];
  const votes = Object.values(receipt.consensus_data.votes);
  const agree = votes.filter(vote => vote === "agree").length;
  assert(agree > votes.length / 2);
  assert(["SUCCESS", "FINISHED_WITH_RETURN"].includes(leader.execution_result));
  return { status: "FINALIZED", execution: leader.execution_result, agree, votes: votes.length };
}

assert.equal(await read(() => rpc("eth_chainId")), "0xf22f", "StudioNet only");
if (!verify) assert.equal(BigInt(await read(() => rpc("eth_gasPrice"))), 0n);
const prior = verify || resume ? JSON.parse(await readFile(journal, "utf8")) : null;
const revision = prior?.revision ?? process.env.VINTAGE_LEDGER_REVISION;
assert.match(revision, /^[a-f0-9]{40}$/);
const ledger = prior ?? { network: "studionet", revision, source_sha256: sourceHash, estimateYear, states, transactions: [] };
assert.equal(ledger.source_sha256, sourceHash);
assert.equal(ledger.estimateYear, estimateYear);
assert.deepEqual(ledger.states, states);
const save = () => writeFile(journal, JSON.stringify(ledger, null, 2) + "\n");
if (!prior) {
  await mkdir("proofs/work", { recursive: true });
  await writeFile(journal, JSON.stringify(ledger, null, 2) + "\n", { flag: "wx" });
}
if (verify) assert.deepEqual(ledger.transactions.map(entry => entry.label), txPlan.map(step => step.label));

async function verifyStep(step, entry) {
  const receipt = await finalized(entry.hash);
  if (!step.method) {
    const deployed = receipt.to_address ?? receipt.recipient;
    if (ledger.contract) assert.equal(ledger.contract, deployed);
    ledger.contract = deployed;
    assert.deepEqual(Buffer.from(receipt.data.contract_code, "base64"), contractCode);
    assert.equal(await read(() => client.getContractCode(deployed)), contractCode.toString("utf8"));
  }
  const checked = checkReceipt(receipt, entry, ledger.contract);
  if (step.method) {
    const returned = Buffer.from(receipt.consensus_data.leader_receipt[0].result, "base64");
    assert.equal(returned[0], 0);
    checked.record = canonical(abi.calldata.decode(returned.subarray(1)));
    assert.equal(checked.record.vintage, step.vintage);
  }
  if (verify) {
    for (const [key, value] of Object.entries(checked)) assert.deepEqual(entry[key], value);
  } else {
    Object.assign(entry, checked);
    await save();
  }
  console.log("Finalized", step.label, checked.execution, `${checked.agree}/${checked.votes}`);
}

for (const step of txPlan) {
  let entry = ledger.transactions.find(item => item.label === step.label);
  if (entry?.evm_hash && !entry.hash) {
    const receipt = await read(() => rpc("eth_getTransactionReceipt", [entry.evm_hash]));
    assert.equal(receipt?.status, "0x1", `Inspect the previously signed transaction ${entry.evm_hash}`);
    entry.hash = entry.evm_hash;
  }
  if (!entry?.hash) {
    assert(!verify, "Proof is missing a transaction");
    const account = createAccount();
    const balance = async () => BigInt(await rpc("eth_getBalance", [account.address, "latest"]));
    const minimumBalance = 1_000_000_000_000_000_000n;
    await read(async () => {
      if (await balance() < minimumBalance) await rpc("sim_fundAccount", [account.address, 1e18]);
    });
    assert(await read(balance) >= minimumBalance);
    if (!entry) {
      entry = { label: step.label };
      ledger.transactions.push(entry);
    }
    entry.sender = account.address;
    const signer = {
      ...account,
      async signTransaction(transaction) {
        assert.equal(transaction.chainId, studionet.id);
        assert(BigInt(transaction.value ?? 0) <= 250_000_000_000_000_000n);
        const signed = await account.signTransaction(transaction);
        entry.evm_hash = keccak256(signed);
        await save();
        return signed;
      },
    };
    const sender = createClient({ chain: studionet, account: signer });
    const budget = step.method ? { executionBudgetPerRound: 125_000_000_000_000_000n } : {};
    const quote = await read(() => sender.estimateTransactionFees({
      leaderTimeunitsAllocation: 100n, validatorTimeunitsAllocation: 200n, rotations: [0], ...budget,
    }));
    assert(quote.feeValue <= 250_000_000_000_000_000n);
    entry.test_fee_deposit_wei = quote.feeValue.toString();
    await save();
    const options = { fees: { distribution: quote.distribution, feeValue: quote.feeValue }, consensusMaxRotations: 0 };
    const submit = () => step.method
      ? sender.writeContract({
        ...options, address: ledger.contract, functionName: step.method, args: [BigInt(step.vintage)],
        value: 0n,
      })
      : sender.deployContract({ ...options, code: contractCode, args: [BigInt(estimateYear), states] });
    entry.hash = await read(async () => {
      assert(!entry.evm_hash, `Inspect the previously signed transaction ${entry.evm_hash}`);
      return submit();
    });
    assert.match(entry.hash, /^0x[\da-f]{64}$/i);
    await save();
    console.log("Submitted", step.label, entry.hash);
  }
  await verifyStep(step, entry);
}

const view = (functionName, args) => read(() => client.readContract({ address: ledger.contract, functionName, args })).then(canonical);
const readback = await verifyPostings();
if (verify) {
  assert.deepEqual(canonical(ledger.readback), canonical(readback));
} else {
  ledger.readback = readback;
  await save();
}
console.log("Verified", ledger.contract, readback.map(record => record.net));
