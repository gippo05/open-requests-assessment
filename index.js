import { rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchPage } from './mock-api.js';

export const CSV_COLUMNS = ['id', 'title'];
export const DEFAULT_OUTPUT_PATH = 'open_requests.csv';
export const INITIAL_PATH = '/requests';

function validatePageResponse(response, requestPath) {
  if (!response || response.status !== 200) {
    const status = response?.status ?? 'unknown';
    throw new Error(`API request failed for ${requestPath} with status ${status}`);
  }

  if (!Array.isArray(response.items)) {
    throw new Error(`API response for ${requestPath} did not include an items array`);
  }
}

function addOpenRecords(openById, items) {
  for (const record of items) {
    if (!record || record.status !== 'open' || openById.has(record.id)) {
      continue;
    }

    openById.set(record.id, {
      id: record.id,
      title: record.title,
    });
  }
}

export async function collectOpenRequests(
  getPage = fetchPage,
  startPath = INITIAL_PATH,
) {
  const openById = new Map();
  let currentPath = startPath;

  while (currentPath !== null) {
    const response = await getPage(currentPath);
    validatePageResponse(response, currentPath);
    addOpenRecords(openById, response.items);
    currentPath = response.next ?? null;
  }

  return Array.from(openById.values());
}

export function escapeCsvField(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function serializeCsv(records) {
  const header = CSV_COLUMNS.join(',');
  const rows = records.map((record) =>
    CSV_COLUMNS.map((column) => escapeCsvField(record[column])).join(','),
  );
  return `${[header, ...rows].join('\n')}\n`;
}

export async function exportOpenRequests({
  getPage = fetchPage,
  outputPath = DEFAULT_OUTPUT_PATH,
  startPath = INITIAL_PATH,
} = {}) {
  const records = await collectOpenRequests(getPage, startPath);
  const csv = serializeCsv(records);
  const resolvedPath = path.resolve(outputPath);
  const tempPath = `${resolvedPath}.${process.pid}.${Date.now()}.tmp`;

  try {
    await writeFile(tempPath, csv, 'utf8');
    await rename(tempPath, resolvedPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }

  return { count: records.length, outputPath };
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  const failPage2 = args.includes('--fail-page2');
  const positional = args.filter((arg) => arg !== '--fail-page2');
  return {
    outputPath: positional[0] || DEFAULT_OUTPUT_PATH,
    failPage2,
  };
}

async function runCli(argv = process.argv) {
  const { outputPath, failPage2 } = parseCliArgs(argv);
  const getPage = (requestPath) => fetchPage(requestPath, { failPage2 });
  const result = await exportOpenRequests({ getPage, outputPath });
  console.log(`Exported ${result.count} open requests to ${result.outputPath}`);
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runCli().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
