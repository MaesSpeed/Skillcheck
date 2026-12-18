import assert from 'node:assert/strict';
import { generateChain, validateChain, endlessChainConfig } from '../src/games/chainGen.js';

const lengths = [3, 4, 6, 8, 10, 12, 14, 16, 18, 19, 22, 25, 30];

for (const len of lengths) {
  const cfg = endlessChainConfig(len);
  assert.ok(cfg.ops?.length, `length ${len}: ops`);
  assert.ok(cfg.maxIntermediate >= 20, `length ${len}: maxIntermediate`);
  let fails = 0;
  for (let i = 0; i < 40; i++) {
    const chain = generateChain(cfg, len);
    if (!validateChain(chain, cfg)) fails += 1;
  }
  assert.equal(fails, 0, `length ${len}: ${fails} invalid chains`);
}

const cfg19 = endlessChainConfig(19);
assert.equal(cfg19.stepMax, 24);
const cfg23 = endlessChainConfig(23);
assert.equal(cfg23.stepMax, 26);
assert.equal(cfg23.mulMax, 9);

console.log('endlessChainConfig.test.mjs: ok');