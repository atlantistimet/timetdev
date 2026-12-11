import { Linking, Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

/**
 * Documenti fiscali (migrazione 0050): fattura, ricevuta o documento commerciale che il venditore prepara con i suoi
 * strumenti e carica in PDF o JPG; il cliente lo trova nella sua prenotazione. Lettura con `my_fiscal_documents()`,
 * caricamento con la funzione `fiscal-doc` (indirizzo firmato nel bucket privato `fiscal-docs`).
 */
export type FiscalDocStatus = 'atteso' | 'rilasciato' | 'dichiarato' | 'in_ritardo' | 'annullato';
export type FiscalDocType = 'fattura' | 'fattura_extra_sdi' | 'documento_commerciale' | 'ricevuta_occasionale';
export type FiscalDoc = {
  id: string;
  kind: 'documento' | 'nota_credito';
  parent_id: string | null;
  status: FiscalDocStatus;
  doc_type: FiscalDocType;
  subject_type: 'booking' | 'package' | 'call' | 'tip';
  subject_id: string;
  role: 'seller' | 'client';
  other_id: string;
  other_name: string;
  title: string | null;
  service_at: string;
  total_cents: number;
  due_at: string;
  released_at: string | null;
  file_path: string | null;
  booking_id: string | null;
  call_id: string | null;
  package_id: string | null;
  created_at: string;
};

const MAX_BYTES = 10 * 1024 * 1024;
const COLUMNS = 'id, kind, parent_id, status, doc_type, subject_type, subject_id, role, other_id, other_name, title, service_at, total_cents, due_at, released_at, file_path, booking_id, call_id, package_id, created_at';

export const isOpen = (d: FiscalDoc) => d.status === 'atteso' || d.status === 'in_ritardo';
export const isLate = (d: FiscalDoc, nowMs: number) => d.status === 'in_ritardo' || (d.status === 'atteso' && new Date(d.due_at).getTime() < nowMs);
export const isAvailable = (d: FiscalDoc) => (d.status === 'rilasciato' || d.status === 'dichiarato') && !!d.file_path;

/** Nome del documento da preparare: chiave i18n sotto `fiscalDocs.type`. */
export const docTypeKey = (d: Pick<FiscalDoc, 'kind' | 'doc_type'>) =>
  d.kind === 'nota_credito' ? 'creditNote' : d.doc_type === 'ricevuta_occasionale' ? 'receipt' : d.doc_type === 'documento_commerciale' ? 'commercial' : 'invoice';

/** Documenti in cui compaio come venditore. */
export async function listSellerDocs(): Promise<{ docs: FiscalDoc[]; errorKey: string | null }> {
  const { data, error } = await supabase.rpc('my_fiscal_documents').select(COLUMNS).eq('role', 'seller');
  if (error) return { docs: [], errorKey: 'errors.generic' };
  return { docs: (data ?? []) as unknown as FiscalDoc[], errorKey: null };
}

/** Tutti i miei documenti: quelli che emetto come venditore e quelli che ricevo comprando. */
export async function listMyDocs(): Promise<{ docs: FiscalDoc[]; errorKey: string | null }> {
  const { data, error } = await supabase.rpc('my_fiscal_documents').select(COLUMNS);
  if (error) return { docs: [], errorKey: 'errors.generic' };
  return { docs: (data ?? []) as unknown as FiscalDoc[], errorKey: null };
}

/** Documenti di una prenotazione (anche del suo pacchetto e delle mance) o di una chiamata. */
export async function listDocsFor(target: { bookingId?: string; callId?: string; packageId?: string | null }): Promise<FiscalDoc[]> {
  const ors = [target.bookingId ? `booking_id.eq.${target.bookingId}` : null, target.callId ? `call_id.eq.${target.callId}` : null, target.packageId ? `package_id.eq.${target.packageId}` : null].filter(Boolean);
  if (ors.length === 0) return [];
  const { data } = await supabase.rpc('my_fiscal_documents').select(COLUMNS).or(ors.join(','));
  return (data ?? []) as unknown as FiscalDoc[];
}

async function getDoc(id: string): Promise<FiscalDoc | null> {
  const { data } = await supabase.rpc('my_fiscal_documents').select(COLUMNS).eq('id', id).maybeSingle();
  return (data as unknown as FiscalDoc | null) ?? null;
}

type Picked = { uri: string; ext: 'pdf' | 'jpg'; mime: string };

/** Sceglie un PDF o un JPG dai file (Documenti / iCloud / computer). Null se annulla. */
export async function pickFile(): Promise<Picked | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg'], copyToCacheDirectory: true });
  const a = res.canceled ? null : res.assets[0];
  if (!a) return null;
  const isPdf = (a.mimeType ?? '').includes('pdf') || a.name.toLowerCase().endsWith('.pdf');
  if (isPdf) return { uri: a.uri, ext: 'pdf', mime: 'application/pdf' };
  return { uri: a.uri, ext: 'jpg', mime: 'image/jpeg' };
}

/** Sceglie una foto dalla galleria (ricevuta fotografata) e la salva in JPEG leggibile. Null se annulla. */
export async function pickPhoto(): Promise<Picked | null> {
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  const a = picked.canceled ? null : picked.assets[0];
  if (!a) return null;
  let uri = a.uri;
  try {
    const long = Math.max(a.width ?? 0, a.height ?? 0);
    const actions: ImageManipulator.Action[] = long > 2400 ? [{ resize: (a.width ?? 0) >= (a.height ?? 0) ? { width: 2400 } : { height: 2400 } }] : [];
    uri = (await ImageManipulator.manipulateAsync(a.uri, actions, { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG })).uri;
  } catch {
    // resta l'originale
  }
  return { uri, ext: 'jpg', mime: 'image/jpeg' };
}

async function invokeErrorKey(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    const body = (await error.context.json().catch(() => null)) as { error?: string } | null;
    if (body?.error === 'document_cancelled' || body?.error === 'file_missing') return `fiscalDocs.errors.${body.error}`;
  }
  return 'errors.generic';
}

/** Carica il file scelto come documento: indirizzo firmato → caricamento → conferma. Ritorna la chiave d'errore o null. */
export async function uploadDoc(docId: string, file: Picked): Promise<string | null> {
  try {
    const body = await (await fetch(file.uri)).arrayBuffer();
    if (body.byteLength > MAX_BYTES) return 'fiscalDocs.errors.size';
    const start = await supabase.functions.invoke<{ path: string; token: string }>('fiscal-doc', { body: { action: 'upload_url', document_id: docId, ext: file.ext } });
    if (start.error || !start.data) return invokeErrorKey(start.error);
    const up = await supabase.storage.from('fiscal-docs').uploadToSignedUrl(start.data.path, start.data.token, body, { contentType: file.mime });
    if (up.error) return 'errors.generic';
    const done = await supabase.functions.invoke('fiscal-doc', { body: { action: 'upload_done', document_id: docId, path: start.data.path } });
    if (done.error) return invokeErrorKey(done.error);
    return null;
  } catch {
    return 'errors.generic';
  }
}

/** Apre il file caricato (indirizzo firmato di 5 minuti). */
export async function openDocFile(d: Pick<FiscalDoc, 'file_path'>): Promise<boolean> {
  if (!d.file_path) return false;
  const { data } = await supabase.storage.from('fiscal-docs').createSignedUrl(d.file_path, 300);
  const url = data?.signedUrl;
  if (!url) return false;
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.open(url, '_blank');
  else void Linking.openURL(url);
  return true;
}

/** Da una notifica: il venditore va ai suoi documenti, il cliente alla prenotazione o alla chiamata del documento. */
export async function openDocTarget(docId: string): Promise<void> {
  const d = await getDoc(docId);
  if (!d || d.role === 'seller') {
    router.push({ pathname: '/documents', params: d ? { doc: d.id } : {} });
    return;
  }
  if (d.booking_id) router.push({ pathname: '/session/[id]', params: { id: d.booking_id } });
  else if (d.call_id) router.push({ pathname: '/call/[id]', params: { id: d.call_id } });
  else router.push('/bookings');
}

/** «Segnala» (cliente) e «Contesta» (venditore): l'assistenza con il documento già indicato. */
export const openDocSupport = (docId?: string) =>
  router.push({ pathname: '/support', params: docId ? { kind: 'payment', refType: 'fiscal_document', refId: docId } : { kind: 'payment' } });
