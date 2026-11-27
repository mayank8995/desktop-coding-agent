import { describe, expect, it } from 'vitest';
import { hello } from './index.js';

describe('hello', () => {
  it('greets devagent by default', () => {
    expect(hello()).toBe('Hello from devagent!');
  });

  it('greets a given name', () => {
    expect(hello('core')).toBe('Hello from core!');
  });
});
