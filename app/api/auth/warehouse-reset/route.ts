// Temporary one-time warehouse reset (2026-12-23). Token-gated; remove after use.
const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY!;
const ENTITY_TYPES = [
  'product_candidate',
  'market_research',
  'product_validation_decision',
  'approved_product',
  'listing_draft',
  'listing_content',
  'listing_published',
  'listing_title_suggestion',
  'product_decision',
  'validation_record',
  'product_recommendation',
];

async function sb(method: string, path: string, body?: unknown) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

async function allMessages() {
  const rows: Array<Record<string, unknown>> = [];
  for (let offset = 0; ; offset += 1000) {
    const { status, data } = await sb('GET', `/rest/v1/hajun_messages?select=id,room_id,metadata&order=created_at.asc&limit=1000&offset=${offset}`);
    if (status !== 200 || !Array.isArray(data)) throw new Error(`messages ${status}`);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}

async function storageObjects(prefix = ''): Promise<string[]> {
  const { status, data } = await sb('POST', '/storage/v1/object/list/product-images', { prefix, limit: 1000, offset: 0 });
  if (status !== 200 || !Array.isArray(data)) return [];
  const out: string[] = [];
  for (const item of data as Array<Record<string, unknown>>) {
    const name = String(item.name || '');
    if (!name) continue;
    const path = prefix ? `${prefix}/${name}` : name;
    if (item.id) out.push(path);
    else out.push(...await storageObjects(path));
  }
  return out;
}

export async function POST(req: Request) {
  const token = process.env.WAREHOUSE_RESET_TOKEN;
  if (!token || req.headers.get('x-reset-token') !== token) {
    return Response.json({ _error: 'unauthorized' }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const mode = body?.mode === 'delete' ? 'delete' : 'count';
  const yards = await sb('GET', '/rest/v1/hajun_yards?select=*');
  const rooms = await sb('GET', '/rest/v1/hajun_rooms?select=*');
  const messages = await allMessages();
  const byEntity: Record<string, number> = {};
  for (const row of messages) {
    const t = String((row.metadata as Record<string, unknown> | null)?.entity_type || '(none)');
    byEntity[t] = (byEntity[t] || 0) + 1;
  }
  const warehouseYardIds = new Set(((yards.data as Array<Record<string, unknown>>) || [])
    .filter((y) => ['product_validation', 'product_listing'].includes(String(y.key)))
    .map((y) => String(y.id)));
  const warehouseRoomIds = new Set(((rooms.data as Array<Record<string, unknown>>) || [])
    .filter((r) => warehouseYardIds.has(String(r.yard_id)))
    .map((r) => String(r.id)));
  const isTarget = (row: Record<string, unknown>) =>
    ENTITY_TYPES.includes(String((row.metadata as Record<string, unknown> | null)?.entity_type || '')) ||
    warehouseRoomIds.has(String(row.room_id));
  const targets = messages.filter(isTarget);
  const objects = await storageObjects();
  const summary = {
    mode,
    yards: yards.data,
    rooms: rooms.data,
    messages_total: messages.length,
    by_entity: byEntity,
    target_messages: targets.length,
    warehouse_rooms: warehouseRoomIds.size,
    storage_objects: objects.length,
  };
  if (mode === 'count') return Response.json(summary);
  let deleted = 0;
  for (let i = 0; i < targets.length; i += 100) {
    const ids = targets.slice(i, i + 100).map((r) => String(r.id));
    const { status, data } = await sb('DELETE', `/rest/v1/hajun_messages?id=in.(${ids.join(',')})`);
    if (status >= 300) return Response.json({ ...summary, _error: `delete ${status}`, detail: data }, { status: 500 });
    deleted += Array.isArray(data) ? data.length : ids.length;
  }
  let deletedObjects = 0;
  if (objects.length) {
    const { status, data } = await sb('DELETE', '/storage/v1/object/product-images', { prefixes: objects });
    if (status < 300) deletedObjects = Array.isArray(data) ? data.length : objects.length;
  }
  const after = await allMessages();
  const remaining = after.filter(isTarget).length;
  return Response.json({ ...summary, deleted_messages: deleted, deleted_objects: deletedObjects, remaining_target_messages: remaining, remaining_storage_objects: (await storageObjects()).length });
}
