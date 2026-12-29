import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const webRoot = path.resolve(import.meta.dirname, '../..');

describe('Admin operations UI (Inbox, Newsletter, Notifications)', () => {
  it('wires Inbox & Newsletter tabs into owner-gated AdminConsole', () => {
    const consoleSrc = fs.readFileSync(
      path.join(webRoot, 'src/components/AdminConsole/AdminConsole.tsx'),
      'utf8'
    );
    assert.ok(consoleSrc.includes('user?.isAdminAuthorized !== true'));
    assert.ok(consoleSrc.includes('AdminInboxPanel'));
    assert.ok(consoleSrc.includes('AdminNewsletterPanel'));
  });

  it('keeps Inbox and Newsletter panels free of token storage or fake send claims', () => {
    for (const rel of [
      'src/components/AdminConsole/AdminInboxPanel.tsx',
      'src/components/AdminConsole/AdminNewsletterPanel.tsx',
    ]) {
      const src = fs.readFileSync(path.join(webRoot, rel), 'utf8');
      assert.equal(src.includes('localStorage'), false);
      assert.equal(src.includes('sessionStorage'), false);
      assert.equal(src.includes('dangerouslySetInnerHTML'), false);
    }
    const inboxSrc = fs.readFileSync(
      path.join(webRoot, 'src/components/AdminConsole/AdminInboxPanel.tsx'),
      'utf8'
    );
    assert.ok(inboxSrc.includes('mailto:'));
    assert.ok(inboxSrc.includes('Transactional Notification Outbox'));
    assert.ok(inboxSrc.includes('Queue Retry'));

    const newsSrc = fs.readFileSync(
      path.join(webRoot, 'src/components/AdminConsole/AdminNewsletterPanel.tsx'),
      'utf8'
    );
    assert.ok(newsSrc.includes('Export CSV'));
    assert.ok(newsSrc.includes('URL.createObjectURL'));
  });
});
