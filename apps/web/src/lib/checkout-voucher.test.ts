import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getForfeitedVoucherAmount } from './checkout-voucher';

const webRoot = path.resolve(import.meta.dirname, '../..');

describe('Zero-total voucher excess balance disclosure', () => {
  it('returns 0 when no voucher is applied', () => {
    assert.equal(getForfeitedVoucherAmount(null, 10000), 0);
    assert.equal(getForfeitedVoucherAmount(undefined, 10000), 0);
    assert.equal(getForfeitedVoucherAmount(0, 10000), 0);
  });

  it('returns 0 when voucher is less than or equal to subtotal', () => {
    assert.equal(getForfeitedVoucherAmount(700, 10000), 0);
    assert.equal(getForfeitedVoucherAmount(10000, 10000), 0);
  });

  it('returns exact forfeited balance when voucher exceeds subtotal', () => {
    assert.equal(getForfeitedVoucherAmount(1400, 700), 700);
    assert.equal(getForfeitedVoucherAmount(2500, 1000), 1500);
  });

  it('renders forfeiture disclosure conditionally BEFORE the order placement button in CheckoutView', () => {
    const src = fs.readFileSync(
      path.join(webRoot, 'src/components/CheckoutView/CheckoutView.tsx'),
      'utf8'
    );
    const guardIdx = src.indexOf('{forfeitedVoucherPaise > 0 && (');
    const buttonIdx = src.indexOf('onClick={() => void handlePlaceOrder()}');
    assert.ok(guardIdx !== -1, 'Expected conditional forfeitedVoucherPaise disclosure');
    assert.ok(buttonIdx !== -1, 'Expected order placement button');
    assert.ok(guardIdx < buttonIdx, 'Disclosure must appear before order placement button');
    assert.ok(src.includes('will be forfeited'));
    assert.ok(src.includes('cannot be carried forward'));
    assert.ok(src.includes('getForfeitedVoucherAmount(appliedVoucher?.amount, totalAmount)'));
  });
});
