// Documenti fiscali del venditore (tabella `fiscal_documents`, migrazione 0050). Solo il venditore del documento.
// Corpo: { action, document_id, path? }
//  - upload_url  → { path, token }: indirizzo firmato per caricare il PDF nel bucket privato `fiscal-docs`
//                  (`<id documento>/<uuid>.pdf`, solo PDF, massimo 10 MB). Poi `upload_done`.
//  - upload_done → { status: 'rilasciato' }: controlla che il file ci sia e segna il documento come rilasciato.
//  - declare     → { status: 'dichiarato' }: «L'ho già inviato» (per chi usa il proprio gestionale).
//  - receipt     → { url, number }: solo per chi vende come privato. Prepara la ricevuta (o il modello di rettifica
//                  per una nota di credito) con i dati della transazione e restituisce un link per scaricarla (10 minuti).
//                  Non cambia lo stato: il venditore la controlla, la firma e poi la carica o dichiara di averla inviata.
// Il cliente scarica il documento rilasciato direttamente dal bucket (lo legge solo chi è nel documento).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/http.ts';
import { buildReceiptPdf } from '../_shared/receipt.ts';

type Doc = {
  id: string; kind: 'documento' | 'nota_credito'; parent_id: string | null; subject_type: 'booking' | 'package' | 'call' | 'tip';
  subject_id: string; seller_id: string; client_id: string; doc_type: string; withholding_cents: number; total_cents: number;
  status: string; number: string | null; created_at: string;
};
const DOC_COLUMNS = 'id, kind, parent_id, subject_type, subject_id, seller_id, client_id, doc_type, withholding_cents, total_cents, status, number, created_at';
const BUCKET = 'fiscal-docs';

const day = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(new Date(iso));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'unauthorized' }, 401);
  const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401);
  const user = userData.user;

  const body = (await req.json().catch(() => ({}))) as { action?: string; document_id?: string; path?: string };
  if (!body.document_id || !['upload_url', 'upload_done', 'declare', 'receipt'].includes(body.action ?? '')) return json({ error: 'bad_request' }, 400);

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: found } = await admin.from('fiscal_documents').select(DOC_COLUMNS).eq('id', body.document_id).maybeSingle();
  const doc = found as Doc | null;
  if (!doc || doc.seller_id !== user.id) return json({ error: 'not_found' }, 404);
  if (doc.status === 'annullato') return json({ error: 'document_cancelled' }, 409);
  const open = doc.status === 'atteso' || doc.status === 'in_ritardo';

  try {
    if (body.action === 'upload_url') {
      // si può anche sostituire un documento già caricato (per esempio un PDF sbagliato)
      const path = `${doc.id}/${crypto.randomUUID()}.pdf`;
      const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
      if (error || !data) throw error ?? new Error('upload_url');
      return json({ path: data.path, token: data.token });
    }

    if (body.action === 'upload_done') {
      const path = body.path ?? '';
      const [folder, file] = path.split('/');
      if (folder !== doc.id || !file || !/^[0-9a-f-]{36}\.pdf$/.test(file)) return json({ error: 'bad_request' }, 400);
      const { data: list } = await admin.storage.from(BUCKET).list(doc.id, { search: file });
      if (!list?.some((o) => o.name === file)) return json({ error: 'file_missing' }, 409);
      const now = new Date().toISOString();
      const { error } = await admin.from('fiscal_documents')
        .update({ file_path: path, status: 'rilasciato', released_at: now })
        .eq('id', doc.id);
      if (error) throw error;
      return json({ status: 'rilasciato' });
    }

    if (body.action === 'declare') {
      if (!open) return json({ error: 'already_done' }, 409);
      const { error } = await admin.from('fiscal_documents')
        .update({ status: 'dichiarato', declared_at: new Date().toISOString() })
        .eq('id', doc.id).in('status', ['atteso', 'in_ritardo']);
      if (error) throw error;
      return json({ status: 'dichiarato' });
    }

    // receipt
    if (doc.doc_type !== 'ricevuta_occasionale') return json({ error: 'not_occasional' }, 409);
    const [{ data: tax }, { data: sellerProfile }, { data: clientProfile }, { data: clientAuth }] = await Promise.all([
      admin.from('seller_tax_info').select('first_name, last_name, tax_code, address_line1, address_city, address_postal_code, address_province').eq('seller_id', doc.seller_id).maybeSingle(),
      admin.from('profiles').select('full_name').eq('id', doc.seller_id).single(),
      admin.from('profiles').select('full_name').eq('id', doc.client_id).single(),
      admin.auth.admin.getUserById(doc.client_id),
    ]);
    if (!tax?.tax_code) return json({ error: 'tax_info_missing' }, 409);

    let number = doc.number;
    if (!number) {
      const year = Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'Europe/Rome' }).format(new Date()));
      const { data: n, error } = await admin.rpc('next_receipt_number', { p_seller: doc.seller_id, p_year: year });
      if (error || !n) throw error ?? new Error('numero');
      number = `${n}/${year}`;
      // se due richieste arrivano insieme, vince la prima: l'altra rilegge il numero già assegnato
      await admin.from('fiscal_documents').update({ number }).eq('id', doc.id).is('number', null);
      const { data: again } = await admin.from('fiscal_documents').select('number').eq('id', doc.id).single();
      number = again?.number ?? number;
    }

    let credit: { originalNumber: string | null; originalDate: Date } | null = null;
    if (doc.kind === 'nota_credito' && doc.parent_id) {
      const { data: parent } = await admin.from('fiscal_documents').select('number, created_at').eq('id', doc.parent_id).single();
      credit = { originalNumber: parent?.number ?? null, originalDate: new Date(parent?.created_at ?? doc.created_at) };
    }

    const { description, clientAddress } = await describe(admin, doc);
    const sellerName = [tax.first_name, tax.last_name].filter(Boolean).join(' ') || sellerProfile?.full_name || '';
    const address = [tax.address_line1, [tax.address_postal_code, tax.address_city].filter(Boolean).join(' '), tax.address_province ? `(${tax.address_province})` : '']
      .filter(Boolean).join(', ').replace(', (', ' (');
    const pdf = await buildReceiptPdf({
      number: number!,
      issuedOn: new Date(),
      credit,
      seller: { name: sellerName, taxCode: tax.tax_code, address },
      client: { name: clientProfile?.full_name ?? '', address: clientAddress, email: clientAuth?.user?.email ?? null },
      description,
      amountCents: doc.total_cents,
      withholdingCents: doc.withholding_cents,
    });
    const path = `${doc.id}/ricevuta-${number!.replace('/', '-')}.pdf`;
    const { error: upError } = await admin.storage.from(BUCKET).upload(path, pdf, { contentType: 'application/pdf', upsert: true });
    if (upError) throw upError;
    const { data: signed, error: signError } = await admin.storage.from(BUCKET).createSignedUrl(path, 600, { download: `ricevuta-${number!.replace('/', '-')}.pdf` });
    if (signError || !signed) throw signError ?? new Error('signed');
    return json({ url: signed.signedUrl, number });
  } catch (error) {
    console.error('fiscal-doc', body.action, error);
    return json({ error: 'server_error' }, 500);
  }
});

type Admin = ReturnType<typeof createClient>;

/** Cosa si paga, come si scrive sulla ricevuta, e l'indirizzo del cliente se l'ha dato (sessione a domicilio). */
async function describe(admin: Admin, doc: Doc): Promise<{ description: string; clientAddress: string | null }> {
  const minutes = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000);
  if (doc.subject_type === 'booking') {
    const { data: b } = await admin.from('bookings').select('service_title, starts_at, ends_at, client_address').eq('id', doc.subject_id).single();
    return { description: `«${b?.service_title ?? ''}» del ${day(b!.starts_at)}, ${minutes(b!.starts_at, b!.ends_at)} minuti`, clientAddress: b?.client_address ?? null };
  }
  if (doc.subject_type === 'package') {
    const { data: rows } = await admin.from('bookings').select('service_title, client_address').eq('package_id', doc.subject_id);
    const first = rows?.[0];
    return { description: `pacchetto «${first?.service_title ?? ''}» di ${rows?.length ?? 0} sessioni`, clientAddress: first?.client_address ?? null };
  }
  if (doc.subject_type === 'call') {
    const { data: c } = await admin.from('calls').select('service_title, billed_minutes, started_at, created_at').eq('id', doc.subject_id).single();
    return { description: `chiamata di ${c?.billed_minutes ?? 0} minuti «${c?.service_title ?? ''}» del ${day(c?.started_at ?? c!.created_at)}`, clientAddress: null };
  }
  // mancia: la riga di payments dice per quale sessione o chiamata
  const { data: p } = await admin.from('payments').select('tip_booking_id, tip_call_id').eq('id', doc.subject_id).single();
  if (p?.tip_booking_id) {
    const { data: b } = await admin.from('bookings').select('starts_at').eq('id', p.tip_booking_id).single();
    return { description: `mancia per la sessione del ${day(b!.starts_at)}`, clientAddress: null };
  }
  const { data: c } = await admin.from('calls').select('started_at, created_at').eq('id', p!.tip_call_id).single();
  return { description: `mancia per la chiamata del ${day(c?.started_at ?? c!.created_at)}`, clientAddress: null };
}
