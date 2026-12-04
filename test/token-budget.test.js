import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountLimits, tokenBudget, limits, sharedDailyUsage } from '../services/security.js';

test('quota zero bypasses every token quota even when the shared pool is exhausted', () => {
  const day = '2026-12-02';
  const user = { quota: 0, used: 99999999, dailyUsage: { day, tokens: limits.dailyTokens + 1 } };
  assert.deepEqual(accountLimits(user), { requestLimit: 0, dailyLimit: 0, globalDailyLimit: 0 });
  const budget = tokenBudget(user, limits.requestTokens + 1, 100, day);
  assert.equal(budget.tokens, Infinity);
  assert.equal(tokenBudget(user, 0, limits.globalDailyTokens * 10, day).tokens, Infinity);
  assert.equal(tokenBudget(user, 0, limits.globalDailyTokens * 10, day).code, null);
});

test('unlimited-account usage is recorded separately and cannot exhaust limited accounts shared pool', () => {
  const day = '2026-12-04';
  const users = [{ quota: 0, dailyUsage: { day, tokens: 99999999 } }, { quota: 10000, dailyUsage: { day, tokens: 200 } }, { quota: 10000, dailyUsage: { day: '2026-12-03', tokens: 500 } }];
  assert.equal(sharedDailyUsage(users, day), 200);
  assert.equal(users[0].dailyUsage.tokens, 99999999);
});

test('limited accounts report the precise exhausted token allowance', () => {
  const day = '2026-12-02', user = { quota: 10000000, used: 1, dailyUsage: { day, tokens: 1 } };
  assert.equal(tokenBudget(user, limits.requestTokens, 1, day).code, 'REQUEST_TOKEN_LIMIT');
  assert.equal(tokenBudget({ ...user, dailyUsage: { day, tokens: limits.dailyTokens } }, 0, 1, day).code, 'DAILY_TOKEN_LIMIT');
  assert.equal(tokenBudget({ ...user, used: user.quota }, 0, 1, day).code, 'ACCOUNT_QUOTA_EXCEEDED');
  assert.equal(tokenBudget(user, 0, limits.globalDailyTokens, day).code, 'GLOBAL_DAILY_TOKEN_LIMIT');
  assert.equal(accountLimits(user).requestLimit, limits.requestTokens);
});
