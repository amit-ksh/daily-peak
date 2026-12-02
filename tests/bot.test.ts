import { expect, it } from 'vitest';
import { pieceReport, report } from '../tools/bot-check';

it('a plain bot can finish every piece', { timeout: 120_000 }, () => {
  const text = pieceReport(20_416);
  console.log(text);
  for (const line of text.split('\n')) expect(line).not.toMatch(/ 0\/10 finished/);
});

it('a plain bot finishes most full courses', { timeout: 300_000 }, () => {
  const text = report(10, 20_416);
  console.log(text);
  const [, done, total] = /finished (\d+)\/(\d+)/.exec(text)!;
  expect(Number(done) / Number(total)).toBeGreaterThanOrEqual(0.5);
});
