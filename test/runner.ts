// Runs test/suite.ts inside a separate, isolated VS Code instance (own
// user-data and extensions dirs), so the everyday VS Code window is untouched.
// Usage: npm test -- <walkthrough dir>  (builds the extension and the suite first)
// Results: <walkthrough dir>/.test-results.json
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CODE = '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const extension = path.resolve(__dirname, '..');
if (!process.argv[2]) {
  console.error('usage: npm test -- <walkthrough dir>');
  process.exit(2);
}
const dir = path.resolve(process.argv[2]);
const sandbox = path.join(os.tmpdir(), 'pr-walkthrough-test');
fs.rmSync(path.join(sandbox, 'request.json'), { force: true });

const child = spawn(
  CODE,
  [
    dir,
    `--extensionDevelopmentPath=${extension}`,
    `--extensionTestsPath=${path.join(extension, 'dist', 'suite.js')}`,
    `--user-data-dir=${path.join(sandbox, 'user-data')}`,
    `--extensions-dir=${path.join(sandbox, 'extensions')}`,
    '--disable-extensions',
    '--new-window',
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-workspace-trust',
    '--disable-updates',
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: undefined,
      WALKTHROUGH_DIR: dir,
      PR_WALKTHROUGH_REQUEST_FILE: path.join(sandbox, 'request.json'),
    },
  },
);
child.on('exit', (code) => process.exit(code ?? 1));
