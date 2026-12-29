import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildAdminCustomersQuery,
  formatAccountStatus,
  formatAuthProviders,
} from './admin-customers';

describe('admin customer directory helpers & guards', () => {
  it('sanitizes pagination, search, and verification filters safely', () => {
    assert.deepEqual(buildAdminCustomersQuery({ page: 0, pageSize: 500, search: '  arya  ', verified: 'true' }), {
      page: 1,
      pageSize: 100,
      search: 'arya',
      verified: 'true',
    });
    assert.deepEqual(buildAdminCustomersQuery({ page: 2, pageSize: 10, search: '   ' }), {
      page: 2,
      pageSize: 10,
    });
  });

  it('formats account verification status and auth provider labels', () => {
    assert.equal(formatAccountStatus(true), 'Verified');
    assert.equal(formatAccountStatus(false), 'Unverified');
    assert.equal(formatAuthProviders([]), '—');
    assert.equal(formatAuthProviders(['credential', 'google']), 'Email & Password, Google');
  });

  it('keeps AdminCustomersPanel read-only with no token storage or role-escalation controls', () => {
    const panelSrc = fs.readFileSync(
      path.join(__dirname, '../components/AdminConsole/AdminCustomersPanel.tsx'),
      'utf8'
    );
    const consoleSrc = fs.readFileSync(
      path.join(__dirname, '../components/AdminConsole/AdminConsole.tsx'),
      'utf8'
    );
    assert.equal(panelSrc.includes('localStorage'), false);
    assert.equal(panelSrc.includes('sessionStorage'), false);
    assert.equal(panelSrc.includes('passwordHash'), false);
    assert.equal(panelSrc.includes('Promote'), false);
    assert.equal(panelSrc.includes('setRole'), false);
    assert.ok(panelSrc.includes('aria-busy="true"'));
    assert.ok(panelSrc.includes('role="alert"'));
    assert.ok(consoleSrc.includes("'customers', 'Customers'"));
    assert.ok(consoleSrc.includes('<AdminCustomersPanel />'));
  });
});
