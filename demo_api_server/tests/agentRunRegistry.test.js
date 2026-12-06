// LMDB_PATH is overridden to an isolated dir in tests/setup.js — see
// services/lmdb/openEnv.js's own comment on that env var.
const { startRun, endRun, listActiveRuns } = require('../services/agentRunRegistry');

describe('agentRunRegistry', () => {
  test('a started run appears in listActiveRuns for its own agentKey', async () => {
    const runId = startRun('agent-a', { tool: 'reorder', userId: 'u1' });
    const active = listActiveRuns('agent-a');
    expect(active.some((r) => r.runId === runId && r.tool === 'reorder')).toBe(true);
    endRun(runId);
  });

  test('endRun removes it', () => {
    const runId = startRun('agent-b', { tool: 'create_transfer', userId: 'u2' });
    endRun(runId);
    expect(listActiveRuns('agent-b').some((r) => r.runId === runId)).toBe(false);
  });

  test('listActiveRuns is scoped to its own agentKey', () => {
    const runId = startRun('agent-c', { tool: 'pay_bill', userId: 'u3' });
    expect(listActiveRuns('agent-d')).toEqual([]);
    endRun(runId);
  });

  test('an unknown runId is a safe no-op', () => {
    expect(() => endRun('not-a-real-run-id')).not.toThrow();
  });

  test('newest run for an agentKey sorts first', async () => {
    const first = startRun('agent-e', { tool: 'reorder', userId: 'u1' });
    await new Promise((r) => setTimeout(r, 5));
    const second = startRun('agent-e', { tool: 'checkout', userId: 'u1' });
    const active = listActiveRuns('agent-e');
    expect(active[0].runId).toBe(second);
    expect(active[1].runId).toBe(first);
    endRun(first); endRun(second);
  });

  test('scheduled cleanup removes an expired run from an open store', () => {
    jest.useFakeTimers({ now: 1_000_000 });
    const { getDb } = require('../services/lmdb/openEnv');
    getDb('agentRuns').putSync('expired-run', {
      agentKey: 'agent-e', tool: 'pay_bill', userId: 'u1', expiresAt: Date.now() - 1,
    });
    let registry;
    jest.isolateModules(() => { registry = require('../services/agentRunRegistry'); });
    registry.startRun('agent-e', { tool: 'checkout', userId: 'u1' });

    try {
      jest.advanceTimersByTime(5 * 60 * 1000);
      expect(listActiveRuns('agent-e').map((run) => run.runId)).not.toContain('expired-run');
      expect(listActiveRuns('agent-e')).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('scheduled cleanup tolerates teardown closing the LMDB environment', () => {
    jest.useFakeTimers();
    jest.isolateModules(() => {
      const registry = require('../services/agentRunRegistry');
      registry.startRun('agent-cleanup', { tool: 'pay_bill', userId: 'u4' });
    });
    const { openEnv } = require('../services/lmdb/openEnv');
    openEnv().close();

    try {
      expect(() => jest.advanceTimersByTime(5 * 60 * 1000)).not.toThrow();
    } finally {
      jest.useRealTimers();
    }
  });
});
