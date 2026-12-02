import type { Failure } from '../shared/api';

export async function call<T>(path: string, body?: object): Promise<T | Failure> {
  try {
    const response = await fetch(
      `/api/${path}`,
      body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}
    );
    const result: unknown = await response.json();
    if (result && typeof result === 'object') return result as T | Failure;
  } catch (error) {
    console.error(`Request ${path} failed`, error);
  }
  return { error: 'failed' };
}

export const failed = <T extends object>(r: T | Failure): r is Failure => 'error' in r;

/** Convenience only. It is wiped on every app update, so nothing important goes here. */
export const remember = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`ur:${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(`ur:${key}`, value);
    } catch {
      // Storage can be blocked. The game works without it.
    }
  },
};
