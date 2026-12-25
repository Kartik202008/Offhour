import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  EMPTY_ADDRESS_FORM,
  toCreateAddressPayload,
  validateAddressForm,
  validateProfileName,
} from './account-validation';

const VALID_IN_ADDRESS = {
  ...EMPTY_ADDRESS_FORM,
  label: 'Home',
  recipientName: 'Aria Mehta',
  phone: '+91 98765 43210',
  line1: '14 Pali Hill',
  line2: 'Bandra West',
  city: 'Mumbai',
  state: 'Maharashtra',
  postalCode: '400050',
  country: 'IN',
  isDefault: true,
};

describe('account & address validation helpers', () => {
  it('validates profile name boundaries', () => {
    assert.ok(validateProfileName(''));
    assert.ok(validateProfileName('   '));
    assert.ok(validateProfileName('a'.repeat(121)));
    assert.equal(validateProfileName('Aria Mehta'), null);
  });

  it('accepts valid Indian and international phone and postal code formats', () => {
    assert.equal(validateAddressForm(VALID_IN_ADDRESS), null);

    // US address
    assert.equal(
      validateAddressForm({
        ...VALID_IN_ADDRESS,
        phone: '+1 (212) 555-0199',
        postalCode: '10001',
        country: 'US',
      }),
      null
    );

    // UK address
    assert.equal(
      validateAddressForm({
        ...VALID_IN_ADDRESS,
        phone: '+44 20 7946 0958',
        postalCode: 'SW1A 1AA',
        country: 'GB',
      }),
      null
    );
  });

  it('rejects invalid Indian PIN codes, invalid country codes, and invalid phone numbers', () => {
    assert.ok(validateAddressForm({ ...VALID_IN_ADDRESS, postalCode: '000011' })?.postalCode);
    assert.ok(validateAddressForm({ ...VALID_IN_ADDRESS, postalCode: '40005' })?.postalCode);
    assert.ok(validateAddressForm({ ...VALID_IN_ADDRESS, country: 'IND' })?.country);
    assert.ok(validateAddressForm({ ...VALID_IN_ADDRESS, phone: '123' })?.phone);
    assert.ok(validateAddressForm({ ...VALID_IN_ADDRESS, phone: 'abc-def-ghij' })?.phone);
  });

  it('builds strict API payloads converting empty optional strings to null and uppercasing country', () => {
    const payload = toCreateAddressPayload({
      ...VALID_IN_ADDRESS,
      label: '   ',
      line2: '',
      country: 'in',
    });

    assert.equal(payload.label, null);
    assert.equal(payload.line2, null);
    assert.equal(payload.country, 'IN');
    assert.equal('userId' in payload, false);
  });

  it('guards account profile and address book mutations against synchronous double-submit', () => {
    const componentsDir = path.resolve(import.meta.dirname, '../components');
    const addressBook = fs.readFileSync(
      path.join(componentsDir, 'AddressBookView/AddressBookView.tsx'),
      'utf8'
    );
    const profileView = fs.readFileSync(
      path.join(componentsDir, 'AccountProfileView/AccountProfileView.tsx'),
      'utf8'
    );
    const accountShell = fs.readFileSync(
      path.join(componentsDir, 'AccountShell/AccountShell.tsx'),
      'utf8'
    );

    assert.match(addressBook, /submitInFlightRef\.current/);
    assert.match(addressBook, /actionInFlightRef\.current/);
    assert.match(profileView, /submitInFlightRef\.current/);
    assert.match(accountShell, /signingOutRef\.current/);
  });
});
