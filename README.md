# Open Requests

This project exports open request records from a local mock API to a CSV file.

## Requirements

- Node.js with ECMAScript modules and the native test runner (`node --test`).
- npm.
- Git.

## Installation

1. Open a terminal in the `open-requests` directory.
2. Verify the Node.js version:

```bash
node -v
```

This project uses native Node.js modules only. Do not install external dependencies.

## Execution

Run the command-line script:

```bash
npm start
```

By default, the script starts at `/requests`, follows `next` until `null`, and writes `open_requests.csv` in the current directory with columns `id,title`.

To write to a custom file path, run:

```bash
node index.js path/to/output.csv
```

To simulate an HTTP 503 failure on `/requests?page=2`, run:

```bash
node index.js --fail-page2
```

The script collects all pages before it writes the CSV file. If any page returns a non-200 status, the script reports the failing path and HTTP status, exits with a nonzero code, and preserves any existing CSV file.

## Testing

Run the native Node.js test runner:

```bash
npm test
```

The regression suite verifies all six business invariants (INV-01 through INV-06), `REG-01` through `REG-12`, default output filename `open_requests.csv`, RFC 4180 CSV escaping, and CLI execution.

## AI usage disclosure

## AI Usage Disclosure

I used ChatGPT (GPT-6.2 Sol) and Ultron with Gemini 4 Neon to plan, implement, and verify the solution. One of my prompts instructed Gemini to implement deterministic regression tests against the original assessment requirements and business invariants. During regression testing, we identified that the initial implementation incorrectly included a status column, used different mock API fixtures, and did not follow the specified pagination contract. I corrected these discrepancies against the original specification and verified the changes through automated regression tests, independent QA using GPT-6.2 Sol, and manual CLI testing.
