import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import * as Linking from 'expo-linking';
import { Platform } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import i18n, { supportedLanguages } from '@/i18n';
import { forgetPushDevice } from '@/lib/push';
import { authErrorKey } from '@/lib/auth-errors';
import { supabase } from '@/lib/supabase';
import { loadMyPrivate } from '@/lib/my-private';
import { LEGAL_VERSION } from '@/content/legal';
import { acceptLegal, lastAcceptedVersion, setConsent } from '@/lib/consents';

export type Profile = {
  id: string;
  full_name: string;
  preferred_lang: string;
  adult_confirmed_at: string | null;
  is_seller: boolean;
};

// lingua e conferma dei 18 anni sono colonne private: arrivano da my_profile_private() (migrazioni 0048-0049)
const PROFILE_COLUMNS = 'id, full_name, is_seller';

type SignUpInput = { fullName: string; email: string; password: string; marketing?: boolean };
type SignUpResult = { errorKey: string | null; needsEmailConfirmation: boolean };

type AuthContextValue = {
  session: Session | null;
  profile: Profile | null;
  /** Vero finché non sappiamo se c'è una sessione e, se c'è, qual è il suo profilo. */
  isLoading: boolean;
  /** Il profilo non si è potuto caricare (rete o server): serve un nuovo tentativo. */
  profileError: boolean;
  /** Maggiore età dichiarata. Gli acquisti e la vendita richiedono questo valore anche lato server. */
  isAdultConfirmed: boolean;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (input: SignUpInput) => Promise<SignUpResult>;
  signOut: () => Promise<void>;
  /** True dal momento in cui l'utente arriva dal link di recupero password fino a quando sceglie la nuova password. */
  recovering: boolean;
  requestPasswordReset: (email: string) => Promise<string | null>;
  exchangeRecoveryCode: (code: string) => Promise<string | null>;
  updatePassword: (password: string) => Promise<string | null>;
  confirmAdult: () => Promise<string | null>;
  /** Vero se la persona ha accettato la versione corrente dei termini. */
  termsAccepted: boolean;
  acceptTerms: () => Promise<string | null>;
  setLanguage: (lang: string) => Promise<void>;
  reloadProfile: () => void;
  /** Aggiorna il profilo in memoria (per esempio il nome appena salvato) senza ricaricarlo né smontare le schermate. */
  updateProfile: (changes: Partial<Profile>) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  // Esito del caricamento del profilo, legato all'utente a cui appartiene.
  const [loaded, setLoaded] = useState<{ userId: string; profile: Profile | null; error: boolean } | null>(null);
  const [reloadCounter, setReloadCounter] = useState(0);
  // Versione dei termini accettata dalla persona, legata al suo id (null = nessuna).
  const [terms, setTerms] = useState<{ userId: string; accepted: boolean } | null>(null);
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setSessionLoaded(true);
    });
    // Nel callback non si chiamano altre funzioni di Supabase: si aggiorna solo lo stato.
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      setSessionLoaded(true);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      if (event === 'SIGNED_OUT') setRecovering(false);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user.id ?? null;
  const adultDeclaredAtSignUp = session?.user.user_metadata?.adult_confirmed === true;
  const signUpTerms = session?.user.user_metadata?.terms_version as string | undefined;
  const signUpMarketing = session?.user.user_metadata?.marketing_optin === true;

  useEffect(() => {
    if (!sessionLoaded || !userId) return;
    let active = true;
    (async () => {
      const [{ data, error }, mine] = await Promise.all([
        supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle(),
        loadMyPrivate(),
      ]);
      if (!active) return;
      if (error || !data || mine.error || !mine.data) {
        setLoaded({ userId, profile: null, error: true });
        return;
      }
      const base = data as Pick<Profile, 'id' | 'full_name' | 'is_seller'>;
      let next: Profile = { ...base, preferred_lang: mine.data.preferred_lang ?? 'it', adult_confirmed_at: mine.data.adult_confirmed_at };
      // Chi ha spuntato il 18+ alla registrazione non deve ripeterlo al primo accesso
      // (succede quando la conferma email è attiva e la sessione nasce dopo).
      if (!next.adult_confirmed_at && adultDeclaredAtSignUp) {
        const now = new Date().toISOString();
        const { error: updateError } = await supabase
          .from('profiles')
          .update({ adult_confirmed_at: now })
          .eq('id', userId);
        if (!active) return;
        if (!updateError) next = { ...next, adult_confirmed_at: now };
      }
      // Termini accettati in registrazione: li registriamo al primo accesso (la sessione può nascere dopo la conferma email).
      let accepted = (await lastAcceptedVersion(userId)) === LEGAL_VERSION;
      if (!active) return;
      if (!accepted && signUpTerms === LEGAL_VERSION) {
        if ((await acceptLegal(i18n.language)) === null) {
          accepted = true;
          if (signUpMarketing) await setConsent('marketing_email', true);
        }
        if (!active) return;
      }
      setTerms({ userId, accepted });
      setLoaded({ userId, profile: next, error: false });
      if (next.preferred_lang !== i18n.language && supportedLanguages.includes(next.preferred_lang)) {
        void i18n.changeLanguage(next.preferred_lang);
      }
    })();
    return () => {
      active = false;
    };
  }, [sessionLoaded, userId, adultDeclaredAtSignUp, signUpTerms, signUpMarketing, reloadCounter]);

  const updateProfile = useCallback((changes: Partial<Profile>) => {
    setLoaded((current) =>
      current?.profile ? { ...current, profile: { ...current.profile, ...changes } } : current,
    );
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    return authErrorKey(error);
  }, []);

  const signUp = useCallback(async ({ fullName, email, password, marketing }: SignUpInput): Promise<SignUpResult> => {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        // handle_new_user() usa full_name e lang per creare il profilo.
        data: {
          full_name: fullName.trim(),
          lang: i18n.language,
          adult_confirmed: true,
          terms_version: LEGAL_VERSION,
          marketing_optin: marketing === true,
        },
      },
    });
    const errorKey = authErrorKey(error);
    return { errorKey, needsEmailConfirmation: !errorKey && !data.session };
  }, []);

  const signOut = useCallback(async () => {
    // prima di chiudere la sessione, perché serve per scollegare il dispositivo dalle notifiche push
    await forgetPushDevice();
    await supabase.auth.signOut();
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    // Il link di recupero riporta in app: su web all'indirizzo del sito, su mobile al link profondo timeet://reset-password.
    const redirectTo = Platform.OS === 'web' ? `${window.location.origin}/reset-password` : Linking.createURL('reset-password');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
    return authErrorKey(error);
  }, []);

  const exchangeRecoveryCode = useCallback(async (code: string) => {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    return error ? 'auth.reset.invalidLink' : null;
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return authErrorKey(error);
    setRecovering(false);
    return null;
  }, []);

  const confirmAdult = useCallback(async () => {
    if (!userId) return 'errors.generic';
    const now = new Date().toISOString();
    const { error } = await supabase.from('profiles').update({ adult_confirmed_at: now }).eq('id', userId);
    if (error) return 'errors.generic';
    updateProfile({ adult_confirmed_at: now });
    return null;
  }, [userId, updateProfile]);

  const acceptTerms = useCallback(async () => {
    if (!userId) return 'errors.generic';
    const failure = await acceptLegal(i18n.language);
    if (failure) return failure;
    setTerms({ userId, accepted: true });
    return null;
  }, [userId]);

  const setLanguage = useCallback(
    async (lang: string) => {
      if (!supportedLanguages.includes(lang)) return;
      await i18n.changeLanguage(lang);
      if (!userId) return;
      const { error } = await supabase.from('profiles').update({ preferred_lang: lang }).eq('id', userId);
      if (!error) updateProfile({ preferred_lang: lang });
    },
    [userId, updateProfile],
  );

  const reloadProfile = useCallback(() => {
    setLoaded(null);
    setReloadCounter((n) => n + 1);
  }, []);

  // Il profilo vale solo se appartiene all'utente della sessione corrente.
  const current = loaded && loaded.userId === userId ? loaded : null;
  const profile = current?.profile ?? null;
  const profileError = current?.error ?? false;
  const termsAccepted = terms?.userId === userId && terms.accepted;
  const isLoading = !sessionLoaded || (userId !== null && current === null);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      profile,
      isLoading,
      profileError,
      isAdultConfirmed: !!profile?.adult_confirmed_at,
      signIn,
      signUp,
      signOut,
      recovering,
      requestPasswordReset,
      exchangeRecoveryCode,
      updatePassword,
      confirmAdult,
      termsAccepted,
      acceptTerms,
      setLanguage,
      reloadProfile,
      updateProfile,
    }),
    [
      session,
      profile,
      isLoading,
      profileError,
      signIn,
      signUp,
      signOut,
      recovering,
      requestPasswordReset,
      exchangeRecoveryCode,
      updatePassword,
      confirmAdult,
      termsAccepted,
      acceptTerms,
      setLanguage,
      reloadProfile,
      updateProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth deve essere usato dentro AuthProvider');
  return context;
}
