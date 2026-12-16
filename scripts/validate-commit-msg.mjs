import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ALLOWED_TYPES = new Set([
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

const REQUIRED_SECTIONS = ['Why:', 'What:', 'Validation:'];
const SECTION_ORDER = ['Why:', 'What:', 'Behavior:', 'Validation:', 'Risks:', 'Refs:'];

function parseSections(lines) {
  const sections = new Map();
  let current = null;

  for (const line of lines) {
    const match = /^([A-Z][A-Za-z ]+):(?:[ \t]+(.*))?$/.exec(line);
    if (match) {
      current = `${match[1]}:`;
      sections.set(current, [match[2] ?? '']);
      continue;
    }
    if (current) {
      sections.get(current).push(line);
    }
  }

  for (const [name, content] of sections) {
    sections.set(name, content.join('\n').trim());
  }
  return sections;
}

function hasNonAscii(message) {
  for (const char of message) {
    const code = char.codePointAt(0);
    if (code === 9 || code === 10) {
      continue;
    }
    if (code < 32 || code > 126) {
      return true;
    }
  }
  return false;
}

export function validateCommitMessage(rawMessage) {
  const message = rawMessage.replace(/\r\n/g, '\n').trim();
  const lines = message.split('\n');
  const subject = lines[0] ?? '';
  const errors = [];

  if (subject.startsWith('Merge ')) {
    return [];
  }

  if (hasNonAscii(message)) {
    errors.push('Commit message must use English ASCII characters only.');
  }

  if (lines.length < 2 || lines[1] !== '') {
    errors.push('Subject and body must be separated by a blank line.');
  }

  const subjectMatch = /^([a-z]+)\(([a-z0-9-]+)\): (.+)$/.exec(subject);
  if (!subjectMatch) {
    errors.push('Subject must match "<type>(<scope>): <summary>".');
  } else {
    const [, type, , summary] = subjectMatch;
    if (!ALLOWED_TYPES.has(type)) {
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

  if (/(?:Why|What|Behavior|Validation|Risks|Refs):\\n/.test(message)) {
    errors.push('Commit body contains literal "\\n" sequences after section headings. Use real newlines.');
  }

  const bodyLines = lines.slice(1);
  const sections = parseSections(bodyLines);

  for (const required of REQUIRED_SECTIONS) {
    if (!sections.has(required)) {
      errors.push(`Commit body is missing "${required}" section.`);
    }
  }

  for (const [name, content] of sections) {
    if (!SECTION_ORDER.includes(name)) {
      errors.push(`Unsupported commit body section: "${name}".`);
      continue;
    }
    if (!content) {
      errors.push(`Commit body section "${name}" must not be empty.`);
    }
  }

  const presentOrder = SECTION_ORDER.filter((name) => sections.has(name));
  const actualOrder = bodyLines
    .map((line) => /^([A-Z][A-Za-z ]+):/.exec(line)?.[0])
    .filter((name) => name && SECTION_ORDER.includes(name));
  if (presentOrder.join('\n') !== actualOrder.join('\n')) {
    errors.push(`Commit body sections must follow this order: ${SECTION_ORDER.join(' ')}`);
  }

  return errors;
}

function main() {
  const file = process.argv[2];

  if (!file) {
    console.error('Usage: node scripts/validate-commit-msg.mjs <commit-message-file>');
    process.exit(1);
  }

  const errors = validateCommitMessage(readFileSync(file, 'utf8'));
  if (errors.length > 0) {
    console.error('Invalid commit message:\n');
    for (const error of errors) {
      console.error(`- ${error}`);
    }
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
