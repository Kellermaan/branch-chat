import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateCommitMessage } from './validate-commit-msg.mjs';

const validMessage = `feat(api): add authenticated thread route

Why:
- Thread access must be scoped to the signed-in account.

What:
- Add the route, request validation, and cross-account tests.

Behavior:
- A signed-in user can read only their own thread.

Validation:
- \`pnpm --filter @branch-chat/server test\`: passed

Risks:
- Low risk. The route is additive.

Refs:
- PRD FR-9.4, AC-26
`;

describe('validateCommitMessage', () => {
  it('accepts a scoped subject with real newlines and complete sections', () => {
    assert.deepEqual(validateCommitMessage(validMessage), []);
  });

  it('accepts inline section content used by the AGENTS example', () => {
    const message = `fix(api): reject stale thread writes

Why: Stale writes must not overwrite newer data.
What: Check the version in the update query.
Validation: \`pnpm test\`: passed
Refs: PRD FR-4, AC-12
`;
    assert.deepEqual(validateCommitMessage(message), []);
  });

  it('rejects literal newline escape sequences', () => {
    const message = validMessage.replace(/\n/g, '\\n');
    assert.match(validateCommitMessage(message).join('\n'), /literal "\\n"/);
  });

  it('allows literal newline text when it is part of an explanation', () => {
    const message = validMessage.replace(
      '- Add the route, request validation, and cross-account tests.',
      '- Add validation that rejects a literal `\\n` sequence in malformed messages.'
    );
    assert.deepEqual(validateCommitMessage(message), []);
  });

  it('rejects non-English characters in commit messages', () => {
    const message = validMessage.replace(
      '- Add the route, request validation, and cross-account tests.',
      '- Add the route and tests.'
    );
    assert.match(
      validateCommitMessage(`${message}\nChinese: 测试`).join('\n'),
      /English ASCII characters only/
    );
  });

  it('requires a scope and a supported type', () => {
    const noScope = `feat: add thread route

Why: Needed by the workspace.
What: Add the route.
Validation: passed
`;
    assert.match(validateCommitMessage(noScope).join('\n'), /<type>\(<scope>\)/);

    const badType = validMessage.replace('feat(api)', 'change(api)');
    assert.match(validateCommitMessage(badType).join('\n'), /Unsupported commit type/);
  });

  it('rejects a missing blank line and empty required sections', () => {
    const message = `feat(api): add thread route
Why:
What: Add the route.
`;
    const errors = validateCommitMessage(message).join('\n');
    assert.match(errors, /separated by a blank line/);
    assert.match(errors, /missing "Validation:"/);
    assert.match(errors, /"Why:" must not be empty/);
  });

  it('rejects sections outside the documented order', () => {
    const message = `feat(api): add thread route

Why:
- Needed by the workspace.

Validation:
- passed

What:
- Add the route.
`;
    assert.match(validateCommitMessage(message).join('\n'), /sections must follow this order/);
  });
});
