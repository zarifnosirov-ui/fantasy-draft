// Маленькая замена vitest: describe/it из node:test и нужные проверки expect.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
export { describe, it };

function matchObject(actual, expected) {
  for (const [k, v] of Object.entries(expected)) {
    if (v && typeof v === 'object') matchObject(actual?.[k], v);
    else assert.deepEqual(actual?.[k], v, `поле ${k}`);
  }
}
export function expect(actual) {
  return {
    toBe: v => assert.equal(actual, v),
    toEqual: v => assert.deepEqual(actual, v),
    toBeNull: () => assert.equal(actual, null),
    toHaveLength: n => assert.equal(actual.length, n),
    toContain: v => assert.ok(actual.includes(v), `${JSON.stringify(actual)} не содержит ${JSON.stringify(v)}`),
    toMatch: re => assert.match(String(actual), typeof re === 'string' ? new RegExp(re) : re),
    toMatchObject: v => matchObject(actual, v),
  };
}
