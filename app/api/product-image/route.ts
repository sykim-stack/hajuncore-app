// 콘텐츠제작방 이미지 업로드. 게이트 쿠키는 proxy가 먼저 확인한다(비로그인 401).
// 파일은 Supabase Storage product-images 버킷에 두고 공개 URL을 돌려준다.
// 쇼핑몰 게시 때 그대로 쓸 수 있게 공개 버킷이다. 업로드는 게이트 뒤에서만 된다.
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  PRODUCT_IMAGE_BUCKET,
  PRODUCT_IMAGE_MAX_BYTES,
  PRODUCT_IMAGE_MIME_EXT,
  productImagePath,
  validateProductImage,
  type ProductImageKind,
} from '@/lib/productImages';

export const maxDuration = 60;

function fail(message: string, status = 400) {
  return Response.json({ _error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request) {
  const admin = getSupabaseAdmin();
  if (!admin) return fail('이미지 저장소가 아직 연결되지 않았어요. (SUPABASE_SERVICE_KEY 확인)', 503);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail('업로드 형식이 올바르지 않아요.');
  }

  const file = form.get('file');
  const kindRaw = String(form.get('kind') || '');
  const internalCode = String(form.get('internal_code') || '').trim();
  if (!(file instanceof File)) return fail('이미지 파일을 선택해 주세요.');
  if (kindRaw !== 'thumbnail' && kindRaw !== 'detail') return fail('이미지 종류가 올바르지 않아요.');
  if (!internalCode) return fail('상품을 먼저 선택해 주세요.');
  const kind = kindRaw as ProductImageKind;

  const invalid = validateProductImage({ type: file.type, size: file.size });
  if (invalid) return fail(invalid);

  // 버킷이 없으면 만든다. 이미 있으면 오류를 무시하고 진행한다.
  const { error: bucketError } = await admin.storage.createBucket(PRODUCT_IMAGE_BUCKET, {
    public: true,
    fileSizeLimit: PRODUCT_IMAGE_MAX_BYTES,
    allowedMimeTypes: Object.keys(PRODUCT_IMAGE_MIME_EXT),
  });
  if (bucketError && !/already exists|duplicate/i.test(bucketError.message)) {
    return fail(`이미지 저장소를 열지 못했어요: ${bucketError.message}`, 503);
  }

  const path = productImagePath({ internalCode, kind, mimeType: file.type });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { error: uploadError } = await admin.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(path, bytes, { contentType: file.type, cacheControl: '31536000', upsert: false });
  if (uploadError) return fail(`이미지 업로드에 실패했어요: ${uploadError.message}`, 503);

  const { data } = admin.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path);
  return Response.json(
    { payload: { url: data.publicUrl, path, kind, internal_code: internalCode } },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
