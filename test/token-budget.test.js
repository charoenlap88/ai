import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountLimits, tokenBudget, limits } from '../services/security.js';

test('quota zero bypasses account token caps while retaining the shared system cap', () => {
  const day = '2026-12-02';
  const user = { quota: 0, used: 99999999, dailyUsage: { day, tokens: limits.dailyTokens + 1 } };
  assert.deepEqual(accountLimits(user), { requestLimit: 0, dailyLimit: 0, globalDailyLimit: limits.globalDailyTokens });
  const budget = tokenBudget(user, limits.requestTokens + 1, 100, day);
  assert.equal(budget.tokens, limits.globalDailyTokens - 100);
  assert.equal(tokenBudget(user, 0, limits.globalDailyTokens, day).code, 'GLOBAL_DAILY_TOKEN_LIMIT');
  assert.equal(tokenBudget(user, 0, limits.globalDailyTokens, day).tokens, 0);
});

test('limited accounts report the precise exhausted token allowance', () => {
  const day = '2026-12-02', user = { quota: 10000000, used: 1, dailyUsage: { day, tokens: 1 } };
  assert.equal(tokenBudget(user, limits.requestTokens, 1, day).code, 'REQUEST_TOKEN_LIMIT');
  assert.equal(tokenBudget({ ...user, dailyUsage: { day, tokens: limits.dailyTokens } }, 0, 1, day).code, 'DAILY_TOKEN_LIMIT');
  assert.equal(tokenBudget({ ...user, used: user.quota }, 0, 1, day).code, 'ACCOUNT_QUOTA_EXCEEDED');
  assert.equal(tokenBudget(user, 0, limits.globalDailyTokens, day).code, 'GLOBAL_DAILY_TOKEN_LIMIT');
  assert.equal(accountLimits(user).requestLimit, limits.requestTokens);
});
