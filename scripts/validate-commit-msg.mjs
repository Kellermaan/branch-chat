import { readFileSync } from 'node:fs';

const file = process.argv[2];

if (!file) {
  console.error('Usage: node scripts/validate-commit-msg.mjs <commit-message-file>');
  process.exit(1);
}

const message = readFileSync(file, 'utf8').trim();
const lines = message.split(/\r?\n/);
const subject = lines[0] ?? '';
const body = lines.slice(1).join('\n');
const errors = [];

const allowedTypes = new Set([
  'feat',
  'fix',
  'refactor',
  'test',
  'docs',
  'chore',
  'build',
  'ci',
  'perf',
  'security'
]);

const subjectMatch = /^([a-z]+)(?:\(([a-z0-9-]+)\))?: (.+)$/.exec(subject);

if (subject.startsWith('Merge ')) {
  process.exit(0);
}

if (!subjectMatch) {
  errors.push('Subject must match "<type>(<scope>): <summary>" or "<type>: <summary>".');
} else {
  const [, type, , summary] = subjectMatch;
  if (!allowedTypes.has(type)) {
    errors.push(`Unsupported commit type: ${type}`);
  }
  if (summary.length > 72) {
    errors.push('Summary must be 72 characters or fewer.');
  }
  if (summary.endsWith('.')) {
    errors.push('Summary must not end with a period.');
  }
  if (/\b(WIP|update|changes|misc|fix bug)\b/i.test(summary)) {
    errors.push('Summary is too vague. Describe the concrete change.');
  }
}

if (message.includes('\\n')) {
  errors.push('Commit body contains literal "\\n" sequences. Use real newlines.');
}

for (const required of ['Why:', 'What:', 'Validation:']) {
  if (!new RegExp(`^${required}`, 'm').test(body)) {
    errors.push(`Commit body is missing "${required}" section.`);
  }
}

if (errors.length > 0) {
  console.error('Invalid commit message:\n');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}
