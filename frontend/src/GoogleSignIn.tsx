import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { SocialLogin } from '@capgo/capacitor-social-login';
import { ApiError, api } from './api';

type GoogleCredentialResponse = { credential: string };
type Profile = { display_name: string; picture: string | null };
type GoogleIdentity = {
  accounts: {
    id: {
      initialize: (options: {
        client_id: string;
        nonce: string;
        callback: (response: GoogleCredentialResponse) => void;
      }) => void;
      renderButton: (parent: HTMLElement, options: { theme: string; size: string }) => void;
    };
  };
};

declare global {
  interface Window {
    google?: GoogleIdentity;
  }
}

export default function GoogleSignIn({
  onSigningIn,
  onSignedIn,
  onError,
}: {
  onSigningIn: () => void;
  onSignedIn: (profile: Profile) => void;
  onError: (message: string, confirmedSignedOut: boolean) => void;
}) {
  const button = useRef<HTMLDivElement>(null);
  const activeLogin = useRef(false);
  const handlers = useRef({ onSigningIn, onSignedIn, onError });
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  handlers.current = { onSigningIn, onSignedIn, onError };
  const native = Capacitor.isNativePlatform();

  async function signInNative() {
    if (activeLogin.current) return;
    activeLogin.current = true;
    handlers.current.onSigningIn();
    try {
      const { nonce } = await api.nonce();
      const response = await SocialLogin.login({
        provider: 'google',
        options: { nonce },
      });
      if (response.result.responseType !== 'online') {
        throw new Error('Google did not return an ID token. Please try again.');
      }
      const credential = response.result.idToken;
      if (!credential) throw new Error('Google did not return an ID token. Please try again.');
      await api.login(credential, nonce);
      handlers.current.onSignedIn(await api.me());
    } catch (error) {
      activeLogin.current = false;
      const text = error instanceof Error ? error.message : 'Google sign-in failed.';
      setMessage(text);
      handlers.current.onError(text, error instanceof ApiError && error.status === 401);
    }
  }

  useEffect(() => {
    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
    if (!clientId) {
      setReady(false);
      setMessage('Google sign-in is not configured. Add VITE_GOOGLE_CLIENT_ID to frontend/.env and rebuild the app.');
      return;
    }

    if (native) {
      let cancelled = false;
      setReady(false);
      SocialLogin.initialize({
        google: {
          webClientId: clientId,
          skipAuthOnlyAuthorizationAfterSignIn: true,
        },
      }).then(() => {
        if (!cancelled) {
          setReady(true);
          setMessage('');
        }
      }).catch((error: unknown) => {
        if (cancelled) return;
        const text = error instanceof Error ? error.message : 'Unable to start Google sign-in.';
        setMessage(text);
        handlers.current.onError(text, false);
      });
      return () => { cancelled = true; };
    }

    let cancelled = false;
    let interval: number | undefined;
    let timeout: number | undefined;

    const initialize = async (google: GoogleIdentity) => {
      try {
        const { nonce } = await api.nonce();
        if (cancelled || !button.current) return;
        google.accounts.id.initialize({
          client_id: clientId,
          nonce,
          callback: async ({ credential }) => {
            if (activeLogin.current) return;
            activeLogin.current = true;
            handlers.current.onSigningIn();
            try {
              await api.login(credential, nonce);
              const profile = await api.me();
              handlers.current.onSignedIn(profile);
            } catch (error) {
              const text = error instanceof Error ? error.message : 'Google sign-in failed.';
              activeLogin.current = false;
              handlers.current.onError(
                text,
                error instanceof ApiError && error.status === 401,
              );
              void initialize(google);
            }
          },
        });
        button.current.replaceChildren();
        google.accounts.id.renderButton(button.current, { theme: 'filled_black', size: 'large' });
        setReady(true);
        setMessage('');
      } catch (error) {
        if (cancelled) return;
        const text = error instanceof Error ? error.message : 'Unable to start Google sign-in.';
        setMessage(text);
        handlers.current.onError(text, false);
      }
    };

    const waitForGoogle = () => {
      if (window.google) {
        if (interval !== undefined) window.clearInterval(interval);
        if (timeout !== undefined) window.clearTimeout(timeout);
        void initialize(window.google);
      }
    };

    waitForGoogle();
    if (!window.google) {
      interval = window.setInterval(waitForGoogle, 100);
      timeout = window.setTimeout(() => {
        if (window.google || cancelled) return;
        if (interval !== undefined) window.clearInterval(interval);
        const text = 'Google sign-in did not load. Check the network connection and try again.';
        setMessage(text);
        handlers.current.onError(text, false);
      }, 10000);
    }
    return () => {
      cancelled = true;
      if (interval !== undefined) window.clearInterval(interval);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, [attempt, native]);

  return (
    <div className="google-signin">
      {native
        ? import.meta.env.VITE_GOOGLE_CLIENT_ID && <button
            className="google-signin-button"
            onClick={() => ready ? void signInNative() : setAttempt((value) => value + 1)}
          >
            <b aria-hidden="true">G</b>
            <span>{ready ? 'CONTINUE WITH GOOGLE' : 'RETRY GOOGLE SIGN-IN'}</span>
          </button>
        : <div ref={button} className={ready ? 'google-native-button' : 'google-native-button is-hidden'} />}
      {!native && !ready && import.meta.env.VITE_GOOGLE_CLIENT_ID && (
        <button className="google-signin-button" onClick={() => {
          setMessage('');
          setAttempt((value) => value + 1);
        }}>
          <b aria-hidden="true">G</b>
          <span>CONTINUE WITH GOOGLE</span>
        </button>
      )}
      {message && <small role="status">{message}</small>}
    </div>
  );
}
