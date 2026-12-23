import assert from 'node:assert/strict';
import { validateProductImage, productImagePath, mergeImageUrls } from '../lib/productImages.ts';

assert.equal(validateProductImage({ type: 'image/png', size: 1024 }), null);
assert.match(validateProductImage({ type: 'application/pdf', size: 1024 }), /이미지 파일만/);
assert.match(validateProductImage({ type: 'image/jpeg', size: 11 * 1024 * 1024 }), /10MB/);
assert.match(validateProductImage({ type: 'image/jpeg', size: 0 }), /빈 파일/);

assert.equal(
  productImagePath({ internalCode: 'onchannel:CH5390239', kind: 'thumbnail', mimeType: 'image/webp', now: 123, random: 'ab12' }),
  'onchannel-CH5390239/thumbnail/123-ab12.webp',
);

assert.deepEqual(
  mergeImageUrls({
    thumbnail: 'https://x.test/thumb.jpg',
    details: ['https://x.test/d1.jpg', 'https://x.test/thumb.jpg'],
    extra: ['https://x.test/d2.jpg', 'not-a-url'],
  }),
  ['https://x.test/thumb.jpg', 'https://x.test/d1.jpg', 'https://x.test/d2.jpg'],
);

console.log('productImages tests passed');
