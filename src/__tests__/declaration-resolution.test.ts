/**
 * Regression test for https://github.com/ChartGPU/chartgpu-react/issues/21
 *
 * The package is ESM ("type": "module"), so its emitted .d.ts files are treated
 * as ES modules. Under moduleResolution "node16"/"nodenext", relative imports in
 * those declarations must carry an explicit extension, otherwise they fail to
 * resolve and the public exports silently degrade to `any`.
 */

declare const process: { execPath: string };

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
// @ts-expect-error -- Node built-in; the project does not install @types/node.
import { spawnSync } from 'node:child_process';
// @ts-expect-error -- Node built-in; the project does not install @types/node.
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
// @ts-expect-error -- Node built-in; the project does not install @types/node.
import { tmpdir } from 'node:os';
// @ts-expect-error -- Node built-in; the project does not install @types/node.
import { dirname, join, resolve } from 'node:path';
// @ts-expect-error -- Node built-in; the project does not install @types/node.
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');

let work: string;
let declDir: string;

function runTsc(args: string[], cwd: string) {
  const res = spawnSync(process.execPath, [tsc, ...args], { cwd, encoding: 'utf8' });
  return { status: res.status, output: `${res.stdout}${res.stderr}` };
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'chartgpu-react-dts-'));
  declDir = join(work, 'decl');
  const emit = runTsc(['-p', 'tsconfig.build.json', '--outDir', declDir], root);
  if (emit.status !== 0) {
    throw new Error(`declaration emit failed:\n${emit.output}`);
  }
}, 120_000);

afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

describe('published declarations under node16/nodenext resolution (#21)', () => {
  it('emits explicit extensions on every relative import', () => {
    const offenders: string[] = [];
    for (const file of readdirSync(declDir).filter((f: string) => f.endsWith('.d.ts'))) {
      const text = readFileSync(join(declDir, file), 'utf8');
      for (const m of text.matchAll(/\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
        const spec = m[1]!;
        if (!/\.(js|mjs|cjs|json)$/.test(spec)) offenders.push(`${file}: ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  for (const resolution of ['nodenext', 'node16'] as const) {
    it(`keeps export types for a consumer using moduleResolution ${resolution}`, () => {
      const consumer = join(work, `consumer-${resolution}`);
      mkdirSync(join(consumer, 'node_modules'), { recursive: true });
      symlinkSync(join(root, 'node_modules', 'react'), join(consumer, 'node_modules', 'react'), 'dir');
      symlinkSync(join(root, 'node_modules', '@types'), join(consumer, 'node_modules', '@types'), 'dir');
      symlinkSync(join(root, 'node_modules', '@chartgpu'), join(consumer, 'node_modules', '@chartgpu'), 'dir');

      // Lay out the package the way it is published: package.json + dist/*.d.ts.
      const pkgDir = join(consumer, 'node_modules', 'chartgpu-react');
      mkdirSync(join(pkgDir, 'dist'), { recursive: true });
      const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>;
      writeFileSync(
        join(pkgDir, 'package.json'),
        JSON.stringify({ name: pkg.name, version: pkg.version, type: pkg.type, exports: pkg.exports, types: pkg.types }),
      );
      for (const file of readdirSync(declDir).filter((f: string) => f.endsWith('.d.ts'))) {
        writeFileSync(join(pkgDir, 'dist', file), readFileSync(join(declDir, file)));
      }

      writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
      writeFileSync(
        join(consumer, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            module: resolution,
            moduleResolution: resolution,
            jsx: 'react-jsx',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            types: [],
          },
          files: ['repro.tsx'],
        }),
      );
      writeFileSync(
        join(consumer, 'repro.tsx'),
        [
          'import { ChartGPU } from "chartgpu-react";',
          'export const bad: symbol = ChartGPU;',
          'export const el = <ChartGPU nonExistentProp={123} />;',
          '',
        ].join('\n'),
      );

      const res = runTsc(['-p', 'tsconfig.json'], consumer);
      // Both lines misuse the component, so both must be reported. When the
      // declarations fail to resolve, ChartGPU becomes `any` and tsc exits 0.
      expect(res.output).toContain('repro.tsx(2,');
      expect(res.output).toContain('repro.tsx(3,');
      expect(res.output).toContain('ChartGPUProps');
      expect(res.status).not.toBe(0);
    }, 120_000);
  }
});
