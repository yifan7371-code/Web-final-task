import { spawn } from 'node:child_process';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const parameters = process.argv.slice(2);
const requireTeam = parameters.includes('--require-team');
const evidenceOption = parameters.indexOf('--evidence-dir');
const stamp = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
  .format(new Date())
  .replace(/[^0-9]/g, '');
const evidenceRoot = resolve(project, '.local/evidence');
const output = resolve(
  project,
  evidenceOption >= 0
    ? parameters[evidenceOption + 1] || ''
    : `.local/evidence/run-${stamp}`,
);
const within = relative(evidenceRoot, output);
if (
  !within ||
  isAbsolute(within) ||
  within.startsWith('..') ||
  resolve(evidenceRoot, within) !== output
) {
  throw new Error('--evidence-dir 必须是 .local/evidence 内的子目录。');
}
await mkdir(dirname(output), { recursive: true });
await mkdir(output);
const environment = { ...process.env };
const pathKey =
  Object.keys(environment).find((key) => key.toLowerCase() === 'path') ||
  'PATH';
environment[pathKey] =
  `${dirname(process.execPath)}${delimiter}${environment[pathKey] || ''}`;
environment.EVIDENCE_DIR = relative(project, output).replaceAll('\\', '/');
environment.E2E_REPORT_PATH = join(output, 'browser-results.json');
environment.REQUIRE_TEAM_FLOWS = requireTeam ? '1' : '0';

const steps = [
  [
    'lint',
    'eslint/bin/eslint.js',
    'src',
    'tests',
    'functions',
    '--max-warnings=0',
  ],
  ['format', 'prettier/bin/prettier.cjs', '--check', '.'],
  ['unit', 'vitest/vitest.mjs', 'run'],
  ['typecheck', 'typescript/bin/tsc', '--noEmit'],
  ['functions', 'typescript/bin/tsc', '-p', 'tsconfig.functions.json'],
  ['build', 'vite/bin/vite.js', 'build'],
  ['browser', '@playwright/test/cli.js', 'test'],
];
const summary = {
  startedAt: new Date().toISOString(),
  timezone: 'Asia/Shanghai',
  requireTeam,
  node: process.version,
  author: requireTeam ? '团队集成验证' : '徐楠',
  evidenceDirectory: environment.EVIDENCE_DIR,
  checks: [],
  status: 'running',
  readyForTeamAcceptance: false,
};

async function run(step) {
  const [name, executable, ...args] = step;
  const command = [
    process.execPath,
    join(project, 'node_modules', executable),
    ...args,
  ];
  const startedAt = new Date().toISOString();
  process.stdout.write(`\n开始 ${name}\n`);
  let outputText = '';
  const exitCode = await new Promise((resolveCode) => {
    const child = spawn(command[0], command.slice(1), {
      cwd: project,
      env: environment,
      windowsHide: true,
    });
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (chunk) => {
        outputText += chunk.toString();
        process.stdout.write(chunk);
      });
    child.on('error', (error) => {
      outputText += error.message;
    });
    child.on('close', (code) => resolveCode(code ?? 1));
  });
  await writeFile(join(output, `${name}.txt`), outputText);
  summary.checks.push({
    name,
    command,
    startedAt,
    finishedAt: new Date().toISOString(),
    exitCode,
  });
  return exitCode;
}

let failed = false;
for (const step of steps) {
  if ((await run(step)) !== 0) {
    failed = true;
    break;
  }
}
try {
  const report = JSON.parse(
    await readFile(environment.E2E_REPORT_PATH, 'utf8'),
  );
  summary.browser = report.stats;
} catch {
  summary.browser = null;
}
const skipped = summary.browser?.skipped || 0;
const complete =
  summary.browser &&
  summary.browser.expected > 0 &&
  summary.browser.unexpected === 0 &&
  summary.browser.flaky === 0 &&
  skipped === 0;
if (requireTeam && !complete) failed = true;
summary.status = failed ? 'failed' : skipped > 0 ? 'partial' : 'passed';
summary.readyForTeamAcceptance = !failed && !!complete;
summary.finishedAt = new Date().toISOString();
await writeFile(
  join(output, 'verification-summary.json'),
  JSON.stringify(summary, null, 2),
);
const traceFile = join(
  project,
  '.local',
  requireTeam ? '团队验证.md' : '徐楠工作留痕.md',
);
const timestamp = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'short',
  timeStyle: 'medium',
  hourCycle: 'h23',
}).format(new Date());
const checkDetails = summary.checks
  .map(({ name, exitCode }) => `- ${name}：退出码 ${exitCode}`)
  .join('\n');
await appendFile(
  traceFile,
  `\n## ${timestamp} 验证\n\n${checkDetails}\n\n结果：${summary.status}；浏览器通过 ${summary.browser?.expected || 0} 项、待联调 ${skipped} 项、失败 ${summary.browser?.unexpected || 0} 项。\n\n原始结果：${environment.EVIDENCE_DIR}。\n`,
);
process.stdout.write(
  `\n结果：${summary.status}；浏览器待联调 ${skipped} 项。证据：${environment.EVIDENCE_DIR}\n`,
);
process.exitCode = failed ? 1 : 0;
