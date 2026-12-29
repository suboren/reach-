import { createHash } from 'node:crypto';
import { MAX_BACKUP_BYTES, BackupError, parseBackup } from '../../../../lib/backup.ts';
import { rpc } from '../../../../lib/db.ts';
import { badRequest, readLimited, route } from '../../../../lib/http.ts';

export const maxDuration = 60;
// 檔案在瀏覽器先壓縮再上傳（主機單次上傳上限 4.5 MB）；解開後仍限制 5 MB。這一步不連 GitHub，也不動現有資料。
export const POST = route({ limit: 'import' }, async ({ req, uid }) => {
  const type = req.headers.get('content-type')?.split(';')[0];
  if (type !== 'application/json' && type !== 'application/gzip') throw badRequest('只收 JSON 備份檔');
  let bytes = await readLimited(req.body, MAX_BACKUP_BYTES);
  if (type === 'application/gzip') {
    try {
      bytes = await readLimited(new Response(Buffer.from(bytes)).body!.pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>), MAX_BACKUP_BYTES);
    } catch (e) { if (e instanceof TypeError || (e as { code?: string }).code?.startsWith?.('Z_')) throw badRequest('檔案損壞，無法解開'); throw e; }
  }
  let parsed: ReturnType<typeof parseBackup>;
  try { parsed = parseBackup(new TextDecoder().decode(bytes)); } catch (e) { throw e instanceof BackupError ? badRequest(e.message) : e; }
  const { preview, items } = parsed;
  return rpc('rp_import_preview', { p_owner: uid, p_hash: createHash('sha256').update(bytes).digest('hex'), p_version: preview.schemaVersion,
    p_exported: preview.exportedAt, p_preview: preview, p_items: items });
});
