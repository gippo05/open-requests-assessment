import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { DEFAULT_OUTPUT_PATH, exportOpenRequests } from './index.js';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = fileURLToPath(new URL('./index.js', import.meta.url));

const REG06_PAGES = {
  '/requests': {
    status: 200,
    items: [
      { id: 'R3', title: 'First R3', status: 'open' },
      { id: 'R1', title: 'Closed R1', status: 'closed' },
    ],
    next: '/requests?page=2',
  },
  '/requests?page=2': {
    status: 200,
    items: [
      { id: 'R2', title: 'First R2', status: 'open' },
      { id: 'R3', title: 'Duplicate R3', status: 'open' },
    ],
    next: '/requests?page=3',
  },
  '/requests?page=3': {
    status: 200,
    items: [
      { id: 'R1', title: 'First open R1', status: 'open' },
      { id: 'R4', title: 'First R4', status: 'open' },
    ],
    next: null,
  },
};

const REG12_PAGES = {
  '/requests': {
    status: 200,
    items: [{ id: 'R1', title: 'Page 1', status: 'open' }],
    next: '/requests?page=2',
  },
  '/requests?page=2': {
    status: 200,
    items: [{ id: 'R2', title: 'Page 2', status: 'open' }],
    next: '/requests?page=3',
  },
  '/requests?page=3': {
    status: 200,
    items: [{ id: 'R3', title: 'Page 3', status: 'open' }],
    next: null,
  },
};

async function withTempDir(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'open-requests-reg-'));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function runCli(args, cwd) {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [CLI_ENTRY, ...args],
      { cwd },
    );
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    return {
      exitCode: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
    };
  }
}

describe('Phase 2 deterministic regression suite', () => {
  it('REG-01: CLI writes exact expected CSV to default filename open_requests.csv when both supplied pages return HTTP 200', async () => {
    await withTempDir(async (dir) => {
      assert.equal(DEFAULT_OUTPUT_PATH, 'open_requests.csv');
      const result = await runCli([], dir);

      assert.equal(result.exitCode, 0, `Expected exit code 0, got ${result.exitCode}: ${result.stderr}`);
      assert.deepEqual(await readdir(dir), ['open_requests.csv']);

      const actualCsv = await readFile(path.join(dir, 'open_requests.csv'), 'utf8');
      const expectedCsv = 'id,title\nR1,Check meter\nR3,"Review pump, then log"\n';
      assert.equal(actualCsv, expectedCsv);
    });
  });

  it('REG-02: CLI reports failing path and HTTP 503, exits nonzero, and preserves existing open_requests.csv byte-for-byte', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const initialBytes = Buffer.from('id,title\nR0,Existing baseline\n', 'utf8');
      await writeFile(outputPath, initialBytes);

      const result = await runCli(['--fail-page2'], dir);

      assert.notEqual(result.exitCode, 0, 'CLI must exit with a nonzero status code');
      assert.match(result.stderr, /\/requests\?page=2/, 'Error must include failing path /requests?page=2');
      assert.match(result.stderr, /503/, 'Error must include HTTP status 503');

      const afterBytes = await readFile(outputPath);
      assert.equal(Buffer.compare(afterBytes, initialBytes), 0, 'Existing CSV must remain byte-for-byte unchanged');
      assert.deepEqual(await readdir(dir), ['open_requests.csv']);
    });
  });

  it('REG-03: preserves the first open record when multiple open records share an ID', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const pages = {
        '/requests': {
          status: 200,
          items: [
            { id: 'R1', title: 'First open title', status: 'open' },
            { id: 'R1', title: 'Second open title on page 1', status: 'open' },
          ],
          next: '/requests?page=2',
        },
        '/requests?page=2': {
          status: 200,
          items: [{ id: 'R1', title: 'Third open title on page 2', status: 'open' }],
          next: null,
        },
      };

      await exportOpenRequests({ getPage: async (p) => pages[p], outputPath });
      assert.equal(
        await readFile(outputPath, 'utf8'),
        'id,title\nR1,First open title\n',
      );
    });
  });

  it('REG-04: exports the open record when a closed record precedes it with the same ID', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const getPage = async () => ({
        status: 200,
        items: [
          { id: 'R2', title: 'Closed earlier title', status: 'closed' },
          { id: 'R2', title: 'Reopened open title', status: 'open' },
        ],
        next: null,
      });

      await exportOpenRequests({ getPage, outputPath });
      assert.equal(
        await readFile(outputPath, 'utf8'),
        'id,title\nR2,Reopened open title\n',
      );
    });
  });

  it('REG-05: excludes records with status Open, OPEN, or closed', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const getPage = async () => ({
        status: 200,
        items: [
          { id: 'R1', title: 'Valid open', status: 'open' },
          { id: 'R2', title: 'Title case', status: 'Open' },
          { id: 'R3', title: 'Upper case', status: 'OPEN' },
          { id: 'R4', title: 'Closed status', status: 'closed' },
        ],
        next: null,
      });

      await exportOpenRequests({ getPage, outputPath });
      assert.equal(
        await readFile(outputPath, 'utf8'),
        'id,title\nR1,Valid open\n',
      );
    });
  });

  it('REG-06: preserves the order of first open occurrences across multiple pages', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      await exportOpenRequests({ getPage: async (p) => REG06_PAGES[p], outputPath });
      assert.equal(
        await readFile(outputPath, 'utf8'),
        'id,title\nR3,First R3\nR2,First R2\nR1,First open R1\nR4,First R4\n',
      );
    });
  });

  it('REG-07: escapes titles containing commas in valid CSV format', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const getPage = async () => ({
        status: 200,
        items: [{ id: 'R3', title: 'Review pump, then log', status: 'open' }],
        next: null,
      });

      await exportOpenRequests({ getPage, outputPath });
      assert.equal(
        await readFile(outputPath, 'utf8'),
        'id,title\nR3,"Review pump, then log"\n',
      );
    });
  });

  it('REG-08: escapes titles containing quotation marks in valid CSV format', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const getPage = async () => ({
        status: 200,
        items: [{ id: 'R4', title: 'Check "main" valve', status: 'open' }],
        next: null,
      });

      await exportOpenRequests({ getPage, outputPath });
      assert.equal(
        await readFile(outputPath, 'utf8'),
        'id,title\nR4,"Check ""main"" valve"\n',
      );
    });
  });

  it('REG-09: writes a header-only CSV when no records have open status', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const getPage = async () => ({
        status: 200,
        items: [
          { id: 'R1', title: 'Closed item', status: 'closed' },
          { id: 'R2', title: 'Pending item', status: 'pending' },
        ],
        next: null,
      });

      await exportOpenRequests({ getPage, outputPath });
      assert.equal(await readFile(outputPath, 'utf8'), 'id,title\n');
    });
  });

  it('REG-10: reports error with failing path and preserves existing CSV byte-for-byte when page 1 returns non-200', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const initialBytes = Buffer.from('id,title\nR0,Existing baseline\n', 'utf8');
      await writeFile(outputPath, initialBytes);

      const getPage = async () => ({ status: 500, items: [], next: null });

      await assert.rejects(
        () => exportOpenRequests({ getPage, outputPath }),
        /\/requests.*500/,
      );

      assert.equal(Buffer.compare(await readFile(outputPath), initialBytes), 0);
    });
  });

  it('REG-11: does not create a partial CSV when page 2 fails and no CSV exists', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const getPage = async (requestPath) => {
        if (requestPath === '/requests') {
          return {
            status: 200,
            items: [{ id: 'R1', title: 'Page 1 record', status: 'open' }],
            next: '/requests?page=2',
          };
        }
        return { status: 503, items: [], next: null };
      };

      await assert.rejects(
        () => exportOpenRequests({ getPage, outputPath }),
        /\/requests\?page=2.*503/,
      );

      assert.deepEqual(await readdir(dir), []);
    });
  });

  it('REG-12: starts at /requests and follows all next paths across three or more pages until next is null', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const requested = [];
      const getPage = async (requestPath) => {
        requested.push(requestPath);
        return REG12_PAGES[requestPath];
      };

      await exportOpenRequests({ getPage, outputPath });

      assert.deepEqual(requested, ['/requests', '/requests?page=2', '/requests?page=3']);
      assert.equal(
        await readFile(outputPath, 'utf8'),
        'id,title\nR1,Page 1\nR2,Page 2\nR3,Page 3\n',
      );
    });
  });

  it('REG-13: uses exact default output filename open_requests.csv when no output path is specified', async () => {
    await withTempDir(async (dir) => {
      assert.equal(DEFAULT_OUTPUT_PATH, 'open_requests.csv');
      const result = await runCli([], dir);
      assert.equal(result.exitCode, 0, `Expected exit code 0, got ${result.exitCode}: ${result.stderr}`);
      assert.deepEqual(await readdir(dir), ['open_requests.csv']);
    });
  });

  it('INV-05/INV-06 check: does not write CSV before all pages succeed', async () => {
    await withTempDir(async (dir) => {
      const outputPath = path.join(dir, 'open_requests.csv');
      const existedDuringFetch = [];
      const getPage = async (requestPath) => {
        existedDuringFetch.push(existsSync(outputPath));
        return requestPath === '/requests'
          ? {
              status: 200,
              items: [{ id: 'R1', title: 'One', status: 'open' }],
              next: '/requests?page=2',
            }
          : {
              status: 200,
              items: [{ id: 'R2', title: 'Two', status: 'open' }],
              next: null,
            };
      };

      await exportOpenRequests({ getPage, outputPath });
      assert.deepEqual(existedDuringFetch, [false, false]);
      assert.equal(await readFile(outputPath, 'utf8'), 'id,title\nR1,One\nR2,Two\n');
    });
  });
});
