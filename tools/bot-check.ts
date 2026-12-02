// How often a plain bot finishes generated courses, per piece. Not a test: a report.
//   npx vite-node tools/bot-check.ts   (or through vitest: see tests/bot.test.ts)
import { buildCourse, daySpec } from '../src/shared/course/generate';
import { PIECES, type PieceId } from '../src/shared/course/pieces';
import { botRun } from '../src/shared/sim/bot';
import { MAX_TICKS } from '../src/shared/sim/replay';

export function report(count: number, day0: number): string {
  const lines: string[] = [];
  let finished = 0;
  for (let i = 0; i < count; i++) {
    const spec = daySpec(`bot-${i}`, day0 + (i % 7), null);
    const course = buildCourse(spec);
    const run = botRun(course.world, MAX_TICKS);
    if (run.finished) finished++;
    lines.push(`${spec.mod.padEnd(9)} ${run.finished ? 'ok  ' : 'FAIL'} ${(run.ticks / 60).toFixed(1).padStart(6)}s par ${(course.world.par / 60).toFixed(0)}s falls ${run.falls}  ${course.pieces.join(',')}`);
  }
  lines.push(`finished ${finished}/${count}`);
  return lines.join('\n');
}

export function pieceReport(day0: number): string {
  const lines: string[] = [];
  for (const id of Object.keys(PIECES) as PieceId[]) {
    let ok = 0;
    let falls = 0;
    for (let i = 0; i < 10; i++) {
      const course = buildCourse({ v: 1, seed: `p-${id}-${i}`, mod: 'classic', finale: id, pieces: [id] });
      const run = botRun(course.world, 60 * 120);
      if (run.finished) ok++;
      falls += run.falls;
    }
    lines.push(`${id.padEnd(14)} ${ok}/10 finished, ${falls} falls`);
  }
  void day0;
  return lines.join('\n');
}
