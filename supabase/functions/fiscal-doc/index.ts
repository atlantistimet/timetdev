// Documento fiscale del venditore (tabella `fiscal_documents`, migrazione 0050): fattura, ricevuta o documento commerciale
// che il venditore prepara con i suoi strumenti e carica qui in PDF o JPG. Il cliente lo trova nella sua prenotazione.
// Solo il venditore del documento. Corpo: { action, document_id, ext?, path? }
//  - upload_url  { ext: 'pdf' | 'jpg' } → { path, token }: indirizzo firmato per caricare il file nel bucket privato
//                `fiscal-docs` (`<id documento>/<uuid>.<ext>`, massimo 10 MB). Si può anche sostituire un file già caricato.
//  - upload_done { path }               → { status: 'rilasciato' }: controlla che il file ci sia e segna il documento.
// (Fase 2: collegamento a un sistema di fatturazione elettronica al posto del caricamento.)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/http.ts';

const BUCKET = 'fiscal-docs';
const EXT = ['pdf', 'jpg'] as const;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'unauthorized' }, 401);
  const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401);

  const body = (await req.json().catch(() => ({}))) as { action?: string; document_id?: string; ext?: string; path?: string };
  if (!body.document_id || !['upload_url', 'upload_done'].includes(body.action ?? '')) return json({ error: 'bad_request' }, 400);

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: doc } = await admin.from('fiscal_documents').select('id, seller_id, status').eq('id', body.document_id).maybeSingle();
  if (!doc || doc.seller_id !== userData.user.id) return json({ error: 'not_found' }, 404);
  if (doc.status === 'annullato') return json({ error: 'document_cancelled' }, 409);

  try {
    if (body.action === 'upload_url') {
      const ext = (EXT as readonly string[]).includes(body.ext ?? '') ? body.ext : null;
      if (!ext) return json({ error: 'bad_request' }, 400);
      const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(`${doc.id}/${crypto.randomUUID()}.${ext}`);
      if (error || !data) throw error ?? new Error('upload_url');
      return json({ path: data.path, token: data.token });
    }

    // upload_done
    const path = body.path ?? '';
    const [folder, file, extra] = path.split('/');
    if (folder !== doc.id || extra !== undefined || !/^[0-9a-f-]{36}\.(pdf|jpg)$/.test(file ?? '')) return json({ error: 'bad_request' }, 400);
    const { data: list } = await admin.storage.from(BUCKET).list(doc.id, { search: file });
    if (!list?.some((o) => o.name === file)) return json({ error: 'file_missing' }, 409);
    const { error } = await admin.from('fiscal_documents')
      .update({ file_path: path, status: 'rilasciato', released_at: new Date().toISOString() })
      .eq('id', doc.id);
    if (error) throw error;
    return json({ status: 'rilasciato' });
  } catch (error) {
    console.error('fiscal-doc', body.action, error);
    return json({ error: 'server_error' }, 500);
  }
});
