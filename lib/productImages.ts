// 콘텐츠제작방 상품 이미지 규칙. 업로드 API와 화면이 같은 기준을 쓴다.

export type ProductImageKind = 'thumbnail' | 'detail';

export const PRODUCT_IMAGE_BUCKET = 'product-images';
export const PRODUCT_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const PRODUCT_IMAGE_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

export function validateProductImage(input: { type: string; size: number }): string | null {
  if (!PRODUCT_IMAGE_MIME_EXT[input.type]) return '이미지 파일만 올릴 수 있어요. (JPG, PNG, WebP, GIF, AVIF)';
  if (!Number.isFinite(input.size) || input.size <= 0) return '빈 파일이에요.';
  if (input.size > PRODUCT_IMAGE_MAX_BYTES) return '이미지는 10MB 이하만 올릴 수 있어요.';
  return null;
}

export function productImagePath(input: {
  internalCode: string;
  kind: ProductImageKind;
  mimeType: string;
  now?: number;
  random?: string;
}): string {
  const ext = PRODUCT_IMAGE_MIME_EXT[input.mimeType] || 'jpg';
  const code = input.internalCode.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'product';
  const stamp = input.now ?? Date.now();
  const rand = (input.random || Math.random().toString(36).slice(2, 10)).replace(/[^a-zA-Z0-9]/g, '');
  return `${code}/${input.kind}/${stamp}-${rand}.${ext}`;
}

/** 썸네일 1장 + 상세 여러 장 + URL 입력분을 게시용 image_urls 하나로 합친다. 중복 제거, 순서 유지. */
export function mergeImageUrls(input: {
  thumbnail?: string | null;
  details?: string[];
  extra?: string[];
}): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const url of [input.thumbnail || '', ...(input.details || []), ...(input.extra || [])]) {
    const value = url.trim();
    if (!/^https?:\/\//i.test(value) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}
