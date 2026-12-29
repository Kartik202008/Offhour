import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { isSafeImageUrl } from '@offhour/shared';

describe('admin product image manager URL safety & UI wiring', () => {
  it('accepts safe https URLs and relative site image paths', () => {
    assert.equal(isSafeImageUrl('/images/cutouts/oxford-shirt.png'), true);
    assert.equal(isSafeImageUrl('/images/editorial/oxford-shirt.png'), true);
    assert.equal(isSafeImageUrl('https://cdn.example.com/garment.jpg?w=800'), true);
  });

  it('rejects unsafe protocols, protocol-relative URLs, credentials, and traversal paths', () => {
    assert.equal(isSafeImageUrl('javascript:alert(1)'), false);
    assert.equal(isSafeImageUrl('data:image/svg+xml,<svg/>'), false);
    assert.equal(isSafeImageUrl('http://example.com/a.jpg'), false);
    assert.equal(isSafeImageUrl('//evil.example.com/a.jpg'), false);
    assert.equal(isSafeImageUrl('/images/../secret'), false);
    assert.equal(isSafeImageUrl('https://user:pass@cdn.example.com/a.jpg'), false);
    assert.equal(isSafeImageUrl(''), false);
    assert.equal(isSafeImageUrl('/images/a\\b.png'), false);
  });

  it('wires AdminProductImagesSection into AdminCatalogPanel without paid upload SDKs or token storage', () => {
    const sectionSrc = fs.readFileSync(
      path.join(__dirname, '../components/AdminConsole/AdminProductImagesSection.tsx'),
      'utf8'
    );
    const catalogSrc = fs.readFileSync(
      path.join(__dirname, '../components/AdminConsole/AdminCatalogPanel.tsx'),
      'utf8'
    );
    assert.ok(catalogSrc.includes('<AdminProductImagesSection'));
    assert.ok(sectionSrc.includes('isSafeImageUrl'));
    assert.ok(sectionSrc.includes('Set Primary'));
    assert.ok(sectionSrc.includes('Move image up'));
    assert.ok(sectionSrc.includes('Move image down'));
    assert.ok(sectionSrc.includes('Remove'));
    assert.equal(sectionSrc.includes('localStorage'), false);
    assert.equal(sectionSrc.includes('sessionStorage'), false);
    assert.equal(sectionSrc.includes('cloudinary'), false);
    assert.equal(sectionSrc.includes('s3.'), false);
  });
});
