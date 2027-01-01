// Categorie delle notifiche push: ogni tipo di notifica (`notifications.kind`) appartiene a una categoria che l'utente può spegnere
// (tabella `notification_prefs`, migrazione 0044). Da tenere allineata a `src/lib/push-prefs.ts` nell'app.
export type PushCategory = 'bookings' | 'messages' | 'payments' | 'calls' | 'community' | 'reviews' | 'availability';

export const PUSH_CATEGORY: Record<string, PushCategory> = {
  booking_new: 'bookings',
  package_new: 'bookings',
  booking_cancelled: 'bookings',
  session_starting: 'bookings',
  extension_request: 'bookings',
  interruption_request: 'bookings',
  interruption_accepted: 'bookings',
  interruption_declined: 'bookings',
  booking_no_show: 'bookings',
  message: 'messages',
  tip: 'payments',
  call_missed: 'calls',
  comment: 'community',
  follow: 'community',
  tag_request: 'community',
  tag_accepted: 'community',
  review: 'reviews',
  review_reply: 'reviews',
  review_shared: 'reviews',
  availability_expiring: 'availability',
  fiscal_doc_new: 'payments',
  fiscal_credit_note: 'payments',
  fiscal_doc_reminder: 'payments',
  fiscal_doc_late_seller: 'payments',
  fiscal_doc_late_client: 'payments',
  fiscal_doc_available: 'payments',
  selling_blocked: 'payments',
};
