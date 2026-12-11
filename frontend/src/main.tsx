import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, api } from './api';
import GoogleSignIn from './GoogleSignIn';
import FriendsHub from './FriendsHub';
import RoyaleTable from './RoyaleTable';
import RoomInvitePanel from './RoomInvitePanel';
import SpectatorList from './SpectatorList';
import TeenPatti from './TeenPatti';
import DrawingGuess from './DrawingGuess';
import Seep from './Seep';
import { useRoyaleAudio } from './royale-audio';
import './style.css';
import './entry-flow.css';
import './polish.css';
import './home.css';

type Screen =
  | 'splash'
  | 'menu'
  | 'games'
  | 'signin'
  | 'profile'
  | 'friends'
  | 'teen-patti'
  | 'drawing-guess'
  | 'seep'
  | 'play'
  | 'rules'
  | 'options'
  | 'history'
  | 'guide'
  | 'lobby'
  | 'game';
type Session = { gameId: string; playerId: string; name: string; spectating?: boolean };
type GameType = 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep';
type InviteTarget = { gameType: GameType; roomCode: string; screen: 'play' | 'teen-patti' | 'drawing-guess' | 'seep' };
type Profile = { display_name: string; picture: string | null; status?: string };
type EmoteName = 'laugh' | 'wow' | 'clap' | 'heart' | 'bluff' | 'cool' | 'fire' | 'crown' | 'eyes' | 'sweat' | 'shrug';
type DialogueName =
  | 'arre_bhai'
  | 'kya_scene'
  | 'filmi_bluff'
  | 'chai_break'
  | 'seedha_bol'
  | 'wah_ustad'
  | 'dimaag_laga'
  | 'jugaad_pro'
  | 'balle_balle'
  | 'shabaash_sher'
  | 'rangey_haath'
  | 'kya_baat'
  | 'boss_move'
  | 'scene_set';
type AuthState =
  | { status: 'checking' }
  | { status: 'signed_out' }
  | { status: 'signing_in' }
  | { status: 'signed_in'; profile: Profile };

const R = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const sym: Record<string, string> = { H: '♥', D: '♦', C: '♣', S: '♠' };
const emotePopupSymbols: Record<string, string> = {
  laugh: '😂',
  wow: '😮',
  clap: '👏',
  heart: '❤️',
  bluff: '🤥',
  cool: '😎',
  fire: '🔥',
  crown: '👑',
  eyes: '👀',
  sweat: '😅',
  shrug: '🤷',
};
const ord = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
const dialogueOptions: { name: DialogueName; label: string }[] = [
  { name: 'arre_bhai', label: 'Bhai, confidence full… cards ka attendance zero.' },
  { name: 'kya_scene', label: 'Kya scene hai? Haath mein patte ya bas plot twist?' },
  { name: 'filmi_bluff', label: 'Picture abhi baaki hai, bluffbaaz!' },
  { name: 'chai_break', label: 'Chai thandi ho jaayegi, sach bol de.' },
  { name: 'seedha_bol', label: 'Seedha bol, warna cards gawahi denge.' },
  { name: 'wah_ustad', label: 'Ustaad, chaal hai ya hawa mein teer?' },
  { name: 'dimaag_laga', label: 'Dimaag laga raha hoon; kahaani mein logic missing hai.' },
  { name: 'jugaad_pro', label: 'Jugaad toh solid, par proof kidhar hai?' },
  { name: 'balle_balle', label: 'Arre wah, full nautanki with extra confidence!' },
  { name: 'shabaash_sher', label: 'Sher ban raha hai, ab cards bhi dikha de.' },
  { name: 'rangey_haath', label: 'Rangey haath pakde gaye, ab bahana mat banana.' },
  { name: 'kya_baat', label: 'Jhooth ki delivery fast, logic ki delivery pending.' },
  { name: 'boss_move', label: 'Boss move… ya bas boss-level overacting?' },
  { name: 'scene_set', label: 'Scene set hai, ab cards ka parda uthao!' },
];
const SESSION_RETRY_DELAYS = [0, 1500, 3000, 6000, 10000, 15000, 15000, 15000];

function isTransientSessionFailure(cause: unknown) {
  return cause instanceof TypeError
    || (cause instanceof ApiError && (
      cause.status === 408 || cause.status === 429 || cause.status >= 500
    ));
}

async function checkSessionWithRetry(
  onRetry: (attempt: number) => void,
  shouldContinue: () => boolean = () => true,
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < SESSION_RETRY_DELAYS.length; attempt += 1) {
    const delay = SESSION_RETRY_DELAYS[attempt];
    if (delay) await new Promise((resolve) => window.setTimeout(resolve, delay));
    if (!shouldContinue()) return null;
    try {
      return await api.me();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) throw cause;
      if (!isTransientSessionFailure(cause) || attempt === SESSION_RETRY_DELAYS.length - 1) {
        throw cause;
      }
      lastError = cause;
      onRetry(attempt + 1);
    }
  }
  throw lastError;
}

function describeEvent(event: any, players: any[]) {
  const nameOf = (id: string) => players.find((player) => player.id === id)?.name || 'A player';
  switch (event.type) {
    case 'play':
      return { title: `${nameOf(event.player_id)} played ${event.count} ${event.count === 1 ? 'card' : 'cards'}`, detail: `Claiming ${event.rank}`, result: false };
    case 'skip':
    case 'timeout_skip':
      return { title: `${nameOf(event.player_id)} skipped`, detail: 'The table keeps moving.', result: false };
    case 'challenge':
      return {
        title: event.was_bluff ? 'BLUFF CAUGHT' : 'THE CLAIM WAS TRUE',
        detail: `${nameOf(event.challenger_id)} challenged ${nameOf(event.challenged_id)}. ${nameOf(event.loser_id)} takes ${event.pile} cards.${event.revealed_cards?.length ? ` Revealed: ${event.revealed_cards.join(' · ')}` : ''}`,
        result: true,
      };
    case 'close_round':
      return { title: `${nameOf(event.player_id)} closed the round`, detail: `${event.discarded_count} cards cleared from the pot.`, result: false };
    case 'return_to_contributor':
      return { title: 'BACK TO THE CONTRIBUTOR', detail: `${nameOf(event.player_id)} may add cards or close the round.`, result: false };
    case 'pause':
      return { title: 'TABLE ON HOLD', detail: `${nameOf(event.player_id)} paused the game.`, result: false };
    case 'resume':
      return { title: 'BACK IN PLAY', detail: `${nameOf(event.player_id)} resumed the game.`, result: false };
    case 'leave':
      return { title: `${nameOf(event.player_id)} LEFT THE TABLE`, detail: 'Their seat remains visible for the rest of the match.', result: false };
    case 'forfeit':
      return { title: `${nameOf(event.player_id)} WAS REMOVED`, detail: 'The host removed this player; the game continues.', result: false };
    case 'timeout_pause':
      return { title: 'TABLE ON HOLD', detail: 'The turn timed out. The game is paused.', result: false };
    case 'finished':
      return { title: 'THE TABLE IS SETTLED', detail: 'Final standings are in.', result: true };
    default:
      return null;
  }
}

function App() {
  const [inviteTarget] = useState<InviteTarget | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const roomCode = params.get('room')?.trim().toUpperCase() || '';
    const rawGameType = params.get('game');
    const gameType: GameType = rawGameType === 'seep'
      ? 'seep'
      : rawGameType === 'teen_patti'
      ? 'teen_patti'
      : rawGameType === 'drawing_guess'
        ? 'drawing_guess'
        : 'bluff';
    if (!/^[A-Z0-9]{5,12}$/.test(roomCode)) return null;
    return {
      gameType,
      roomCode,
      screen: gameType === 'seep'
        ? 'seep'
        : gameType === 'teen_patti'
        ? 'teen-patti'
        : gameType === 'drawing_guess' ? 'drawing-guess' : 'play',
    };
  });
  const [screen, setScreen] = useState<Screen>('splash');
  const [load, setLoad] = useState(0);
  const [name, setName] = useState(localStorage.getItem('br_name') || '');
  const [code, setCode] = useState(inviteTarget?.roomCode || '');
  const [deckCount, setDeckCount] = useState(1);
  const [session, setSession] = useState<Session | null>(null);
  const [room, setRoom] = useState<any>(null);
  const [game, setGame] = useState<any>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [rank, setRank] = useState('A');
  const [error, setError] = useState('');
  const [authError, setAuthError] = useState('');
  const [auth, setAuth] = useState<AuthState>({ status: 'checking' });
  const [authIntent, setAuthIntent] = useState<'play' | 'history' | 'profile' | 'friends' | 'invite' | null>(null);
  const [returnScreen, setReturnScreen] = useState<Screen>('menu');
  const [busy, setBusy] = useState(false);
  const [pausePanel, setPausePanel] = useState<'menu' | 'options'>('menu');
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [sendingEmote, setSendingEmote] = useState(false);
  const [sendingDialogue, setSendingDialogue] = useState(false);
  const [customDialogue, setCustomDialogue] = useState('');
  const [socialPanel, setSocialPanel] = useState(false);
  const [announcement, setAnnouncement] = useState<any>(null);
  const [reactionPopup, setReactionPopup] = useState<{ key: string; name: string; text: string } | null>(null);
  const [sound, setSound] = useState(localStorage.getItem('br_sound') !== 'off');
  const [motion, setMotion] = useState(localStorage.getItem('br_motion') !== 'off');
  const [history, setHistory] = useState<any[]>([]);
  const [profileData, setProfileData] = useState<any>(null);
  const [profileName, setProfileName] = useState('');
  const [profileStatus, setProfileStatus] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackStatus, setFeedbackStatus] = useState('');
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [analyticsSummary, setAnalyticsSummary] = useState<any>(null);
  const signingIn = useRef(false);
  const pendingAction = useRef<(() => Promise<any>) | null>(null);
  const lastReactionAt = useRef(0);
  const latestReactionAt = useRef<number | null>(null);
  const reactionPopupTimer = useRef<number | null>(null);
  const latestGameEvent = game?.recent_events?.[game.recent_events.length - 1];

  async function leaveSpectating() {
    if (!session?.spectating) return;
    setBusy(true);
    try {
      await api.leaveSpectating(session.gameId);
      setSession(null);
      setRoom(null);
      setGame(null);
      setScreen('menu');
    } catch (cause) {
      await handleRequestError(cause);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    api.recordVisit().catch((cause) => {
      console.warn('Could not record an anonymous page visit.', cause);
    });
  }, []);

  useEffect(() => {
    if (auth.status !== 'signed_in') {
      setAnalyticsSummary(null);
      return;
    }

    let active = true;
    api.analytics().then((summary) => {
      if (active) setAnalyticsSummary(summary);
    }).catch((cause) => {
      if (!active) return;
      if (!(cause instanceof ApiError && cause.status === 403)) {
        console.error('Could not load site analytics.', cause);
      }
      setAnalyticsSummary(null);
    });

    return () => {
      active = false;
    };
  }, [auth.status]);

  useEffect(() => {
    if (!latestGameEvent?.at) return;
    setAnnouncement(latestGameEvent);
    const timer = window.setTimeout(() => setAnnouncement(null), 5200);
    return () => window.clearTimeout(timer);
  }, [latestGameEvent?.at]);

  useEffect(() => {
    const newest = room?.recent_emotes?.[0];
    if (!newest) return;
    const key = `${newest.player_id}-${newest.created_at}`;
    if (latestReactionAt.current === null) {
      latestReactionAt.current = newest.created_at;
      return;
    }
    if (newest.created_at <= latestReactionAt.current) return;

    latestReactionAt.current = newest.created_at;
    const name = room?.players.find((player: any) => player.id === newest.player_id)?.name || newest.player_name || 'Player';
    const text = newest.kind === 'dialogue'
      ? dialogueOptions.find((option) => option.name === newest.dialogue)?.label
      : newest.kind === 'custom'
        ? newest.custom_text
        : newest.kind === 'system'
          ? newest.system_event === 'kick' ? 'REMOVED BY HOST' : 'LEFT THE TABLE'
          : emotePopupSymbols[newest.emote];
    setReactionPopup({ key, name, text: text || 'Reacted' });
    if (reactionPopupTimer.current !== null) window.clearTimeout(reactionPopupTimer.current);
    reactionPopupTimer.current = window.setTimeout(() => setReactionPopup(null), 3200);
  }, [room?.recent_emotes, game?.players]);

  useEffect(() => {
    let active = true;
    checkSessionWithRetry(
      (attempt) => {
        if (active) {
          setAuthError(`The game server is waking up. Retrying session check (${attempt}/${SESSION_RETRY_DELAYS.length - 1})…`);
        }
      },
      () => active,
    ).then(
      (profile: Profile) => {
        if (active) {
          setAuth({ status: 'signed_in', profile });
          setAuthError('');
        }
      },
      (cause: unknown) => {
        if (!active) return;
        if (cause instanceof ApiError && cause.status === 401) {
          setAuth({ status: 'signed_out' });
        } else {
          setAuthError(
            isTransientSessionFailure(cause)
              ? 'The game server is still unavailable. Your sign-in has not been cleared; retry the session check in a moment.'
              : cause instanceof Error
                ? `Unable to check your session: ${cause.message}`
                : 'Unable to check your session. Check your connection and retry.',
          );
        }
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authIntent || auth.status === 'checking' || auth.status === 'signing_in') return;
    if (auth.status === 'signed_out') {
      setReturnScreen(authIntent === 'invite' ? inviteTarget?.screen || 'menu' : 'menu');
      setScreen('signin');
      return;
    }
    const intent = authIntent;
    setAuthIntent(null);
    if (intent === 'play') {
      setScreen('games');
    } else if (intent === 'profile') {
      void openProfile();
    } else if (intent === 'friends') {
      setScreen('friends');
    } else if (intent === 'invite') {
      setScreen(inviteTarget?.screen || 'menu');
    } else {
      void openHistory();
    }
  }, [auth.status, authIntent, inviteTarget]);

  useEffect(() => {
    if (
      inviteTarget
      && auth.status === 'signed_out'
      && screen === inviteTarget.screen
      && authIntent === null
    ) {
      setAuthIntent('invite');
    }
  }, [auth.status, authIntent, inviteTarget, screen]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLoad((value) => {
        if (value >= 100) {
          window.clearInterval(timer);
          window.setTimeout(() => setScreen((current) => (
            current === 'splash'
              ? inviteTarget?.screen || 'menu'
              : current
          )), 350);
          return 100;
        }
        return Math.min(100, value + 7);
      });
    }, 80);
    return () => window.clearInterval(timer);
  }, [inviteTarget]);

  async function handleRequestError(cause: unknown, retry?: () => Promise<any>) {
    const message = cause instanceof Error ? cause.message : 'The request failed.';
    setError(message);
    if (cause instanceof ApiError && cause.status === 401) {
      pendingAction.current = retry || null;
      setAuth({ status: 'signed_out' });
      setAuthError('Your sign-in expired. Sign in again to continue.');
      setAuthIntent(null);
      setReturnScreen(screen);
      setScreen('signin');
    }
  }

  async function refresh() {
    if (!session) return;
    const nextRoom = await api.room(session.gameId);
    setRoom(nextRoom);
    if (nextRoom.status !== 'waiting') {
      const nextGame = await api.state(session.gameId, session.playerId);
      setGame(nextGame);
      if (screen === 'lobby') setScreen('game');
    } else {
      setGame(null);
    }
  }

  useEffect(() => {
    if (!session || !['lobby', 'game'].includes(screen)) return;
    refresh().catch((cause) => void handleRequestError(cause));
    const interval = window.setInterval(() => {
      refresh().catch((cause) => void handleRequestError(cause));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [session?.gameId, session?.playerId, screen]);

  useEffect(() => {
    if (game?.paused) {
      setPausePanel('menu');
      setConfirmQuit(false);
    }
  }, [game?.paused]);

  async function run(action: () => Promise<any>) {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      await refresh();
      return result;
    } catch (cause) {
      await handleRequestError(cause, action);
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  function saveName() {
    localStorage.setItem('br_name', name);
  }

  async function openHistory() {
    setError('');
    setScreen('history');
    setReturnScreen('history');
    try {
      setHistory(await api.history());
    } catch (cause) {
      await handleRequestError(cause, async () => {
        setScreen('history');
        setHistory(await api.history());
      });
    }
  }

  async function openProfile() {
    setError('');
    setScreen('profile');
    setReturnScreen('profile');
    try {
      const profile = await api.profile();
      setProfileData(profile);
      setProfileName(profile.display_name);
      setProfileStatus(profile.status || '');
    } catch (cause) {
      await handleRequestError(cause, async () => {
        const profile = await api.profile();
        setProfileData(profile);
        setProfileName(profile.display_name);
        setProfileStatus(profile.status || '');
      });
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (profileSaving) return;
    setProfileSaving(true);
    setError('');
    try {
      const profile = await api.updateProfile(profileName, profileStatus);
      setProfileData(profile);
      setProfileName(profile.display_name);
      setProfileStatus(profile.status || '');
      if (auth.status === 'signed_in') {
        setAuth({ ...auth, profile: { ...auth.profile, display_name: profile.display_name } });
      }
      setName(profile.display_name);
      localStorage.setItem('br_name', profile.display_name);
    } catch (cause) {
      await handleRequestError(cause);
    } finally {
      setProfileSaving(false);
    }
  }

  function requestEntry(intent: 'play' | 'history' | 'profile' | 'friends') {
    setAuthError('');
    setError('');
    setAuthIntent(intent);
    setReturnScreen('menu');
  }

  async function signedIn(profile: Profile) {
    setAuth({ status: 'signed_in', profile });
    setAuthError('');
    signingIn.current = false;
    const retry = pendingAction.current;
    pendingAction.current = null;
    if (retry) {
      setScreen(returnScreen);
      void run(retry);
      return;
    }
    if (!authIntent) setScreen(returnScreen);
  }

  async function retrySessionCheck() {
    setAuthError('Checking your session…');
    setAuth({ status: 'checking' });
    try {
      const profile = await checkSessionWithRetry((attempt) => {
        setAuthError(`The game server is waking up. Retrying session check (${attempt}/${SESSION_RETRY_DELAYS.length - 1})…`);
      });
      if (!profile) return;
      setAuth({ status: 'signed_in', profile });
      setAuthError('');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setAuth({ status: 'signed_out' });
      } else {
        setAuthError(
          isTransientSessionFailure(cause)
            ? 'The game server is still unavailable. Your sign-in has not been cleared; retry the session check in a moment.'
            : cause instanceof Error
              ? cause.message
              : 'Unable to check your session.',
        );
      }
    }
  }

  async function signOut() {
    setError('');
    try {
      await api.logout();
      setAuth({ status: 'signed_out' });
      setAuthIntent(null);
      setAuthError('');
      setSession(null);
      setRoom(null);
      setGame(null);
      setScreen('menu');
    } catch (cause) {
      await handleRequestError(cause);
    }
  }

  async function sendFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = feedbackText.trim();
    if (!message || feedbackSending) return;
    setFeedbackSending(true);
    setFeedbackStatus('');
    try {
      await api.feedback(message);
      setFeedbackText('');
      setFeedbackStatus('Thanks — your feedback was sent.');
    } catch (cause) {
      setFeedbackStatus(cause instanceof Error
        ? cause.message
        : 'Could not send feedback. Please try again later.');
    } finally {
      setFeedbackSending(false);
    }
  }

  async function sendEmote(emote: EmoteName) {
    if (!session || sendingEmote || Date.now() - lastReactionAt.current < 650) return;
    lastReactionAt.current = Date.now();
    setSendingEmote(true);
    try {
      await api.emote(session.gameId, emote);
    } catch (cause) {
      await handleRequestError(cause);
    } finally {
      setSendingEmote(false);
    }
  }

  async function sendDialogue(message: { dialogue: DialogueName } | { custom_text: string }) {
    if (!session || sendingDialogue || Date.now() - lastReactionAt.current < 650) return;
    lastReactionAt.current = Date.now();
    setSendingDialogue(true);
    try {
      await api.dialogue(session.gameId, message);
      if ('custom_text' in message) setCustomDialogue('');
    } catch (cause) {
      await handleRequestError(cause);
    } finally {
      setSendingDialogue(false);
    }
  }

  async function leaveTable() {
    if (!session) return;
    setBusy(true);
    try {
      await api.leave(session.gameId);
      setSession(null);
      setRoom(null);
      setGame(null);
      setConfirmQuit(false);
      setScreen('menu');
    } catch (cause) {
      await handleRequestError(cause);
    } finally {
      setBusy(false);
    }
  }

  function accountChip() {
    if (auth.status === 'signed_in') {
      const profile = auth.profile;
      return (
        <div className="account-chip">
          {profile.picture ? (
            <img src={profile.picture} alt="" referrerPolicy="no-referrer" />
          ) : (
            <span className="account-initial">{profile.display_name.slice(0, 1).toUpperCase()}</span>
          )}
          <b>{profile.display_name}</b>
          <button onClick={() => void signOut()}>SIGN OUT</button>
        </div>
      );
    }
    if (auth.status === 'checking') {
      return <div className="account-chip" role="status">CHECKING SESSION…</div>;
    }
    return <button className="account-signin" onClick={() => requestEntry('profile')}>SIGN IN</button>;
  }

  const playUiSound = useRoyaleAudio(
    sound,
    (screen === 'game' && game?.status === 'playing')
      || screen === 'teen-patti'
      || screen === 'drawing-guess',
    game?.pile_size ?? 0,
    latestGameEvent?.at
      ? `${latestGameEvent.type}:${latestGameEvent.type === 'challenge' ? latestGameEvent.was_bluff ? 'bluff' : 'truth' : ''}:${latestGameEvent.at}`
      : '',
  );

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest('button:not(:disabled), a[href]');
      if (!control) return;
      playUiSound(control.classList.contains('gold') ? 'confirm' : 'tap');
    };
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, [playUiSound]);

  if (screen === 'splash') {
    return (
      <main className="splash">
        <div className="suits">♠ <i>♥</i> ♣ <i>♦</i></div>
        <h1>PLAY<span>ADDA</span></h1>
        <p>YOUR NEXT GAME STARTS HERE</p>
        <div className="loader"><b style={{ width: `${load}%` }} /></div>
        <small>SETTING UP THE LOBBY · {load}%</small>
        <footer>© 2026 PLAYADDA · ALL RIGHTS RESERVED</footer>
      </main>
    );
  }

  const back = <button className="back" onClick={() => setScreen('menu')}>← BACK</button>;

  if (screen === 'signin') {
    return (
      <main className="page signin-page">
        {back}
        <section className="signin-panel" aria-labelledby="signin-title">
          <span className="eyebrow">PLAYADDA</span>
          <h2 id="signin-title">TAKE A SEAT</h2>
          <p>Sign in to create or join a private table and see your match history.</p>
          {auth.status === 'signing_in' && <p role="status">Signing in…</p>}
          <GoogleSignIn
            onSigningIn={() => {
              if (signingIn.current) return;
              signingIn.current = true;
              setAuth({ status: 'signing_in' });
              setAuthError('');
            }}
            onSignedIn={(profile) => void signedIn(profile)}
            onError={(message, confirmedSignedOut) => {
              signingIn.current = false;
              setAuth(confirmedSignedOut ? { status: 'signed_out' } : { status: 'checking' });
              setAuthError(message);
            }}
          />
          {authError && <div className="err" role="alert">{authError}</div>}
          {auth.status === 'checking' && authError && (
            <button className="dark" onClick={() => void retrySessionCheck()}>RETRY SESSION CHECK</button>
          )}
          <button className="signin-back" onClick={() => { setAuthIntent(null); setScreen('menu'); }}>
            BACK TO MENU
          </button>
        </section>
      </main>
    );
  }

  if (screen === 'menu') {
    return (
      <main className="menu home-v2">
        <header className="home-top">
          <b className="home-logo">♠ PLAYADDA</b>
          <div className="menu-account">{accountChip()}</div>
        </header>
        <section className="home-hero">
          <div className="home-hero-copy">
            <span className="home-kicker">PRIVATE TABLES · PLAY WITH FRIENDS · FREE</span>
            <h1 className="home-title">PLAY<b>ADDA</b></h1>
            <p>Four classic table games in one place. Create a room, share the code, and start playing in seconds.</p>
            {authError && <div className="auth-status" role="status">{authError}</div>}
            {auth.status === 'checking' && authError && <button className="account-signin" onClick={() => void retrySessionCheck()}>RETRY SESSION CHECK</button>}
            <div className="home-cta">
              <button className="gold home-play" onClick={() => requestEntry('play')}>▶ PLAY NOW</button>
              <button className="dark" onClick={() => auth.status === 'signed_in' ? setScreen('friends') : requestEntry('friends')}>♧ FRIENDS &amp; INVITES</button>
            </div>
          </div>
          <div className="home-fan" aria-hidden="true">
            {[['A', '♠'], ['K', '♥'], ['Q', '♣'], ['J', '♦'], ['10', '♠']].map(([rank, suit], index) => (
              <span key={rank} className={`home-fan-card${'♥♦'.includes(suit) ? ' red' : ''}`} style={{ ['--i' as any]: index }}><small>{rank}</small><b>{suit}</b></span>
            ))}
          </div>
        </section>
        <section className="home-games" aria-label="Games">
          {[
            ['♠', 'Bluff Royale', 'Claim it, sell it, call the bluff.', '2–8 players'],
            ['♛', 'Teen Patti', 'Three-card showdowns with virtual coins.', '2–8 players'],
            ['✎', 'Draw & Guess', 'Sketch the secret word before time runs out.', '2–8 players'],
            ['♦', 'Seep', 'Build houses, sweep the floor, win the match.', '2 or 4 players'],
          ].map(([icon, name, text, players]) => (
            <button key={name} className="home-game" onClick={() => requestEntry('play')}>
              <i>{icon}</i>
              <h3>{name}</h3>
              <p>{text}</p>
              <small>{players}</small>
            </button>
          ))}
        </section>
        <div className="home-links">
          <button onClick={() => auth.status === 'signed_in' ? void openProfile() : requestEntry('profile')}>♙ <span>MY PROFILE</span></button>
          <button onClick={() => setScreen('rules')}>▤ <span>HOW TO PLAY</span></button>
          <button onClick={() => requestEntry('history')}>◷ <span>PREVIOUS GAMES</span></button>
          <button onClick={() => setScreen('guide')}>♛ <span>ABOUT</span></button>
          <button onClick={() => setScreen('options')}>⚙ <span>OPTIONS</span></button>
        </div>
        <section className="home-extras">
          <section className="feedback-panel" aria-labelledby="feedback-title">
            <h2 id="feedback-title">FEEDBACK</h2>
            <p>Tell us what’s working or what we can improve.</p>
            <form onSubmit={(event) => void sendFeedback(event)}>
              <textarea
                aria-label="Your feedback"
                minLength={10}
                maxLength={3000}
                placeholder="Share your feedback (10–3000 characters)"
                value={feedbackText}
                onChange={(event) => setFeedbackText(event.target.value)}
                required
              />
              <button type="submit" disabled={feedbackSending || feedbackText.trim().length < 10}>
                {feedbackSending ? 'SENDING…' : 'SEND FEEDBACK'}
              </button>
            </form>
            {feedbackStatus && <p className="feedback-status" role="status">{feedbackStatus}</p>}
          </section>
          {analyticsSummary && (
            <section className="analytics-panel" aria-label="Private site analytics">
              <h2>SITE ACTIVITY</h2>
              <p>{analyticsSummary.total_visits} page visits · {analyticsSummary.total_sign_ins} sign-ins · {analyticsSummary.registered_accounts} accounts</p>
              <small>Aggregate totals only. Visitor emails and IP addresses are not included.</small>
            </section>
          )}
          <small className="privacy-note">We count anonymous page visits. Sign-in emails are not used for traffic analytics.</small>
        </section>
        <footer>PLAYADDA · v0.9 · © 2026</footer>
      </main>
    );
  }

  if (screen === 'friends') {
    return (
      <FriendsHub
        onBack={() => setScreen('menu')}
        onEnterRoom={(gameType, roomCode) => {
          setCode(roomCode);
          setScreen(
            gameType === 'teen_patti'
              ? 'teen-patti'
                : gameType === 'drawing_guess' ? 'drawing-guess' : gameType === 'seep' ? 'seep' : 'play',
          );
        }}
      />
    );
  }

  if (screen === 'games') {
    return (
      <main className="page games-page">
        {back}
        <section>
          <span className="eyebrow">CHOOSE YOUR TABLE</span>
          <h2>SELECT A GAME</h2>
          <div className="game-catalog">
            <article className="game-card">
              <span className="game-card-icon">♠</span>
              <h3>BLUFF ROYALE</h3>
              <p>Read the table, sell the lie, and catch the bluff.</p>
              <button className="gold" onClick={() => setScreen('play')}>PLAY BLUFF</button>
            </article>
            <article className="game-card teen-patti-card">
              <span className="game-card-icon">♛</span>
              <h3>TEEN PATTI</h3>
              <p>Three-card showdowns. Virtual coins only. No real-money gambling.</p>
              <button className="gold" onClick={() => setScreen('teen-patti')}>PLAY TEEN PATTI</button>
            </article>
            <article className="game-card drawing-game-card">
              <span className="game-card-icon">✎</span>
              <h3>DRAW &amp; GUESS</h3>
              <p>Sketch the secret prompt, race to guess, and rate each masterpiece.</p>
              <button className="gold" onClick={() => setScreen('drawing-guess')}>PLAY DRAW &amp; GUESS</button>
            </article>
            <article className="game-card seep-game-card">
              <span className="game-card-icon">♠</span>
              <h3>SEEP</h3>
              <p>Build houses, sweep the floor, and win the match with a partner or head-to-head.</p>
              <button className="gold" onClick={() => setScreen('seep')}>PLAY SEEP</button>
            </article>
          </div>
        </section>
      </main>
    );
  }

  if (screen === 'profile') {
    return (
      <main className="page profile-page">
        {back}{accountChip()}
        <section className="profile-panel">
          <span className="eyebrow">YOUR PLAYER CARD</span>
          <h2>PROFILE</h2>
          {profileData && (
            <>
              <div className="profile-identity">
                {profileData.picture
                  ? <img src={profileData.picture} alt="" referrerPolicy="no-referrer" />
                  : <span>{profileData.display_name.slice(0, 1).toUpperCase()}</span>}
                <div><b>{profileData.display_name}</b><small>{profileData.status || 'Ready for the next table'}</small></div>
              </div>
              <form className="profile-form" onSubmit={(event) => void saveProfile(event)}>
                <label>DISPLAY NAME<input value={profileName} maxLength={120} required onChange={(event) => setProfileName(event.target.value)} /></label>
                <label>STATUS<input value={profileStatus} maxLength={80} placeholder="A short line about you" onChange={(event) => setProfileStatus(event.target.value)} /></label>
                <label>GOOGLE EMAIL<input value={profileData.email} readOnly aria-readonly="true" /><small>Verified by Google and read-only.</small></label>
                <button className="gold" type="submit" disabled={profileSaving || !profileName.trim()}>{profileSaving ? 'SAVING…' : 'SAVE PROFILE'}</button>
              </form>
              <div className="profile-stats">
                <article><b>{profileData.stats.games_played}</b><span>GAMES PLAYED</span></article>
                <article><b>{profileData.stats.bluff_wins}</b><span>BLUFF WINS</span></article>
                <article><b>{profileData.stats.teen_patti_games}</b><span>TEEN PATTI GAMES</span></article>
                <article><b>{profileData.stats.teen_patti_wins}</b><span>TEEN PATTI WINS</span></article>
                <article><b>{profileData.stats.teen_patti_won}</b><span>COINS WON</span></article>
                <article><b>{profileData.stats.teen_patti_lost}</b><span>COINS LOST</span></article>
                <article><b>{profileData.stats.teen_patti_net > 0 ? '+' : ''}{profileData.stats.teen_patti_net}</b><span>NET COINS</span></article>
                <article><b>{profileData.stats.teen_patti_top_up_coins}</b><span>FREE TOP-UP COINS</span></article>
                <article><b>{profileData.stats.drawing_guess_games || 0}</b><span>DRAW &amp; GUESS GAMES</span></article>
                <article><b>{profileData.stats.drawing_guess_wins || 0}</b><span>DRAW &amp; GUESS WINS</span></article>
              </div>
              <button className="dark" onClick={() => void openHistory()}>VIEW GAME HISTORY</button>
            </>
          )}
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (screen === 'rules') {
    return (
      <main className="page">
        {back}{accountChip()}
        <section>
          <h2>HOW TO PLAY</h2>
          <h3 className="rules-game-heading">BLUFF</h3>
          <div className="rules">
            <article><b>01</b><h3>OPEN THE ROUND</h3><p>The player holding A♠ opens the first round. A new-round starter chooses any rank and places one or more cards face-down.</p></article>
            <article><b>02</b><h3>KEEP THE CLAIM</h3><p>The claimed rank stays fixed for the whole round. On your turn add cards under that claim, call bluff on the latest contribution, or skip.</p></article>
            <article><b>03</b><h3>CALL THE LIE</h3><p>Only the latest contribution is revealed. If it was false, that player takes the entire accumulated pile. If it was true, the challenger takes everything.</p></article>
            <article><b>04</b><h3>SKIPS</h3><p>A new play resets skips. In a two-player round, the other player's skip returns control to the contributor, who may add cards or close the round. With 3+ active players, when every other active player skips, discard the pile and let the latest contributor open a new round.</p></article>
            <article><b>05</b><h3>FINISH</h3><p>Empty your hand to finish. Your final play remains challengeable. Finished players leave turn rotation and the remaining players continue for positions.</p></article>
            <article><b>25</b><h3>SECONDS</h3><p>Every turn has 25 seconds. Ordinary active-turn timeouts become skips. If a new-round starter times out before playing, or control returns to a contributor in a two-player round, the game pauses instead of choosing cards for them.</p></article>
          </div>
          <h3 className="rules-game-heading">TEEN PATTI · VIRTUAL COINS ONLY</h3>
          <div className="rules">
            <article><b>01</b><h3>START A MATCH</h3><p>The host selects 3, 5, or 10 hands. Each player starts with 20 virtual coins, pays a 1-coin boot per hand, and keeps the remaining balance between hands. A random player starts each hand; turns move clockwise.</p></article>
            <article><b>02</b><h3>BLIND OR SEEN</h3><p>Reveal your three cards privately whenever you want, or stay blind. Blind chaal costs half the current stake and is limited to two blind plays per player per hand. After that, see your cards or fold.</p></article>
            <article><b>03</b><h3>CHAAL &amp; DOUBLE</h3><p>The opening stake is 2 coins. Match it with CHAAL or choose DOUBLE to raise the stake for later turns. Seen players pay the full stake; blind players pay half.</p></article>
            <article><b>04</b><h3>REQUEST A SHOW</h3><p>With 3 or more players, request a private show against the next active player clockwise. Both pay their call amount; the weaker hand folds and only those two players see the cards and result. Each player may decline twice per hand. At heads-up, a show is forced and revealed to everyone.</p></article>
            <article><b>05</b><h3>HAND RANKS</h3><p>Strongest to weakest: Trail (three of a kind), Pure Sequence (suited run), Sequence (run), Color (same suit), Pair, then High Card. Results explain the comparison; exact ties go by table seat order.</p></article>
            <article><b>06</b><h3>MATCH COINS</h3><p>Each player can claim three free 20-coin top-ups for the whole match. They do not reset between hands. The recharge status dropdown shows each player’s top-ups and pot contribution. Coins have no cash value.</p></article>
          </div>
        </section>
      </main>
    );
  }

  if (screen === 'guide') {
    return (
      <main className="page">
        {back}{accountChip()}
        <section className="platform-guide">
          <span className="eyebrow">WELCOME TO THE TABLE</span>
          <h2>YOUR GUIDE</h2>
          <div className="guide-steps">
            <article><b>01 · TAKE A SEAT</b><p>Sign in, choose your table name, and create a private room or join a friend's room code.</p></article>
            <article><b>02 · PICK YOUR DECKS</b><p>The host can choose one, two, or three standard decks when creating a room. Everyone gets a bigger hand as decks increase.</p></article>
            <article><b>03 · PLAY THE TABLE</b><p>The A♠ holder opens the first round. Make your claim, read the table, call a bluff, and be the first to empty your hand.</p></article>
            <article><b>04 · KEEP IT ROYALE</b><p>Use reactions and table talk, watch the turn timer, and check the leaderboard when the match is settled.</p></article>
          </div>
          <div className="creator-card">
            <span className="eyebrow">BUILT BY</span>
            <h3>Archit Dogra</h3>
            <a href="mailto:architdogra07@gmail.com">architdogra07@gmail.com</a>
            <a href="https://github.com/Archit0720" target="_blank" rel="noreferrer">GitHub · @Archit0720</a>
          </div>
        </section>
      </main>
    );
  }

  if (screen === 'options') {
    return (
      <main className="page">
        {back}{accountChip()}
        <section className="settings">
          <h2>OPTIONS</h2>
          <label>PLAYER NAME<input value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} /></label>
          <div><span>SOUND &amp; TABLE CUES<small>Original ambient tones, actions, and button clicks</small></span><button className={sound ? 'toggle on' : 'toggle'} onClick={() => { setSound(!sound); localStorage.setItem('br_sound', sound ? 'off' : 'on'); }}>{sound ? 'ON' : 'OFF'}</button></div>
          <div><span>TABLE ANIMATIONS<small>Glow and card motion</small></span><button className={motion ? 'toggle on' : 'toggle'} onClick={() => { setMotion(!motion); localStorage.setItem('br_motion', motion ? 'off' : 'on'); }}>{motion ? 'ON' : 'OFF'}</button></div>
        </section>
      </main>
    );
  }

  if (screen === 'history') {
    return (
      <main className="page">
        {back}{accountChip()}
        <section>
          <h2>MY MATCHES</h2>
          {error && <div className="err" role="alert">{error}</div>}
          {history.length ? history.map((match: any, index: number) => (
            <div className="history" key={index}>
              <b>{match.game_type === 'teen_patti' ? 'TEEN PATTI' : match.game_type === 'drawing_guess' ? 'DRAW & GUESS' : 'BLUFF'} · ROOM {match.room_code}</b>
              <span>{new Date(match.finished_at).toLocaleString()}</span>
              <div>{match.standings.map((id: string, place: number) => (
                <em key={id}>{ord(place + 1)} · {match.players.find((player: any) => player.id === id)?.name}</em>
              ))}</div>
              {match.game_type === 'teen_patti' && match.my_game_data && (
                <small className="history-coins">
                  Your top-ups: {match.my_game_data.top_up_coins} coins · won: {match.my_game_data.payout} · net: {match.my_game_data.net > 0 ? '+' : ''}{match.my_game_data.net}
                </small>
              )}
              {match.game_type === 'drawing_guess' && match.my_game_data && (
                <small className="history-coins">
                  Your score: {match.my_game_data.score} points · drawings: {match.my_game_data.turns_drawn} · average rating: {match.my_game_data.average_rating ?? '—'}
                </small>
              )}
            </div>
          )) : !error && <div className="empty">No completed matches found for your account.</div>}
        </section>
      </main>
    );
  }

  if (screen === 'play') {
    return (
      <main className="page">
        {back}{accountChip()}
        <section className="join">
          <h2>CREATE OR JOIN TABLE</h2>
          <label>PLAYER NAME<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Your table name" /></label>
          <label className="deck-select">NUMBER OF DECKS
            <select value={deckCount} onChange={(event) => setDeckCount(Number(event.target.value))}>
              <option value={1}>1 deck · Standard</option>
              <option value={2}>2 decks · Bigger hands</option>
              <option value={3}>3 decks · Maximum chaos</option>
            </select>
            <small>For rooms you create only. Joining uses the host's deck choice; one deck is the default.</small>
          </label>
          <button className="gold" disabled={!name.trim() || busy} onClick={() => void run(async () => {
            saveName();
            const created = await api.create(name, deckCount);
            setSession({ gameId: created.game_id, playerId: created.player_id, name: created.player_name });
            setScreen('lobby');
          })}>CREATE PRIVATE TABLE</button>
          <div className="or">OR JOIN A TABLE</div>
          <input className="code" value={code} maxLength={5} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ROOM CODE" />
          <button className="dark" disabled={!name.trim() || code.length < 5 || busy} onClick={() => void run(async () => {
            saveName();
            const joined = await api.join(code, name);
            setSession({ gameId: joined.game_id, playerId: joined.player_id, name: joined.player_name, spectating: false });
            setScreen('lobby');
          })}>JOIN TABLE</button>
          <button className="spectate-button" disabled={code.length < 5 || busy} onClick={() => void run(async () => {
            const joined = await api.spectate(code);
            setSession({ gameId: joined.game_id, playerId: '', name, spectating: true });
            setScreen(joined.status === 'waiting' ? 'lobby' : 'game');
          })}>JOIN AS SPECTATOR</button>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (screen === 'teen-patti') {
    return (
      <TeenPatti
        initialName={name || (auth.status === 'signed_in' ? auth.profile.display_name : '')}
        initialCode={code}
        playSound={playUiSound}
        onExit={() => setScreen('games')}
      />
    );
  }

  if (screen === 'drawing-guess') {
    return (
      <DrawingGuess
        initialName={name || (auth.status === 'signed_in' ? auth.profile.display_name : '')}
        initialCode={code}
        playSound={playUiSound}
        onExit={() => setScreen('games')}
      />
    );
  }

  if (screen === 'seep') {
    return (
      <Seep
        initialName={name || (auth.status === 'signed_in' ? auth.profile.display_name : '')}
        initialCode={code}
        playSound={playUiSound}
        onExit={() => setScreen('games')}
      />
    );
  }

  if (screen === 'lobby' && session) {
    return (
      <main className="page casino">
        {session.spectating ? (
          <button className="back" disabled={busy} onClick={() => void leaveSpectating()}>← LEAVE SPECTATING</button>
        ) : back}{accountChip()}
        <section className="lobby">
          <span className="eyebrow">PRIVATE TABLE</span>
          <h2>{session.gameId}</h2>
          <p>Invite players with this room code</p>
          {!session.spectating && <RoomInvitePanel gameType="bluff" roomCode={session.gameId} />}
          <div className="seats">
            {room?.players.map((player: any, index: number) => (
              <div className={`seat${player.forfeited ? ' forfeited' : ''}`} key={player.id}>
                <div className="seat-avatar">{player.picture ? <img src={player.picture} alt="" referrerPolicy="no-referrer" /> : player.name[0]?.toUpperCase()}</div>
                <b>{player.name}</b>
                <small>{player.forfeited ? 'REMOVED' : player.on_hold ? 'ON HOLD' : player.presence === 'left' ? 'LEFT' : index === 0 ? 'HOST' : 'READY'}</small>
                {room?.is_host && player.id !== session.playerId && !player.forfeited && (
                  <button className="kick-player" type="button" disabled={busy} onClick={() => {
                    if (window.confirm(`Remove ${player.name} from this room?`)) {
                      void run(() => api.kick(session.gameId, player.id));
                    }
                  }}>REMOVE</button>
                )}
              </div>
            ))}
            {Array.from({ length: Math.max(0, 8 - (room?.players.length || 0)) }).map((_, index) => (
              <div className="seat vacant" key={index}><div>+</div><b>OPEN SEAT</b><small>WAITING</small></div>
            ))}
          </div>
          <SpectatorList names={room?.spectators} className="bluff-spectator-list" />
          {session.spectating ? (
            <p className="waiting-host" role="status">SPECTATING · WAITING FOR THE HOST TO START</p>
          ) : room?.is_host ? (
            <button className="gold" disabled={(room?.players.length || 0) < 2 || busy} onClick={() => void run(() => api.start(session.gameId))}>
              {busy ? 'STARTING…' : `START GAME · ${room?.deck_count || 1} ${(room?.deck_count || 1) === 1 ? 'DECK' : 'DECKS'}`}
            </button>
          ) : (
            <p className="waiting-host" role="status">WAITING FOR THE HOST TO START</p>
          )}
          <small>{room?.deck_count || 1} {(room?.deck_count || 1) === 1 ? 'deck' : 'decks'} · up to 8 seats · 25-second turns · A♠ opens</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (screen === 'game' && session && game) {
    if (game.status === 'finished') {
      return (
        <main className="page casino">
          {session.spectating ? (
            <button className="back" disabled={busy} onClick={() => void leaveSpectating()}>← LEAVE SPECTATING</button>
          ) : null}
          {accountChip()}
          <section className="results">
            <SpectatorList names={room?.spectators} className="bluff-spectator-list" />
            <span className="eyebrow">FINAL TABLE</span><h2>STANDINGS</h2>
            {game.finishing_order.map((id: string, index: number) => {
              const player = game.players.find((item: any) => item.id === id);
              return (
                <article className={`leader-row place-${index + 1}`} key={id}>
                  <b className="leader-rank">{index < 3 ? ['♛', '♜', '♜'][index] : ord(index + 1)}</b>
                  <div className="leader-avatar">{player?.picture ? <img src={player.picture} alt="" referrerPolicy="no-referrer" /> : player?.name?.slice(0, 1).toUpperCase()}</div>
                  <span>{player?.name}</span>
                  {id === session.playerId && <em>YOU</em>}
                  {index === 0 && <strong>CHAMPION</strong>}
                </article>
              );
            })}
            <p className="leader-caption">The cards have spoken. The table remembers.</p>
            <button className="gold" onClick={() => {
              if (session.spectating) {
                void leaveSpectating();
              } else {
                setSession(null);
                setRoom(null);
                setGame(null);
                setScreen('menu');
              }
            }}>{session.spectating ? 'LEAVE SPECTATING' : 'RETURN TO MENU'}</button>
          </section>
        </main>
      );
    }

    const turn = !session.spectating && game.current_player_id === session.playerId;
    const starter = turn && game.current_rank === null;
    const emoteOptions: { name: EmoteName; symbol: string; label: string }[] = [
      { name: 'laugh', symbol: '😂', label: 'Laugh' },
      { name: 'wow', symbol: '😮', label: 'Wow' },
      { name: 'clap', symbol: '👏', label: 'Clap' },
      { name: 'heart', symbol: '❤️', label: 'Heart' },
      { name: 'bluff', symbol: '🤥', label: 'Bluff' },
      { name: 'cool', symbol: '😎', label: 'Cool' },
      { name: 'fire', symbol: '🔥', label: 'Fire' },
      { name: 'crown', symbol: '👑', label: 'Crown' },
      { name: 'eyes', symbol: '👀', label: 'Eyes' },
      { name: 'sweat', symbol: '😅', label: 'Nervous' },
      { name: 'shrug', symbol: '🤷', label: 'Shrug' },
    ];
    const recentEmotes = (room?.recent_emotes || [])
      .filter((item: any) => Date.now() / 1000 - item.created_at < 30)
      .slice(0, 5)
      .reverse();
    const tableAnnouncement = announcement && describeEvent(announcement, game.players);
    const toggleCard = (index: number) => setSelected((current) =>
      current.includes(index) ? current.filter((item) => item !== index) : [...current, index],
    );
    return (
      <main className={`game ${motion ? 'motion' : ''}`}>
        <header>
          <div className="smallbrand">PLAYADDA · BLUFF</div>
          <div>TABLE <b>{session.gameId}</b></div>
          {accountChip()}
          {session.spectating ? (
            <button onClick={() => void leaveSpectating()}>← LEAVE SPECTATING</button>
          ) : (
            <button onClick={() => void run(() => game.paused ? api.resume(session.gameId, session.playerId) : api.pause(session.gameId, session.playerId))}>{game.paused ? '▶ RESUME' : 'Ⅱ PAUSE'}</button>
          )}
        </header>
        <SpectatorList names={room?.spectators} className="bluff-spectator-list" />
        <RoyaleTable game={game} playerId={session.playerId} motion={motion} />
        {!session.spectating && <RoomInvitePanel gameType="bluff" roomCode={session.gameId} />}
        {tableAnnouncement && (
          <div className={`table-announcement${tableAnnouncement.result ? ' result' : ''}`} role="status" aria-live="polite">
            <b>{tableAnnouncement.title}</b><span>{tableAnnouncement.detail}</span>
          </div>
        )}
        {reactionPopup && (
          <div key={reactionPopup.key} className="reaction-popup" role="status" aria-live="polite">
            <span>{reactionPopup.text}</span>
            <b>{reactionPopup.name}</b>
          </div>
        )}
        {room?.is_host && !session.spectating && (
          <section className="host-kick-bar" aria-label="Host player controls">
            <b>HOST CONTROLS</b>
            {game.players.filter((player: any) => player.id !== session.playerId && !player.forfeited && !player.position).map((player: any) => (
              <button key={player.id} type="button" disabled={busy} onClick={() => {
                if (window.confirm(`Remove ${player.name} from this game? They will forfeit.`)) {
                  void run(() => api.kick(session.gameId, player.id));
                }
              }}>REMOVE {player.name}</button>
            ))}
          </section>
        )}
        <section className="hud">
          <div className="message">
            {session.spectating ? <><b>SPECTATING TABLE {session.gameId}</b><span>Players’ hands are hidden. Enjoy the show.</span></> : game.paused ? <><b>TABLE ON HOLD</b><span>{game.players.find((player: any) => player.id === game.paused_by)?.name || 'The table'} paused the game.</span></> : starter ? <><b>YOU OPEN THE ROUND</b><span>Choose the rank you want everyone to claim.</span></> : turn ? <><b>YOUR MOVE</b><span>Play, challenge the latest claim, or skip.</span></> : <><b>{game.players.find((player: any) => player.id === game.current_player_id)?.name}'S TURN</b><span>Watch the table. Remember every claim.</span></>}
          </div>
          {starter && <div className="rankbar">{R.map((item) => <button key={item} className={item === rank ? 'selected' : ''} onClick={() => setRank(item)}>{item}</button>)}</div>}
          {session.spectating ? (
            <p className="spectating-notice">SPECTATING · Players’ hands are hidden</p>
          ) : <div className="cards">{game.your_hand.map((card: string, index: number) => {
            const suit = card.slice(-1);
            return <button key={`${card}-${index}`} disabled={!turn || game.paused} onClick={() => toggleCard(index)} className={`${'HD'.includes(suit) ? 'red' : ''} ${selected.includes(index) ? 'picked' : ''}`}><span>{card.slice(0, -1)}</span><b>{sym[suit]}</b></button>;
          })}</div>}
          {!session.spectating && <div className="actions">
            <button className="playbtn" disabled={!turn || game.paused || !selected.length} onClick={() => void run(async () => {
              await api.play(session.gameId, session.playerId, selected, starter ? rank : undefined);
              setSelected([]);
            })}>PLAY {selected.length || ''}</button>
            {game.available_actions.includes('challenge') && <button className="bluff" disabled={game.paused} onClick={() => void run(() => api.challenge(session.gameId, session.playerId))}>CALL BLUFF</button>}
            {game.available_actions.includes('skip') && <button className="skip" disabled={game.paused} onClick={() => void run(() => api.skip(session.gameId, session.playerId))}>SKIP</button>}
            {game.available_actions.includes('close_round') && <button className="skip" disabled={game.paused} onClick={() => void run(() => api.closeRound(session.gameId, session.playerId))}>CLOSE ROUND</button>}
          </div>}
          <div className="emote-bar" aria-label="Send an emote">
            {emoteOptions.map((option) => (
              <button
                key={option.name}
                type="button"
                aria-label={`Send ${option.label} emote`}
                title={option.label}
                disabled={sendingEmote || game.status !== 'playing' || game.paused}
                onClick={() => void sendEmote(option.name)}
              >
                {option.symbol}
              </button>
            ))}
          </div>
          <section className="table-chat" aria-label="Table chat and reactions">
            <div className="table-chat-heading"><b>TABLE CHAT</b><span>LAST FIVE</span></div>
            <div className="table-chat-feed" aria-live="polite" aria-relevant="additions text">
              {recentEmotes.length ? recentEmotes.map((item: any) => {
                const text = item.kind === 'dialogue'
                  ? dialogueOptions.find((option) => option.name === item.dialogue)?.label
                  : item.kind === 'custom'
                    ? item.custom_text
                    : item.kind === 'system'
                      ? item.system_event === 'kick' ? 'REMOVED BY HOST' : 'LEFT THE TABLE'
                      : emoteOptions.find((option) => option.name === item.emote)?.symbol;
                return (
                  <div key={`${item.player_id}-${item.created_at}`} className="table-chat-message">
                    <b>{game.players.find((player: any) => player.id === item.player_id)?.name || item.player_name || 'Player'}</b>
                    <span>{text || 'Reacted'}</span>
                  </div>
                );
              }) : <p className="table-chat-empty">No recent messages or reactions.</p>}
            </div>
            <div className="social-shortcuts">
              <button
                type="button"
                aria-expanded={socialPanel}
                onClick={() => setSocialPanel((current) => !current)}
              >{socialPanel ? '− HIDE TABLE TALK' : '▤ TABLE TALK'}</button>
            </div>
            {socialPanel && (
              <div className="dialogue-bar" aria-label="Send table talk">
                <div className="dialogue-presets">
                  {dialogueOptions.map((option) => (
                    <button key={option.name} type="button" disabled={sendingDialogue || game.paused} onClick={() => void sendDialogue({ dialogue: option.name })}>{option.label}</button>
                  ))}
                </div>
                <form className="custom-dialogue" onSubmit={(event) => {
                  event.preventDefault();
                  const text = customDialogue.trim();
                  if (text) void sendDialogue({ custom_text: text });
                }}>
                  <input
                    aria-label="Write custom table talk"
                    placeholder="Write your own line…"
                    maxLength={120}
                    value={customDialogue}
                    disabled={sendingDialogue || game.paused}
                    onChange={(event) => setCustomDialogue(event.target.value)}
                  />
                  <button type="submit" disabled={sendingDialogue || game.paused || !customDialogue.trim()}>SEND</button>
                  <small>{customDialogue.length}/120</small>
                </form>
              </div>
            )}
          </section>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
        {game.paused && (
          <div className="pause">
            {confirmQuit ? (
              <article className="pause-card">
                <h2>QUIT TO MENU?</h2>
                <p>Your seat stays visible as LEFT. Turns will continue using the normal timeout rules.</p>
                <button className="gold" disabled={busy} onClick={() => void leaveTable()}>{busy ? 'LEAVING…' : 'LEAVE TABLE'}</button>
                <button className="dark" onClick={() => setConfirmQuit(false)}>CANCEL</button>
              </article>
            ) : pausePanel === 'options' ? (
              <article className="pause-card pause-options">
                <span>Ⅱ TABLE PAUSED</span>
                <h2>OPTIONS</h2>
                <label>PLAYER NAME<input value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} /></label>
                <div><span>SOUND &amp; TABLE CUES</span><button className={sound ? 'toggle on' : 'toggle'} onClick={() => { setSound(!sound); localStorage.setItem('br_sound', sound ? 'off' : 'on'); }}>{sound ? 'ON' : 'OFF'}</button></div>
                <div><span>TABLE ANIMATIONS</span><button className={motion ? 'toggle on' : 'toggle'} onClick={() => { setMotion(!motion); localStorage.setItem('br_motion', motion ? 'off' : 'on'); }}>{motion ? 'ON' : 'OFF'}</button></div>
                <button className="dark" onClick={() => setPausePanel('menu')}>BACK TO PAUSE MENU</button>
              </article>
            ) : (
              <article className="pause-card">
                <div>Ⅱ</div>
                <h2>TABLE PAUSED</h2>
                <p>{game.paused_by === 'system' ? `Turn clock frozen at ${game.turn_seconds_left}s` : `${game.players.find((player: any) => player.id === game.paused_by)?.name || 'A player'} put the table on hold.`}</p>
                {(game.paused_by === session.playerId || game.paused_by === 'system' || room?.is_host || game.players.find((player: any) => player.id === game.paused_by)?.presence === 'left') ? (
                  <button className="gold" onClick={() => void run(() => api.resume(session.gameId, session.playerId))}>RESUME GAME</button>
                ) : (
                  <p className="waiting-host" role="status">WAITING FOR THE HOST OR PAUSING PLAYER</p>
                )}
                <button className="dark" onClick={() => setPausePanel('options')}>OPTIONS</button>
                <button className="quit-button" onClick={() => setConfirmQuit(true)}>QUIT TO MENU</button>
              </article>
            )}
          </div>
        )}
      </main>
    );
  }
  return <main className="splash"><h1>CONNECTING…</h1></main>;
}

createRoot(document.getElementById('root')!).render(<App />);
