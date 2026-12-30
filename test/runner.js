// Runs test/suite.js inside a separate, isolated VS Code instance (own
// user-data and extensions dirs), so the everyday VS Code window is untouched.
// Same launch as @vscode/test-electron, without the dependency (npm install
// may be blocked). Usage: node test/runner.js <walkthrough dir>
// Results: <walkthrough dir>/.test-results.json
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CODE = '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const extension = path.resolve(__dirname, '..');
if (!process.argv[2]) {
  console.error('usage: node test/runner.js <walkthrough dir>');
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
    `--extensionTestsPath=${path.join(__dirname, 'suite.js')}`,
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
