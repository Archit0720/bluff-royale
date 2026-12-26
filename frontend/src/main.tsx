import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { ApiError, api } from './api';
import GoogleSignIn from './GoogleSignIn';
import FriendsHub from './FriendsHub';
import RoyaleTable from './RoyaleTable';
import RoomInvitePanel from './RoomInvitePanel';
import SpectatorList from './SpectatorList';
import PlayerActionMenu from './PlayerActionMenu';
import QuickMatchLobby from './QuickMatchLobby';
import { BluffReveal, Confetti, ConfirmDialog, DealIntro, Podium, cardLabel, usePrefersReducedMotion, type RevealData } from './BluffEffects';
import './bluff.css';
import TeenPatti from './TeenPatti';
import DrawingGuess from './DrawingGuess';
import DraggableChatLauncher from './DraggableChatLauncher';
import Seep from './Seep';
import { useRoyaleAudio } from './royale-audio';
import HomeBackdrop from './HomeBackdrop';
import AdminLogs from './AdminLogs';
import PlayerCardView, { ShareCardButton, SkillRadar } from './PlayerCard';
import { toCardData } from './playerCardImage';
import { FREE_AVATARS, type AvatarId } from './freeAvatars';
import { haptic, setHapticsEnabled } from './haptics';
import AppUpdatePrompt from './AppUpdatePrompt';
import './style.css';
import './entry-flow.css';
import './polish.css';
import './home.css';
import './backdrop.css';
import './upgrade.css';
import './mobile-shell.css';

type Screen =
  | 'splash'
  | 'menu'
  | 'games'
  | 'signin'
  | 'profile'
  | 'stats'
  | 'friends'
  | 'teen-patti'
  | 'drawing-guess'
  | 'seep'
  | 'play'
  | 'rules'
  | 'options'
  | 'history'
  | 'announcements'
  | 'support'
  | 'logs'
  | 'game-entry'
  | 'guide'
  | 'lobby'
  | 'game';
type Session = { gameId: string; playerId: string; name: string; spectating?: boolean };
type GameType = 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep';
type InviteTarget = { gameType: GameType; roomCode: string; screen: 'play' | 'teen-patti' | 'drawing-guess' | 'seep' };
type Profile = { display_name: string; picture: string | null; google_picture?: string | null; avatar_id?: AvatarId | null; status?: string; city?: string; username?: string | null; username_set?: boolean; guest?: boolean };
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
  | { status: 'signed_in'; profile: Profile }
  | { status: 'guest'; profile: Profile };

function authStateForProfile(profile: Profile): AuthState {
  return profile.guest
    ? { status: 'guest', profile }
    : { status: 'signed_in', profile };
}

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
  { name: 'arre_bhai', label: 'Dimaag laga dost, confidence ko petrol pump pe chhod ke aaya kya?' },
  { name: 'kya_scene', label: 'Kya scene hai? Love day ki planning ya next card ki guarantee?' },
  { name: 'filmi_bluff', label: 'Aise bluff mat maro, plot bhi confused ho gaya.' },
  { name: 'chai_break', label: 'Chai garam hai, lekin tera haal bilkul thanda.' },
  { name: 'seedha_bol', label: 'Seedha bol dost, cards ne already de di hai secret.' },
  { name: 'wah_ustad', label: 'Bhai, calculator bhi keh raha hai: yeh calculation suspicious hai.' },
  { name: 'dimaag_laga', label: 'Dimaag laga raha hoon, par tu pehle hi out of coverage lag raha hai.' },
  { name: 'jugaad_pro', label: 'Jugaad senior hai, par bluff junior category ka lag raha hai.' },
  { name: 'balle_balle', label: 'Full confidence, zero supporting documents.' },
  { name: 'shabaash_sher', label: 'Nice try. Next time plot thoda serious rakhein.' },
  { name: 'rangey_haath', label: 'Pakda gaya dost, ab koi “network issue” mat bolna.' },
  { name: 'kya_baat', label: 'Kya move tha bhai… bilkul accidental masterpiece.' },
  { name: 'boss_move', label: 'Boss wali entry thi, intern wali result hai.' },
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
  const configuredApkUrl = import.meta.env.VITE_ANDROID_APK_URL?.trim() || '';
  const androidApkUrl = configuredApkUrl.startsWith('https://') ? configuredApkUrl : '';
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
  const [splashReady, setSplashReady] = useState(false);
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
  const [authIntent, setAuthIntent] = useState<'play' | 'history' | 'profile' | 'stats' | 'friends' | 'invite' | null>(null);
  const [returnScreen, setReturnScreen] = useState<Screen>('menu');
  const [busy, setBusy] = useState(false);
  const [pausePanel, setPausePanel] = useState<'menu' | 'options'>('menu');
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [sendingEmote, setSendingEmote] = useState(false);
  const [sendingDialogue, setSendingDialogue] = useState(false);
  const [dealIntro, setDealIntro] = useState(false);
  const [reveal, setReveal] = useState<RevealData | null>(null);
  const [shake, setShake] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const [bluffConfirm, setBluffConfirm] = useState<null | { title: string; body: string; label: string; run: () => Promise<any> | void }>(null);
  const [flyers, setFlyers] = useState<{ id: number; x: number; y: number; dx: number; dy: number; label: string; red: boolean }[]>([]);
  const [playingAgain, setPlayingAgain] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const [customDialogue, setCustomDialogue] = useState('');
  const [announcement, setAnnouncement] = useState<any>(null);
  const [reactionPopup, setReactionPopup] = useState<{ key: string; name: string; text: string } | null>(null);
  const [sound, setSound] = useState(localStorage.getItem('br_sound') !== 'off');
  const [motion, setMotion] = useState(localStorage.getItem('br_motion') !== 'off');
  const [haptics, setHaptics] = useState(localStorage.getItem('br_haptics') !== 'off');
  const [homeTab, setHomeTab] = useState<'stage' | 'history' | 'rules'>('stage');
  const [gameEntryType, setGameEntryType] = useState<'bluff' | 'teen_patti' | 'drawing_guess' | 'seep'>('bluff');
  const [autoQuick, setAutoQuick] = useState(false);
  const [musicVol, setMusicVol] = useState(() => Number(localStorage.getItem('br_music_vol') ?? 60));
  const [sfxVol, setSfxVol] = useState(() => Number(localStorage.getItem('br_sfx_vol') ?? 80));
  const [usernameSetup, setUsernameSetup] = useState('');
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [friendsOnline, setFriendsOnline] = useState(0);
  const [friendRequests, setFriendRequests] = useState(0);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [unreadAnnouncements, setUnreadAnnouncements] = useState(0);
  const [announcementPopup, setAnnouncementPopup] = useState<any | null>(null);
  const [updatePromptOpen, setUpdatePromptOpen] = useState(false);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementMessage, setAnnouncementMessage] = useState('');
  const [announcementPinned, setAnnouncementPinned] = useState(false);
  const [announcementSaving, setAnnouncementSaving] = useState(false);
  const [logsPeriod, setLogsPeriod] = useState<'today' | 'week' | 'month' | 'year'>('today');
  const [logsData, setLogsData] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [profileData, setProfileData] = useState<any>(null);
  const [friendLeaderboard, setFriendLeaderboard] = useState<any[]>([]);
  const [statsLoading, setStatsLoading] = useState(false);
  const [leaderboardGame, setLeaderboardGame] = useState<'all' | 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep'>('all');
  const [profileName, setProfileName] = useState('');
  const [profileStatus, setProfileStatus] = useState('');
  const [profileCity, setProfileCity] = useState('');
  const [profileAvatarId, setProfileAvatarId] = useState<AvatarId | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackStatus, setFeedbackStatus] = useState('');
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [analyticsSummary, setAnalyticsSummary] = useState<any>(null);
  const signingIn = useRef(false);
  const pendingAction = useRef<(() => Promise<any>) | null>(null);
  const lastReactionAt = useRef(0);
  const latestReactionAt = useRef<number | null>(null);
  const announcementPopupsShown = useRef(new Set<string>());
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
    if (!announcementPopup || updatePromptOpen || screen !== 'menu') return;
    const timer = window.setTimeout(() => setAnnouncementPopup(null), 5200);
    return () => window.clearTimeout(timer);
  }, [announcementPopup, updatePromptOpen, screen]);

  useEffect(() => {
    const handleUpdatePrompt = (event: Event) => {
      setUpdatePromptOpen((event as CustomEvent<boolean>).detail === true);
    };
    window.addEventListener('playadda:update-prompt', handleUpdatePrompt);
    return () => window.removeEventListener('playadda:update-prompt', handleUpdatePrompt);
  }, []);

  useEffect(() => {
    const visible = Boolean(screen === 'menu' && announcementPopup && !updatePromptOpen);
    document.documentElement.dataset.announcementPopup = visible ? 'open' : 'closed';
    window.dispatchEvent(new CustomEvent('playadda:announcement-popup', { detail: visible }));
    return () => {
      delete document.documentElement.dataset.announcementPopup;
    };
  }, [announcementPopup, updatePromptOpen, screen]);

  useEffect(() => {
    if (!downloadMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDownloadMenuOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [downloadMenuOpen]);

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
    const text = newest.kind === 'report'
      ? `REPORT: ${newest.target_name} · ${newest.reason?.toUpperCase()}`
      : newest.kind === 'dialogue'
      ? dialogueOptions.find((option) => option.name === newest.dialogue)?.label
      : newest.kind === 'custom'
        ? newest.custom_text
        : newest.kind === 'system'
          ? newest.system_event === 'kick' ? 'REMOVED BY HOST' : 'LEFT THE TABLE'
          : emotePopupSymbols[newest.emote];
    setReactionPopup({ key, name: newest.kind === 'report' ? 'MODERATION NOTICE' : name, text: text || 'Reacted' });
  }, [room?.recent_emotes, game?.players]);

  useEffect(() => {
    if (!reactionPopup) return;
    const timer = window.setTimeout(() => setReactionPopup(null), 3200);
    return () => window.clearTimeout(timer);
  }, [reactionPopup]);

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
          setAuth(authStateForProfile(profile));
          if (profile.guest) setName(profile.display_name);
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
      if (authIntent === 'invite') {
        setReturnScreen(inviteTarget?.screen || 'menu');
      }
      setScreen(authIntent === 'profile' ? 'profile' : 'signin');
      return;
    }
    if (auth.status === 'guest') {
      const intent = authIntent;
      setAuthIntent(null);
      if (intent === 'play') {
        setScreen(returnScreen === 'game-entry' ? 'game-entry' : 'games');
      } else if (intent === 'invite') {
        setScreen(inviteTarget?.screen || 'menu');
      } else if (intent === 'profile') {
        setScreen('profile');
      } else if (intent === 'stats') {
        setScreen('stats');
      } else {
        setScreen('signin');
      }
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
    } else if (intent === 'stats') {
      void openStats();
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
          window.setTimeout(() => setSplashReady(true), 350);
          return 100;
        }
        return Math.min(100, value + 7);
      });
    }, 80);
    return () => window.clearInterval(timer);
  }, [inviteTarget]);

  useEffect(() => {
    if (!splashReady || Capacitor.isNativePlatform()) return;
    setScreen((current) => current === 'splash'
      ? inviteTarget?.screen || (auth.status === 'signed_out' ? 'signin' : 'menu')
      : current);
  }, [auth.status, inviteTarget, splashReady]);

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
    let nextRoom: any;
    let lastCause: unknown;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        nextRoom = await api.room(session.gameId);
        lastCause = null;
        break;
      } catch (cause) {
        lastCause = cause;
        if (
          cause instanceof ApiError
          && (cause.status === 404 || cause.status === 502 || cause.status === 503)
          && attempt < 3
        ) {
          setError('Reconnecting to the table…');
          await new Promise((resolve) => window.setTimeout(resolve, 700 * (attempt + 1)));
          continue;
        }
        throw cause;
      }
    }
    if (!nextRoom) throw lastCause;
    setError('');
    setRoom(nextRoom);
    if (nextRoom.status !== 'waiting') {
      const nextGame = await api.state(session.gameId, session.playerId);
      setGame(nextGame);
      if (screen === 'lobby') {
        setDealIntro(true);
        setScreen('game');
      }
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

  async function openMenuHistory() {
    if (auth.status !== 'signed_in') {
      requestEntry('history');
      return;
    }
    setHomeTab('history');
    setError('');
    try {
      setHistory(await api.history());
    } catch (cause) {
      await handleRequestError(cause, async () => setHistory(await api.history()));
    }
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

  async function saveUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (usernameSaving) return;
    setUsernameSaving(true);
    setError('');
    try {
      const profile = await api.setupUsername(usernameSetup);
      setProfileData(profile);
      setProfileName(profile.display_name);
      setProfileStatus(profile.status || '');
      setProfileCity(profile.city || '');
      setProfileAvatarId(profile.avatar_id || null);
      setAuth({ status: 'signed_in', profile: { display_name: profile.display_name, picture: profile.picture, status: profile.status, username: profile.username, username_set: true } });
      setName(profile.username);
    } catch (cause) {
      await handleRequestError(cause);
    } finally {
      setUsernameSaving(false);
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
      setProfileCity(profile.city || '');
      setProfileAvatarId(profile.avatar_id || null);
    } catch (cause) {
      await handleRequestError(cause, async () => {
        const profile = await api.profile();
        setProfileData(profile);
        setProfileName(profile.display_name);
        setProfileStatus(profile.status || '');
        setProfileAvatarId(profile.avatar_id || null);
      });
    }
  }

  async function openStats() {
    setError('');
    setScreen('stats');
    setReturnScreen('stats');
    if (auth.status !== 'signed_in') {
      setFriendLeaderboard([]);
      return;
    }
    setStatsLoading(true);
    try {
      const [profile, leaderboard] = await Promise.all([
        api.profile(),
        api.socialLeaderboard(),
      ]);
      setProfileData(profile);
      setFriendLeaderboard(leaderboard.leaderboard || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load your stats.');
      if (cause instanceof ApiError && cause.status === 401) {
        setAuth({ status: 'signed_out' });
        setScreen('signin');
      }
    } finally {
      setStatsLoading(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (profileSaving) return;
    setProfileSaving(true);
    setError('');
    try {
      const profile = await api.updateProfile(profileName, profileStatus, profileAvatarId, profileCity);
      setProfileData(profile);
      setProfileName(profile.display_name);
      setProfileStatus(profile.status || '');
      setProfileCity(profile.city || '');
      setProfileAvatarId(profile.avatar_id || null);
      if (auth.status === 'signed_in') {
        setAuth({
          ...auth,
          profile: {
            ...auth.profile,
            display_name: profile.display_name,
            picture: profile.picture,
            avatar_id: profile.avatar_id,
            city: profile.city,
          },
        });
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

  useEffect(() => {
    if (auth.status !== 'signed_in') {
      setFriendsOnline(0);
      return;
    }
    let active = true;
    const refreshFriends = () => api.social().then((data) => {
      if (active) {
        setFriendsOnline((data.friends || []).filter((friend: any) => friend.online).length);
        setFriendRequests(Number(data.incoming_request_count || 0));
      }
    }).catch(() => undefined);
    void refreshFriends();
    const interval = window.setInterval(refreshFriends, 30000);
    return () => { active = false; window.clearInterval(interval); };
  }, [auth.status]);

  useEffect(() => {
    if (auth.status !== 'signed_in') {
      setAnnouncements([]);
      setUnreadAnnouncements(0);
      setAnnouncementPopup(null);
      announcementPopupsShown.current.clear();
      return;
    }
    let active = true;
    const refreshAnnouncements = () => api.announcements().then((data) => {
      if (!active) return;
      setAnnouncements(data.announcements || []);
      setUnreadAnnouncements(Number(data.unread_count || 0));
      const newestUnread = (data.announcements || []).find((item: any) => !item.read);
      if (newestUnread) {
        const key = String(newestUnread.id ?? newestUnread.created_at ?? newestUnread.title);
        if (!announcementPopupsShown.current.has(key)) {
          announcementPopupsShown.current.add(key);
          setAnnouncementPopup(newestUnread);
        }
      }
    }).catch(() => undefined);
    void refreshAnnouncements();
    const interval = window.setInterval(refreshAnnouncements, 30000);
    return () => { active = false; window.clearInterval(interval); };
  }, [auth.status]);

  async function openAnnouncements() {
    setScreen('announcements');
    try {
      await api.readAnnouncements();
      setUnreadAnnouncements(0);
      setAnnouncementPopup(null);
      setAnnouncements((items) => items.map((item) => ({ ...item, read: true })));
    } catch (cause) {
      await handleRequestError(cause);
    }
  }

  useEffect(() => {
    if (screen !== 'logs' || auth.status !== 'signed_in') return;
    let active = true;
    api.adminLogs(logsPeriod).then((data) => {
      if (active) setLogsData(data);
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Failed to load logs.');
    });
    return () => { active = false; };
  }, [screen, logsPeriod, auth.status]);

  async function publishAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (announcementSaving) return;
    setAnnouncementSaving(true);
    setError('');
    try {
      await api.createAnnouncement(announcementTitle, announcementMessage, announcementPinned);
      setAnnouncementTitle('');
      setAnnouncementMessage('');
      setAnnouncementPinned(false);
      const data = await api.announcements();
      setAnnouncements(data.announcements || []);
    } catch (cause) {
      await handleRequestError(cause);
    } finally {
      setAnnouncementSaving(false);
    }
  }

  async function continueAsGuest() {
    setBusy(true);
    setAuthError('');
    try {
      const result = await api.guest();
      const profile: Profile = {
        display_name: result.display_name,
        picture: null,
        guest: true,
      };
      setAuth({ status: 'guest', profile });
      setName(profile.display_name);
      localStorage.setItem('br_name', profile.display_name);
      const intent = authIntent;
      setAuthIntent(null);
      if (intent === 'play') {
        setScreen(returnScreen === 'game-entry' ? 'game-entry' : 'games');
      } else if (intent === 'invite') {
        setScreen(inviteTarget?.screen || 'menu');
      } else if (intent === 'profile') {
        setScreen('profile');
      } else if (intent === 'stats') {
        setScreen('stats');
      } else {
        setScreen(returnScreen === 'signin' ? 'menu' : returnScreen);
      }
    } catch (cause) {
      setAuthError(cause instanceof Error ? cause.message : 'Could not start guest mode.');
    } finally {
      setBusy(false);
    }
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
    if (!authIntent) {
      if (!profile.username_set) {
        void openProfile();
      } else {
        setScreen(returnScreen);
      }
    }
  }

  async function retrySessionCheck() {
    setAuthError('Checking your session…');
    setAuth({ status: 'checking' });
    try {
      const profile = await checkSessionWithRetry((attempt) => {
        setAuthError(`The game server is waking up. Retrying session check (${attempt}/${SESSION_RETRY_DELAYS.length - 1})…`);
      });
      if (!profile) return;
      setAuth(authStateForProfile(profile));
      if (profile.guest) setName(profile.display_name);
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
      haptic(control.classList.contains('gold') ? 'confirm' : 'tap');
    };
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, [playUiSound]);

  useEffect(() => {
    document.documentElement.dataset.motion = motion ? 'on' : 'off';
  }, [motion]);

  useEffect(() => {
    if (screen !== 'teen-patti' && screen !== 'drawing-guess' && screen !== 'seep') setAutoQuick(false);
  }, [screen]);

  function changeVolume(kind: 'music' | 'sfx', value: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(value)));
    const nextMusic = kind === 'music' ? clamped : musicVol;
    const nextSfx = kind === 'sfx' ? clamped : sfxVol;
    if (kind === 'music') setMusicVol(clamped); else setSfxVol(clamped);
    try { localStorage.setItem(kind === 'music' ? 'br_music_vol' : 'br_sfx_vol', String(clamped)); } catch { /* storage unavailable */ }
    window.dispatchEvent(new CustomEvent('br-audio-settings', { detail: { music: nextMusic, sfx: nextSfx } }));
  }

  const fx = motion && !reducedMotion;
  const cue = (name: string) => (playUiSound as unknown as (n: string) => void)(name);
  const cueRef = useRef(cue);
  cueRef.current = cue;
  const turnLimit: number = game?.turn_limit_seconds || 25;
  const myTurnNow = !!session && !session.spectating && game?.status === 'playing'
    && game?.current_player_id === session.playerId && !game?.paused;
  const claimRankRef = useRef<string | null>(null);
  const eventBaseline = useRef<{ id: string; at: number } | null>(null);
  const prevPile = useRef<number | null>(null);
  const finishedFx = useRef('');
  const sawPlaying = useRef(false);
  const prevMyTurn = useRef(false);
  const chatBaseline = useRef<number | null>(null);

  useEffect(() => {
    if (game?.current_rank) claimRankRef.current = game.current_rank;
  }, [game?.current_rank]);

  useEffect(() => {
    if (myTurnNow && !prevMyTurn.current) {
      haptic('turn');
      cueRef.current('turn');
    }
    prevMyTurn.current = myTurnNow;
  }, [myTurnNow]);

  useEffect(() => {
    const left = game?.turn_seconds_left;
    if (!myTurnNow || typeof left !== 'number' || left > 5 || left <= 0) return;
    haptic(left <= 2 ? 'warning' : 'tick');
    cueRef.current('tick');
  }, [game?.turn_seconds_left, myTurnNow]);

  useEffect(() => {
    if (!game || game.status !== 'playing') {
      prevPile.current = null;
      return;
    }
    const before = prevPile.current;
    prevPile.current = game.pile_size;
    if (before !== null && game.pile_size > before) cueRef.current('card');
  }, [game?.pile_size, game?.status]);

  useEffect(() => {
    if (!session || !game) {
      eventBaseline.current = null;
      return;
    }
    const ev = latestGameEvent;
    if (!eventBaseline.current || eventBaseline.current.id !== session.gameId) {
      eventBaseline.current = { id: session.gameId, at: ev?.at ?? 0 };
      return;
    }
    if (!ev?.at || ev.at <= eventBaseline.current.at) return;
    eventBaseline.current.at = ev.at;
    if (ev.type !== 'challenge') return;
    // Keep the table calm: the regular result banner shows the outcome; just a soft cue here.
    haptic(ev.was_bluff ? 'reveal' : 'tap');
    cueRef.current(ev.was_bluff ? 'reveal' : 'correct');
    return undefined;
  }, [latestGameEvent?.at, session?.gameId, !!game]);

  useEffect(() => {
    if (!game || !session) {
      sawPlaying.current = false;
      return;
    }
    if (game.status === 'playing') sawPlaying.current = true;
    if (game.status !== 'finished' || !sawPlaying.current || finishedFx.current === session.gameId) return;
    finishedFx.current = session.gameId;
    if (session.spectating) return;
    const champion = game.finishing_order?.[0] === session.playerId;
    window.setTimeout(() => {
      haptic(champion ? 'win' : 'lose');
      cueRef.current(champion ? 'win' : 'lose');
    }, reveal ? 4200 : 300);
  }, [game?.status, session?.gameId]);

  useEffect(() => {
    if (!dealIntro) return;
    setSelected([]);
    haptic('deal');
    cueRef.current('shuffle');
    const timers = [
      window.setTimeout(() => cueRef.current('deal'), fx ? 750 : 100),
      window.setTimeout(() => setDealIntro(false), fx ? 2700 : 1300),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [dealIntro]);

  useEffect(() => {
    const newest = room?.recent_emotes?.[0];
    if (!newest) return;
    if (chatBaseline.current === null) {
      chatBaseline.current = newest.created_at;
      return;
    }
    if (newest.created_at <= chatBaseline.current) return;
    chatBaseline.current = newest.created_at;
    if (newest.player_id === session?.playerId) return;
    haptic('tap');
    cueRef.current('pop');
    if (!chatOpen) setChatUnread((count) => Math.min(9, count + 1));
  }, [room?.recent_emotes]);

  useEffect(() => {
    if (chatOpen) setChatUnread(0);
  }, [chatOpen]);

  useEffect(() => {
    if (screen !== 'game') {
      setChatOpen(false);
      setReveal(null);
      setShake(false);
    }
  }, [screen]);

  function resetBluffTable() {
    setSession(null);
    setRoom(null);
    setGame(null);
    setSelected([]);
    setReveal(null);
    setDealIntro(false);
    setConfirmQuit(false);
    setChatOpen(false);
    chatBaseline.current = null;
    claimRankRef.current = null;
    setScreen('menu');
  }

  async function cancelQuickMatch() {
    if (!session) return;
    setBusy(true);
    try {
      await api.leave(session.gameId);
    } catch (cause) {
      if (!(cause instanceof ApiError && (cause.status === 400 || cause.status === 404))) {
        setBusy(false);
        await handleRequestError(cause);
        return;
      }
    }
    setBusy(false);
    resetBluffTable();
  }

  async function playAgain() {
    if (!session) return;
    setPlayingAgain(true);
    setError('');
    try {
      const match = await api.quickMatch(session.name || name, deckCount);
      setSelected([]);
      setReveal(null);
      setGame(null);
      setRoom(null);
      chatBaseline.current = null;
      claimRankRef.current = null;
      setSession({ gameId: match.game_id, playerId: match.player_id, name: match.player_name });
      setScreen('lobby');
    } catch (cause) {
      await handleRequestError(cause);
    } finally {
      setPlayingAgain(false);
    }
  }

  function launchFlyers() {
    if (!fx) return;
    const pot = document.querySelector('.rt-pot')?.getBoundingClientRect();
    if (!pot) return;
    const tx = pot.left + pot.width / 2;
    const ty = pot.top + pot.height / 2;
    const stamp = Date.now();
    const items = Array.from(document.querySelectorAll<HTMLElement>('.bl-hand button.picked')).slice(0, 6).map((el, index) => {
      const rect = el.getBoundingClientRect();
      return { id: stamp + index, x: rect.left, y: rect.top, dx: tx - (rect.left + rect.width / 2), dy: ty - (rect.top + rect.height / 2), label: '', red: false };
    });
    if (!items.length) return;
    setFlyers(items);
    window.setTimeout(() => setFlyers([]), 800);
  }

  const confirmDialog = bluffConfirm && (
    <ConfirmDialog
      title={bluffConfirm.title}
      body={bluffConfirm.body}
      confirmLabel={bluffConfirm.label}
      danger
      onCancel={() => setBluffConfirm(null)}
      onConfirm={() => {
        const pending = bluffConfirm;
        setBluffConfirm(null);
        void Promise.resolve(pending.run());
      }}
    />
  );

  if (screen === 'splash') {
    const launch = () => {
      if (inviteTarget) {
        setScreen(inviteTarget.screen);
      } else if (auth.status === 'signed_out') {
        setScreen('signin');
      } else {
        setScreen('menu');
      }
    };
    return (
      <main className="splash has-hb">
        <HomeBackdrop />
        <div className="suits splash-suits" aria-hidden="true"><span>♠</span><i>♥</i><span>♣</span><i>♦</i></div>
        <h1>BLUFF <span>ROYALE</span></h1>
        <p>YOUR NEXT GAME STARTS HERE</p>
        <div className="loader" role="progressbar" aria-label="Loading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={load}><b style={{ width: `${load}%` }} /></div>
        <small>{splashReady ? 'READY WHEN YOU ARE' : `SETTING UP THE TABLE · ${load}%`}</small>
        {splashReady && Capacitor.isNativePlatform() && <button className="splash-start" type="button" onClick={launch}>TAP TO START</button>}
        <footer>© 2026 BLUFF ROYALE · ALL RIGHTS RESERVED</footer>
      </main>
    );
  }

  const back = <button className="back" onClick={() => setScreen('menu')}>← BACK</button>;

  if (screen === 'signin') {
    return (
      <main className="page signin-page has-hb">
        <HomeBackdrop subtle />
        {back}
        <section className="signin-panel" aria-labelledby="signin-title">
          <span className="eyebrow">BLUFF ROYALE</span>
          <h2 id="signin-title">TAKE A SEAT</h2>
          <p>{auth.status === 'guest'
            ? 'You are playing as a guest. Sign in to create a profile, keep match history, and connect with friends.'
            : 'Sign in to save your profile and match history, or continue as a guest to play online without saved stats.'}</p>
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
          {auth.status !== 'guest' && auth.status !== 'signed_in' && (
            <button type="button" className="dark" disabled={busy || auth.status === 'signing_in'} onClick={() => void continueAsGuest()}>
              {busy ? 'STARTING GUEST SESSION…' : 'CONTINUE AS GUEST'}
            </button>
          )}
          {auth.status === 'guest' && (
            <button type="button" className="dark" onClick={() => { setAuthIntent(null); setScreen('menu'); }}>
              CONTINUE AS GUEST
            </button>
          )}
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
      <main className={`menu home-v2 has-hb${homeTab !== 'stage' ? ' home-panel-open' : ''}`}>
        <HomeBackdrop />
        {announcementPopup && !updatePromptOpen && (
          <div className="announcement-popup" role="dialog" aria-modal="false" aria-label="New announcement">
            <button className="announcement-popup-close" aria-label="Close announcement" onClick={() => setAnnouncementPopup(null)}>×</button>
            {announcementPopup.pinned && <span className="announcement-pin">PINNED</span>}
            <small>NEW ANNOUNCEMENT</small>
            <h2>{announcementPopup.title}</h2>
            <p>{announcementPopup.message}</p>
            <button className="gold" onClick={() => void openAnnouncements()}>VIEW &amp; MARK READ</button>
          </div>
        )}
        <header className="home-top">
          <div className="home-left-tools" aria-label="Player and announcements">
            <button className="home-profile" aria-label="Profile" title="Profile" onClick={() => auth.status === 'signed_in' ? void openProfile() : setScreen('profile')}>
              {auth.status === 'signed_in' && auth.profile.picture
                ? <img src={auth.profile.picture} alt="" referrerPolicy="no-referrer" />
                : <span>{auth.status === 'signed_in' || auth.status === 'guest' ? auth.profile.display_name.slice(0, 1).toUpperCase() : 'P'}</span>}
            </button>
            <button className="home-announcement-button" aria-label="Announcements" title="Announcements" onClick={() => auth.status === 'signed_in' ? void openAnnouncements() : setScreen('profile')}>
              <svg className="announcement-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h3l8 4V6l-8 4H4Z"/><path d="M15 9.2c1.7.1 3 1.3 3 2.8s-1.3 2.7-3 2.8M7 14v4h3l1-1"/><circle cx="4" cy="12" r="1.8"/></svg>
              {unreadAnnouncements > 0 && <b>{unreadAnnouncements}</b>}
            </button>
            {analyticsSummary && (
              <button
                className="home-support-button home-logs-button"
                aria-label="Logs"
                title="Admin logs"
                onClick={() => setScreen('logs')}
              ><span aria-hidden="true">▦</span></button>
            )}
            <button
              className="home-support-button"
              aria-label="Support"
              title="Support: architdogra07@gmail.com"
              onClick={() => setScreen('support')}
            >
              <span aria-hidden="true">?</span>
            </button>
          </div>
          <nav className="home-icon-nav" aria-label="Game actions">
            <button className="home-icon-button" aria-label="Stats" title="Stats" onClick={() => void openStats()}><svg className="stats-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V11h3v9H5Zm5.5 0V6h3v14h-3Zm5.5 0V3h3v17h-3Z"/><path d="M3 21h18"/></svg></button>
            <button className="home-icon-button friend-icon" aria-label={`Friends${friendsOnline ? `, ${friendsOnline} online` : ''}${friendRequests ? `, ${friendRequests} new requests` : ''}`} title="Friends" onClick={() => auth.status === 'signed_in' ? setScreen('friends') : requestEntry('friends')}>
              <svg className="friends-symbol" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9" r="2.5"/><path d="M3.5 19c.4-3.7 2.3-5.5 5.5-5.5s5.1 1.8 5.5 5.5H3.5Zm10.5-1.1c.3-2.4 1.7-3.8 4-3.8 2.3 0 3.7 1.4 4 3.8H14Z"/></svg>
              {friendsOnline > 0 && <b className="friend-online-badge">{friendsOnline > 9 ? '9+' : friendsOnline}</b>}
              {friendRequests > 0 && <b className="friend-request-badge">{friendRequests > 9 ? '9+' : friendRequests}</b>}
            </button>
            <button className="home-icon-button" aria-label="Settings" title="Settings" onClick={() => setScreen('options')}><span className="settings-symbol" aria-hidden="true">⚙</span></button>
            <button className="home-icon-button" aria-label="About" title="About" onClick={() => setScreen('guide')}><span className="about-symbol" aria-hidden="true">ⓘ</span></button>
            <button className="home-icon-button home-download-button" aria-label="Download app" title="Download app" onClick={() => setDownloadMenuOpen(true)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2V5.75a2 2 0 0 1 2-2Z"/><path d="M14 3.75v4h4M12 10v7m-3-3 3 3 3-3M9 20.25h6"/></svg>
            </button>
          </nav>
        </header>
        {downloadMenuOpen && (
          <div className="download-menu-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDownloadMenuOpen(false); }}>
            <section className="download-menu" role="dialog" aria-modal="true" aria-labelledby="download-menu-title">
              <button type="button" className="download-menu-close" aria-label="Close download menu" onClick={() => setDownloadMenuOpen(false)}>×</button>
              <span className="eyebrow">BLUFF ROYALE FOR ANDROID</span>
              <h2 id="download-menu-title">GET THE APP</h2>
              {androidApkUrl
                ? <a className="gold download-app-link" href={androidApkUrl}>DOWNLOAD ANDROID APK</a>
                : <p>The APK isn’t hosted yet. Set <code>VITE_ANDROID_APK_URL</code> to a public HTTPS link to the signed APK and rebuild the web app.</p>}
              <small>Only install APKs from a source you trust.</small>
            </section>
          </div>
        )}
        {authError && <div className="auth-status" role="status">{authError}</div>}
        {homeTab === 'stage' && (
          <section className="home-stage" aria-label="Bluff Royale">
            <div className="home-stage-suits" aria-hidden="true"><span>♠</span><span>♥</span><span>♣</span><span>♦</span></div>
            <div className="home-stage-copy">
              <span className="home-brand-tag">BLUFF ROYALE</span>
              <h1>BLUFF <b className="shimmer-text">ROYALE</b></h1>
              <p>Read the table. Sell the story. Catch the bluff.</p>
              <a className="home-cta" href="#home-games" onClick={(event) => { event.preventDefault(); document.getElementById('home-games')?.scrollIntoView({ behavior: motion ? 'smooth' : 'auto', block: 'center' }); }}>CHOOSE A GAME <span aria-hidden="true">↓</span></a>
            </div>
          </section>
        )}
        <nav className="home-tabs" aria-label="Main menu">
          {homeTab !== 'stage' && <button type="button" className="home-tab-back" onClick={() => setHomeTab('stage')}><span aria-hidden="true">←</span><b>HOME</b></button>}
          <button aria-pressed={homeTab === 'history'} className={homeTab === 'history' ? 'active' : ''} onClick={() => homeTab === 'history' ? setHomeTab('stage') : void openMenuHistory()}><span aria-hidden="true">◷</span><b>HISTORY</b></button>
          <button aria-pressed={homeTab === 'rules'} className={homeTab === 'rules' ? 'active' : ''} onClick={() => setHomeTab(homeTab === 'rules' ? 'stage' : 'rules')}><span aria-hidden="true">▤</span><b>RULES</b></button>
        </nav>
        {homeTab === 'stage' && (
          <section className="home-game-list" id="home-games" aria-label="Games">
            {[
              ['♠', 'BLUFF ROYALE', 'Claim the rank, hide the cards, catch the lie.', '2–8 players', 'play'],
              ['♛', 'TEEN PATTI', 'Three cards, sharp reads, virtual-coin showdowns.', '2–8 players', 'teen-patti'],
              ['✎', 'DRAW & GUESS', 'Sketch a secret prompt and race to solve it.', '2–8 players', 'drawing-guess'],
              ['♦', 'SEEP', 'Capture the floor, build houses, sweep for points.', '2 or 4 players', 'seep'],
            ].map(([icon, name, text, players, target], index) => (
              <button key={name} type="button" className="home-game-row" data-game={target} style={{ '--i': index } as CSSProperties} onClick={() => {
                haptic('confirm');
                setAutoQuick(false);
                setGameEntryType(target === 'teen-patti' ? 'teen_patti' : target === 'drawing-guess' ? 'drawing_guess' : target === 'seep' ? 'seep' : 'bluff');
                setScreen('game-entry');
              }}>
                <span className="home-game-glow" aria-hidden="true" />
                <i aria-hidden="true">{icon}</i>
                <span className="home-game-copy"><b>{name}</b><small>{text}</small></span>
                <em>{players}</em>
                <strong>PLAY <span aria-hidden="true">→</span></strong>
              </button>
            ))}
          </section>
        )}
        {homeTab === 'history' && (
          <section className="home-history" aria-label="Match history">
            <header className="home-panel-heading"><span className="eyebrow">YOUR TABLE RECORD</span><h2>MATCH HISTORY</h2></header>
            {error && <div className="err" role="alert">{error}</div>}
            {history.length ? history.map((match: any, index: number) => (
              <article className="home-history-card" key={match.id || index}>
                <div className="home-history-icon">{match.game_type === 'teen_patti' ? '♛' : match.game_type === 'drawing_guess' ? '✎' : match.game_type === 'seep' ? '♦' : '♠'}</div>
                <div><small>{match.game_type === 'teen_patti' ? 'TEEN PATTI' : match.game_type === 'drawing_guess' ? 'DRAW & GUESS' : match.game_type === 'seep' ? 'SEEP' : 'BLUFF ROYALE'} · {match.room_code}</small><b>{new Date(match.finished_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</b></div>
                <div className="home-history-standing">{match.standings?.slice(0, 3).map((id: string, place: number) => <span key={id}><em>{place + 1}</em>{match.players.find((player: any) => player.id === id)?.name}</span>)}</div>
              </article>
              )) : !error && <div className="empty">No completed matches yet. Your next table starts the story.</div>}
          </section>
        )}
        {homeTab === 'rules' && (
          <section className="home-rules" aria-label="Game rules">
              <header className="home-panel-heading"><span className="eyebrow">THE QUICK GUIDE</span><h2>HOW TO PLAY</h2></header>
            {[
              ['♠', 'BLUFF ROYALE', 'Keep the claimed rank fixed, add face-down cards, skip, or call bluff on the latest contributor. Every turn is 25 seconds. A caught lie makes that player take the pile; a true claim makes the challenger take it.'],
              ['♛', 'TEEN PATTI', 'Three-card hands rank from trail and pure sequence to high card. Everyone starts with 100 coins; match or raise the stake, or fold. Quick Match randomly selects 3, 5, or 10 hands. Every turn is 25 seconds.'],
              ['✎', 'DRAW & GUESS', 'The drawer chooses one secret prompt and draws for 60 seconds (Draw & Guess keeps its 60s drawing clock). Guessers earn server-scored points; hints arrive at 20 and 40 seconds, then the drawing is rated.'],
              ['♦', 'SEEP', 'In 1v1, each player gets 12 cards at a time: play the first packet completely, then the remaining 12 each are dealt. Bid 9–13, capture or build houses, and sweep for points.'],
            ].map(([icon, name, text]) => <article key={name}><i>{icon}</i><div><h3>{name}</h3><p>{text}</p></div></article>)}
            <button className="dark" onClick={() => setScreen('rules')}>READ COMPLETE RULES</button>
          </section>
        )}
        {homeTab === 'stage' && <section className="home-extras">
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
        </section>}
        {homeTab === 'stage' && <footer>BLUFF ROYALE · v2.1.0 · © 2026</footer>}
      </main>
    );
  }

  if (screen === 'game-entry') {
    const gameMeta = {
      bluff: { icon: '♠', title: 'BLUFF ROYALE', tag: 'Claim the rank, hide the cards, catch the lie.', seats: '2–8 players', room: 'play' },
      teen_patti: { icon: '♛', title: 'TEEN PATTI', tag: 'Three cards, sharp reads, virtual-coin showdowns.', seats: '2–8 players', room: 'teen-patti' },
      drawing_guess: { icon: '✎', title: 'DRAW & GUESS', tag: 'Sketch a secret prompt and race to solve it.', seats: '2–8 players', room: 'drawing-guess' },
      seep: { icon: '♦', title: 'SEEP', tag: 'Capture the floor, build houses, sweep for points.', seats: '2 or 4 players', room: 'seep' },
    } as const;
    const meta = gameMeta[gameEntryType];
    const roomScreen = meta.room as Screen;
    const startQuick = async () => {
      if (auth.status !== 'signed_in' && auth.status !== 'guest') {
        setAuthIntent('play');
        setReturnScreen('game-entry');
        return;
      }
      setError('');
      if (gameEntryType === 'bluff') {
        setBusy(true);
        try {
          const match = await api.quickMatch(
            auth.status === 'guest' ? auth.profile.display_name : name || auth.profile.display_name,
            deckCount,
          );
          setSession({ gameId: match.game_id, playerId: match.player_id, name: match.player_name });
          setScreen('lobby');
        } catch (cause) {
          await handleRequestError(cause);
        } finally {
          setBusy(false);
        }
      } else if (gameEntryType === 'teen_patti' || gameEntryType === 'seep') {
        setCode('');
        setAutoQuick(true);
        setScreen(roomScreen);
      } else {
        setAutoQuick(false);
        setScreen(roomScreen);
      }
    };
    return (
      <main className="page game-entry-page has-hb" data-game={gameEntryType}>
        <HomeBackdrop subtle />
        {back}
        <section className="game-entry-panel" aria-labelledby="game-entry-title">
          <div className="game-entry-mark" aria-hidden="true">{meta.icon}</div>
          <span className="eyebrow">CHOOSE YOUR TABLE</span>
          <h2 id="game-entry-title">{meta.title}</h2>
          <p className="game-entry-tag">{meta.tag}</p>
          {gameEntryType === 'drawing_guess'
            ? <p className="entry-private-note">Create a private room and invite friends to join with its room code. Draw &amp; Guess has no bots or quick matchmaking.</p>
            : <ol className="entry-how" aria-label="How quick match works">
                <li><b>1</b><span>We search for real players first</span></li>
                <li><b>2</b><span>Then fill the empty seats so the table never waits</span></li>
                <li><b>3</b><span>Everyone is equal: no host, no one can remove anyone</span></li>
              </ol>}
          <div className="entry-meta"><span>{meta.seats}</span><span>{gameEntryType === 'drawing_guess' ? '60s drawing' : '25s turns'}</span></div>
          <div className="game-entry-actions">
            {gameEntryType !== 'drawing_guess' && (
              <button type="button" className="gold" disabled={busy} onClick={() => void startQuick()}><b>{busy ? 'SEARCHING…' : 'PLAY NOW'}</b><small>Quick match · find a table and start</small></button>
            )}
            <button type="button" className="dark" onClick={() => {
              if (auth.status !== 'signed_in' && auth.status !== 'guest') {
                setAuthIntent('play');
                setReturnScreen(roomScreen);
                return;
              }
              setAutoQuick(false);
              setScreen(roomScreen);
            }}><b>CREATE A ROOM</b><small>Private table · invite friends</small></button>
          </div>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (screen === 'announcements') {
    const admin = analyticsSummary !== null;
    return (
      <main className="page announcements-page">
        {back}
        <section className="announcements-panel">
          <span className="eyebrow">BLUFF ROYALE BULLETIN</span>
          <h2>ANNOUNCEMENTS</h2>
          {admin && (
            <form className="announcement-admin-form" onSubmit={(event) => void publishAnnouncement(event)}>
              <h3>ADMIN POST</h3>
              <input value={announcementTitle} maxLength={120} required placeholder="Announcement title" onChange={(event) => setAnnouncementTitle(event.target.value)} />
              <textarea value={announcementMessage} maxLength={1000} required placeholder="Write an announcement for every player" onChange={(event) => setAnnouncementMessage(event.target.value)} />
              <label><input type="checkbox" checked={announcementPinned} onChange={(event) => setAnnouncementPinned(event.target.checked)} /> Pin at the top</label>
              <button className="gold" type="submit" disabled={announcementSaving || !announcementTitle.trim() || !announcementMessage.trim()}>{announcementSaving ? 'PUBLISHING…' : 'PUBLISH ANNOUNCEMENT'}</button>
            </form>
          )}
          <div className="announcement-list">
            {announcements.length ? announcements.map((item) => (
              <article className={item.pinned ? 'announcement-pinned' : ''} key={item.id}>
                {item.pinned && <span className="announcement-pin">PINNED</span>}
                <small>{new Date(item.created_at * 1000).toLocaleString()}</small>
                <h3>{item.title}</h3>
                <p>{item.message}</p>
              </article>
            )) : <div className="empty">No announcements yet.</div>}
          </div>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (screen === 'logs') {
    return (
      <main className="page logs-page">
        {back}
        <AdminLogs data={logsData} period={logsPeriod} onPeriod={setLogsPeriod} error={error} />
      </main>
    );
  }

  if (screen === 'support') {
    return (
      <main className="page support-page">
        {back}
        <section className="support-panel">
          <span className="eyebrow">BLUFF ROYALE SUPPORT</span>
          <h2>HOW CAN WE HELP?</h2>
          <div className="support-card">
            <span className="support-card-icon" aria-hidden="true">@</span>
            <div>
              <small>WRITE TO US</small>
              <h3>Type your issue, bug, or question in detail.</h3>
              <p>Include your player name, room code if needed, what happened, and what you expected. Share it with our support team at:</p>
              <a className="support-email" href="mailto:architdogra07@gmail.com">architdogra07@gmail.com</a>
            </div>
          </div>
          <div className="support-actions">
            <button className="gold" onClick={() => {
              window.location.href = 'mailto:architdogra07@gmail.com?subject=Bluff%20Royale%20Support&body=Player%20name%3A%0ARoom%20code%20(if%20any)%3A%0AIssue%20details%3A%0AExpected%20result%3A';
            }}>SEND EMAIL</button>
            <button className="dark" onClick={async () => {
              try {
                await navigator.clipboard.writeText('architdogra07@gmail.com');
                setError('Support email copied.');
              } catch {
                setError('Could not copy the email address.');
              }
            }}>COPY EMAIL</button>
          </div>
          {error && <div className="support-status" role="status">{error}</div>}
        </section>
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
              <span className="game-card-icon" aria-hidden="true">♠</span>
              <h3>BLUFF ROYALE</h3>
              <p>Read the table, sell the lie, and catch the bluff.</p>
              <button className="gold" onClick={() => { setAutoQuick(false); setGameEntryType('bluff'); setScreen('game-entry'); }}>PLAY BLUFF</button>
            </article>
            <article className="game-card teen-patti-card">
              <span className="game-card-icon" aria-hidden="true">♛</span>
              <h3>TEEN PATTI</h3>
              <p>Three-card showdowns. Virtual coins only. No real-money gambling.</p>
              <button className="gold" onClick={() => { setAutoQuick(false); setGameEntryType('teen_patti'); setScreen('game-entry'); }}>PLAY TEEN PATTI</button>
            </article>
            <article className="game-card drawing-game-card">
              <span className="game-card-icon" aria-hidden="true">✎</span>
              <h3>DRAW &amp; GUESS</h3>
              <p>Sketch the secret prompt, race to guess, and rate each masterpiece.</p>
              <button className="gold" onClick={() => { setAutoQuick(false); setGameEntryType('drawing_guess'); setScreen('game-entry'); }}>PLAY DRAW &amp; GUESS</button>
            </article>
            <article className="game-card seep-game-card">
              <span className="game-card-icon" aria-hidden="true">♦</span>
              <h3>SEEP</h3>
              <p>Build houses, sweep the floor, and win the match with a partner or head-to-head.</p>
              <button className="gold" onClick={() => { setAutoQuick(false); setGameEntryType('seep'); setScreen('game-entry'); }}>PLAY SEEP</button>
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
          {(auth.status === 'signed_out' || auth.status === 'checking' || auth.status === 'signing_in' || auth.status === 'guest') && (
            <div className="profile-signin">
              <div className="profile-signin-card">
                <span>♠</span>
                <small>BLUFF ROYALE</small>
                <b>PLAYER PASS</b>
              </div>
              <div className="profile-signin-copy">
                <span className="eyebrow">ONE ACCOUNT · ALL TABLES</span>
                <h3>{auth.status === 'guest' ? 'Your guest seat is ready' : 'Create your player account'}</h3>
                <p>{auth.status === 'guest'
                  ? 'Guest play has no persistent profile or saved match stats. Sign in to keep your history and connect with friends.'
                  : 'Sign in to reserve your unique player name, save match history, and connect with friends.'}</p>
              </div>
              <GoogleSignIn
                onSigningIn={() => setAuth({ status: 'signing_in' })}
                onSignedIn={(profile) => void signedIn(profile)}
                onError={(message, confirmedSignedOut) => setAuth(confirmedSignedOut ? { status: 'signed_out' } : { status: 'checking' })}
              />
            </div>
          )}
          {auth.status === 'signed_in' && profileData && !profileData.username_set && (
            <form className="profile-form username-setup" onSubmit={(event) => void saveUsername(event)}>
              <span className="eyebrow">FINAL STEP</span>
              <h3>Choose your username</h3>
              <p>3–24 letters or numbers. Your username becomes part of your player identity.</p>
              <label>USERNAME<input value={usernameSetup} maxLength={24} autoCapitalize="characters" autoCorrect="off" pattern="[A-Za-z0-9]{3,24}" required onChange={(event) => setUsernameSetup(event.target.value.replace(/[^a-zA-Z0-9]/g, ''))} /></label>
              <button className="gold" type="submit" disabled={usernameSaving || usernameSetup.length < 3}>{usernameSaving ? 'RESERVING…' : 'CONFIRM USERNAME'}</button>
            </form>
          )}
          {profileData && profileData.username_set && (
            <>
              <div className="profile-player-card">
                <PlayerCardView data={toCardData(profileData)} />
              </div>
              <form className="profile-form" onSubmit={(event) => void saveProfile(event)}>
                {profileData.username_set
                  ? <label>USERNAME<input value={profileData.username || profileName} readOnly /><small>Permanent player identity.</small></label>
                  : <label>DISPLAY NAME<input value={profileName} maxLength={120} required onChange={(event) => setProfileName(event.target.value)} /></label>}
                <fieldset className="profile-avatar-picker">
                  <legend>AVATARS · ALL FREE</legend>
                  <p>Choose any avatar. No Gems or purchases are needed.</p>
                  <div role="radiogroup" aria-label="Choose a free player avatar">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={profileAvatarId === null}
                      className={profileAvatarId === null ? 'selected' : ''}
                      onClick={() => setProfileAvatarId(null)}
                    >
                      {profileData.google_picture
                        ? <img src={profileData.google_picture} alt="" referrerPolicy="no-referrer" />
                        : <span>{(profileName.trim()[0] || 'P').toUpperCase()}</span>}
                      <small>Google photo</small>
                    </button>
                    {FREE_AVATARS.map((avatar) => (
                      <button
                        type="button"
                        role="radio"
                        key={avatar.id}
                        aria-checked={profileAvatarId === avatar.id}
                        className={profileAvatarId === avatar.id ? 'selected' : ''}
                        onClick={() => setProfileAvatarId(avatar.id)}
                      >
                        <span style={{ backgroundColor: avatar.color }}>{avatar.emoji}</span>
                        <small>{avatar.label}</small>
                      </button>
                    ))}
                  </div>
                </fieldset>
                <label>STATUS<input value={profileStatus} maxLength={80} placeholder="A short line about you" onChange={(event) => setProfileStatus(event.target.value)} /></label>
                <label>CITY<input value={profileCity} maxLength={80} autoComplete="address-level2" placeholder="Your city (optional)" onChange={(event) => setProfileCity(event.target.value)} /></label>
                <label>GOOGLE EMAIL<input value={profileData.email} readOnly aria-readonly="true" /><small>Verified by Google and read-only.</small></label>
                <button className="gold" type="submit" disabled={profileSaving || !profileName.trim()}>{profileSaving ? 'SAVING…' : 'SAVE PROFILE'}</button>
              </form>
              <div className="profile-card-actions">
                <button className="dark" onClick={() => void openHistory()}>VIEW GAME HISTORY</button>
                <ShareCardButton data={toCardData(profileData)} />
              </div>
            </>
          )}
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (screen === 'stats') {
    const stats = auth.status === 'signed_in' ? profileData?.stats : null;
    const gameStats = stats ? [
      { key: 'bluff', title: 'Bluff Royale', games: stats.bluff_games || 0, wins: stats.bluff_wins || 0 },
      { key: 'teen_patti', title: 'Teen Patti', games: stats.teen_patti_games || 0, wins: stats.teen_patti_wins || 0 },
      { key: 'drawing_guess', title: 'Draw & Guess', games: stats.drawing_guess_games || 0, wins: stats.drawing_guess_wins || 0 },
      { key: 'seep', title: 'Seep', games: stats.seep_games || 0, wins: stats.seep_wins || 0 },
    ] : [];
    const gamesPlayed = stats?.games_played || 0;
    const wins = gameStats.reduce((total, game) => total + game.wins, 0);
    const winRate = gamesPlayed ? Math.round((wins / gamesPlayed) * 100) : 0;
    const leaderboard = friendLeaderboard.map((player) => {
      const selected = leaderboardGame === 'all'
        ? { games: player.games_played, wins: player.wins }
        : player.games_by_type?.[leaderboardGame] || { games: 0, wins: 0 };
      return {
        ...player,
        selectedGames: selected.games,
        selectedWins: selected.wins,
        selectedRate: selected.games ? Math.round((selected.wins / selected.games) * 100) : 0,
      };
    }).sort((left, right) => (
      right.selectedWins - left.selectedWins
      || right.selectedRate - left.selectedRate
      || right.selectedGames - left.selectedGames
      || left.display_name.localeCompare(right.display_name)
    ));

    return (
      <main className="page stats-page">
        {back}
        <section className="stats-panel">
          <span className="eyebrow">YOUR PERFORMANCE</span>
          <h2>GAME STATS</h2>
          {auth.status !== 'signed_in' ? (
            <div className="stats-signin">
              <span aria-hidden="true">♠</span>
              <h3>{auth.status === 'guest' ? 'Guest stats are not saved' : 'Sign in to track your game'}</h3>
              <p>{auth.status === 'guest'
                ? 'Your guest matches are not attached to an account. Sign in to save future stats and compare scores with friends.'
                : 'Sign in to see your game record, win rates, and the leaderboard among your friends.'}</p>
              <button className="gold" type="button" onClick={() => {
                setAuthIntent(null);
                setReturnScreen('stats');
                setScreen('signin');
              }}>SIGN IN TO VIEW STATS</button>
            </div>
          ) : statsLoading ? (
            <p className="stats-loading" role="status">Loading your game stats…</p>
          ) : stats ? (
            <>
              <div className="stats-overview">
                <article><b>{gamesPlayed}</b><span>GAMES PLAYED</span></article>
                <article><b>{wins}</b><span>GAMES WON</span></article>
                <article><b>{winRate}%</b><span>WIN RATE</span></article>
                <article><b>{stats.teen_patti_net > 0 ? '+' : ''}{stats.teen_patti_net || 0}</b><span>TEEN PATTI NET COINS</span></article>
              </div>
              <div className="stats-details">
                <section className="stats-chart" aria-labelledby="stats-chart-title">
                  <header><span className="eyebrow">MATCH RECORD</span><h3 id="stats-chart-title">PERFORMANCE BY GAME</h3></header>
                  {gameStats.map((game) => {
                    const percentage = game.games ? Math.round((game.wins / game.games) * 100) : 0;
                    return (
                      <article className="stats-game-row" key={game.key}>
                        <div className="stats-game-heading"><b>{game.title}</b><span>{game.wins} wins · {game.games} played</span></div>
                        <div className="stats-bar" role="img" aria-label={`${game.title}: ${game.wins} wins out of ${game.games} games`}>
                          <span style={{ width: `${percentage}%` }} />
                        </div>
                        <small>{percentage}% win rate</small>
                      </article>
                    );
                  })}
                </section>
                <section className="stats-radar" aria-label="Skill visualization">
                  <SkillRadar stats={stats} />
                </section>
              </div>
              <section className="friends-leaderboard" aria-labelledby="friends-leaderboard-title">
                <header>
                  <div><span className="eyebrow">FRIEND GROUP</span><h3 id="friends-leaderboard-title">LEADERBOARD</h3></div>
                  <label>
                    <span className="sr-only">Leaderboard game</span>
                    <select value={leaderboardGame} onChange={(event) => setLeaderboardGame(event.target.value as typeof leaderboardGame)}>
                      <option value="all">All games</option>
                      <option value="bluff">Bluff Royale</option>
                      <option value="teen_patti">Teen Patti</option>
                      <option value="drawing_guess">Draw &amp; Guess</option>
                      <option value="seep">Seep</option>
                    </select>
                  </label>
                </header>
                {leaderboard.length > 1 ? (
                  <ol className="leaderboard-list">
                    {leaderboard.map((player, index) => (
                      <li className={player.is_me ? 'leaderboard-self' : ''} key={player.user_id}>
                        <b className="leaderboard-rank">{index + 1}</b>
                        {player.picture
                          ? <img src={player.picture} alt="" referrerPolicy="no-referrer" />
                          : <span className="leaderboard-avatar">{player.display_name.slice(0, 1).toUpperCase()}</span>}
                        <span className="leaderboard-name">{player.display_name}{player.is_me ? ' · YOU' : ''}</span>
                        <span className="leaderboard-score"><b>{player.selectedWins}</b><small>WINS</small></span>
                        <span className="leaderboard-score"><b>{player.selectedRate}%</b><small>WIN RATE</small></span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="stats-empty">Add friends to compare your records here. Your own stats will appear once you finish a match.</p>
                )}
              </section>
            </>
          ) : <p className="stats-loading" role="status">Stats are not available right now.</p>}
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
            <article><b>01</b><h3>START A MATCH</h3><p>Every player starts with 100 virtual coins and pays a 1-coin boot per hand. Balances carry between hands, and players who run out are eliminated. Private-room hosts select 3, 5, or 10 hands; Quick Match randomly selects the length and shows it in the lobby.</p></article>
            <article><b>02</b><h3>BLIND OR SEEN</h3><p>Reveal your three cards privately whenever you want, or stay blind. Blind chaal costs half the current stake and is limited to two blind plays per player per hand. After that, see your cards or fold.</p></article>
            <article><b>03</b><h3>CHAAL &amp; DOUBLE</h3><p>The opening stake is 2 coins. Match it with CHAAL or choose DOUBLE to raise the stake for later turns. Seen players pay the full stake; blind players pay half.</p></article>
            <article><b>04</b><h3>REQUEST A SHOW</h3><p>With 3 or more players, request a private show against the next active player clockwise. Both pay their call amount; the weaker hand folds and only those two players see the cards and result. Each player may decline twice per hand. At heads-up, a show is forced and revealed to everyone.</p></article>
            <article><b>05</b><h3>HAND RANKS</h3><p>Strongest to weakest: Trail (three of a kind), Pure Sequence (suited run), Sequence (run), Color (same suit), Pair, then High Card. Results explain the comparison; exact ties go by table seat order.</p></article>
            <article><b>25</b><h3>SECONDS</h3><p>Every Teen Patti turn has 25 seconds. When the clock runs out your hand is folded automatically, so keep an eye on the timer.</p></article>
            <article><b>06</b><h3>FIXED COIN SUPPLY</h3><p>Each player has only the 100 coins they start with. There are no coin top-ups or purchases. Coins have no cash value.</p></article>
          </div>
          <h3 className="rules-game-heading">DRAW &amp; GUESS</h3>
          <div className="rules">
            <article><b>01</b><h3>CHOOSE THE WORD</h3><p>The drawer receives four curated prompts and has seven seconds to choose. The secret word stays private and the 60-second drawing turn begins immediately.</p></article>
            <article><b>02</b><h3>DRAW</h3><p>Use the canvas, colors, and brush sizes. Selected strokes are sent to all guessers in real time without exposing the drawer’s private prompt.</p></article>
            <article><b>03</b><h3>GUESS</h3><p>Two category hints appear at 20 and 40 seconds. Correct guesses turn green and receive server-scored points; incorrect guesses remain chat messages.</p></article>
            <article><b>04</b><h3>RATE THE DRAWING</h3><p>Each completed drawing has a seven-second rating window. Ratings and scores determine the final standings and become part of match history.</p></article>
            <article><b>60</b><h3>SECONDS</h3><p>Drawing time stays at 60 seconds per drawing. The 25-second turn clock applies to Bluff, Teen Patti and Seep.</p></article>
          </div>
          <h3 className="rules-game-heading">QUICK MATCH · ALL GAMES</h3>
          <div className="rules">
            <article><b>01</b><h3>NO HOST</h3><p>Quick Match tables have no host, so no player can remove another. To keep games moving, three consecutive missed turns remove a player and a bot takes over their seat. In Draw &amp; Guess, three turns without submitting any strokes count as missed turns.</p></article>
            <article><b>02</b><h3>REAL PLAYERS FIRST</h3><p>We search for real players first. The lobby shows a live countdown and the seats filling up.</p></article>
            <article><b>03</b><h3>NEVER WAIT ALONE</h3><p>When the search ends, any remaining seats are filled with computer-controlled players so the match starts right away.</p></article>
            <article><b>04</b><h3>LEAVE ANYTIME</h3><p>You can leave the lobby before the match starts without affecting anyone else. Private rooms with a host are still available from CREATE A ROOM.</p></article>
          </div>
          <h3 className="rules-game-heading">SEEP · 1V1 OR 2V2</h3>
          <div className="rules">
            <article><b>01</b><h3>DEAL &amp; BID</h3><p>The bidder receives four cards and bids 9–13 for a value in hand. After the opening move, 1v1 players receive a first 12-card packet each; once both hands are empty, each receives the remaining 12 cards. In 2v2, the full deal is made after the opening move.</p></article>
            <article><b>02</b><h3>CAPTURE</h3><p>A card captures loose floor cards that form one or more exact groups of its value, and can capture a house of the same value. When any capture is available, it must be taken.</p></article>
            <article><b>03</b><h3>BUILD</h3><p>Combine a played card with loose floor cards to make a house from 9–13. Keep a matching card in hand. A second house of the same value joins and strengthens the existing house.</p></article>
            <article><b>04</b><h3>BREAK &amp; PARTNER</h3><p>An opponent may raise an ordinary house and keep a card matching the new value. Cemented houses cannot be broken. In 2V2, partners sit opposite and share team captures and sweeps.</p></article>
            <article><b>25</b><h3>SECONDS</h3><p>Every Seep turn has 25 seconds. If the clock expires the table moves on, so plan your capture or build before time runs out.</p></article>
            <article><b>05</b><h3>SCORE</h3><p>Spades score face value, aces score 1, and 10♦ scores 6. Sweeps score 25 on the opening sweep or 50 later. Khoti takes precedence; otherwise a 100-point cumulative lead ends the Baazi after a deal. Scores reset for the next Baazi.</p></article>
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
            <article><b>04 · KEEP IT ROYALE</b><p>Use reactions and table talk, watch the 25-second turn timer in Bluff, Teen Patti and Seep, and check the leaderboard when the match is settled.</p></article>
            <article><b>05 · QUICK MATCH</b><p>Tap PLAY NOW for a hostless table: we search for real players first, then fill any remaining seats with computer-controlled players. Everyone is equal and nobody can remove anyone.</p></article>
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
          <div><span>SOUND &amp; TABLE CUES<small>Original ambient tones, actions, and button clicks</small></span><button className={sound ? 'toggle on' : 'toggle'} onClick={() => { setSound(!sound); localStorage.setItem('br_sound', sound ? 'off' : 'on'); }}>{sound ? 'ON' : 'OFF'}</button></div>
          <div><span>TABLE ANIMATIONS<small>Glow and card motion</small></span><button className={motion ? 'toggle on' : 'toggle'} onClick={() => { setMotion(!motion); localStorage.setItem('br_motion', motion ? 'off' : 'on'); }}>{motion ? 'ON' : 'OFF'}</button></div>
          <div><span>HAPTIC FEEDBACK<small>Touch vibration for actions and turns</small></span><button className={haptics ? 'toggle on' : 'toggle'} aria-pressed={haptics} onClick={() => { setHaptics(!haptics); setHapticsEnabled(!haptics); }}>{haptics ? 'ON' : 'OFF'}</button></div>
          <div className="settings-slider"><label htmlFor="opt-music">MUSIC VOLUME<small>Ambient table music</small></label><input id="opt-music" type="range" min={0} max={100} step={1} value={musicVol} style={{ '--p': `${musicVol}%` } as CSSProperties} onChange={(event) => changeVolume('music', Number(event.target.value))} aria-valuetext={`${musicVol} percent`} /><output htmlFor="opt-music">{musicVol}</output></div>
          <div className="settings-slider"><label htmlFor="opt-sfx">SOUND EFFECTS VOLUME<small>Cards, chips and button clicks</small></label><input id="opt-sfx" type="range" min={0} max={100} step={1} value={sfxVol} style={{ '--p': `${sfxVol}%` } as CSSProperties} onChange={(event) => changeVolume('sfx', Number(event.target.value))} aria-valuetext={`${sfxVol} percent`} /><output htmlFor="opt-sfx">{sfxVol}</output></div>
          {auth.status === 'signed_in' && <button className="settings-signout" onClick={() => void signOut()}>SIGN OUT</button>}
        </section>
      </main>
    );
  }

  if (screen === 'history') {
    return (
      <main className="page history-page">
        {back}{accountChip()}
        <section className="history-page-content">
          <span className="eyebrow">YOUR TABLE RECORD</span>
          <h2>MY MATCHES</h2>
          {error && <div className="err" role="alert">{error}</div>}
          <div className="history-list">
            {history.length ? history.map((match: any, index: number) => (
              <article className="history-card" key={match.id || index}>
                <header><b>{match.game_type === 'teen_patti' ? 'TEEN PATTI' : match.game_type === 'drawing_guess' ? 'DRAW & GUESS' : match.game_type === 'seep' ? 'SEEP' : 'BLUFF'} · ROOM {match.room_code}</b><time dateTime={match.finished_at}>{new Date(match.finished_at).toLocaleString()}</time></header>
                <ol>{match.standings.map((id: string, place: number) => (
                  <li key={id}><b>{ord(place + 1)}</b><span>{match.players.find((player: any) => player.id === id)?.name || 'Player'}</span></li>
                ))}</ol>
                {match.game_type === 'teen_patti' && match.my_game_data && (
                  <small className="history-coins">
                    Won: {match.my_game_data.payout} coins · net: {match.my_game_data.net > 0 ? '+' : ''}{match.my_game_data.net}
                  </small>
                )}
                {match.game_type === 'drawing_guess' && match.my_game_data && (
                  <small className="history-coins">
                    Your score: {match.my_game_data.score} points · drawings: {match.my_game_data.turns_drawn} · average rating: {match.my_game_data.average_rating ?? '—'}
                  </small>
                )}
              </article>
            )) : !error && <div className="empty">No completed matches found for your account.</div>}
          </div>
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
          <input className="code" aria-label="Room code" autoComplete="off" value={code} maxLength={5} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ROOM CODE" />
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
        autoQuickMatch={autoQuick}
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
        autoQuickMatch={autoQuick}
        onExit={() => setScreen('games')}
      />
    );
  }

  if (screen === 'lobby' && session) {
    if (!session.spectating && room?.matchmaking) {
      return (
        <QuickMatchLobby
          gameType="bluff"
          gameLabel="BLUFF ROYALE"
          icon="♠"
          roomCode={session.gameId}
          room={room}
          selfId={session.playerId}
          busy={busy}
          error={error}
          playSound={(sound) => cue(sound)}
          onCancel={cancelQuickMatch}
        />
      );
    }
    if (!room) {
      return (
        <main className="page casino bl-connecting">
          {back}
          <section className="lobby" role="status" aria-live="polite">
            <span className="eyebrow">BLUFF ROYALE · BLUFF</span>
            <h2>OPENING TABLE…</h2>
            <i className="bl-spinner" aria-hidden="true" />
            {error && <div className="err" role="alert">{error}</div>}
          </section>
        </main>
      );
    }
    return (
      <main className="page casino">
        {session.spectating ? (
          <button className="back" type="button" disabled={busy} onClick={() => void leaveSpectating()}>← LEAVE SPECTATING</button>
        ) : back}{accountChip()}
        <section className="lobby">
          <span className="eyebrow">PRIVATE TABLE</span>
          <h2>{session.gameId}</h2>
          <p>Invite players with this room code</p>
          {!session.spectating && <RoomInvitePanel gameType="bluff" roomCode={session.gameId} />}
          <div className="seats">
            {room?.players.map((player: any, index: number) => (
              <div className={`seat${player.forfeited ? ' forfeited' : ''}`} key={player.id}>
                <PlayerActionMenu player={player} gameType="bluff" roomCode={session.gameId} isSelf={player.id === session.playerId} isBot={player.is_bot} picture={player.picture}>
                  <span className="seat-avatar">{player.picture ? <img src={player.picture} alt="" referrerPolicy="no-referrer" /> : player.name[0]?.toUpperCase()}</span>
                </PlayerActionMenu>
                <b>{player.name}</b>
                <small>{player.forfeited ? 'REMOVED' : player.on_hold ? 'ON HOLD' : player.presence === 'left' ? 'LEFT' : index === 0 ? 'HOST' : 'READY'}</small>
                {room?.is_host && player.id !== session.playerId && !player.forfeited && (
                  <button className="kick-player" type="button" disabled={busy} onClick={() => setBluffConfirm({
                    title: `Remove ${player.name}?`,
                    body: `${player.name} will be taken out of this room.`,
                    label: 'REMOVE PLAYER',
                    run: () => run(() => api.kick(session.gameId, player.id)),
                  })}>REMOVE</button>
                )}
              </div>
            ))}
            {Array.from({ length: Math.max(0, 8 - (room?.players.length || 0)) }).map((_, index) => (
              <div className="seat vacant" key={index}><div aria-hidden="true">+</div><b>OPEN SEAT</b><small>WAITING</small></div>
            ))}
          </div>
          <SpectatorList names={room?.spectators} className="bluff-spectator-list" />
          {session.spectating ? (
            <p className="waiting-host" role="status">SPECTATING · WAITING FOR THE HOST TO START</p>
          ) : room?.is_host ? (
            <button className="gold" type="button" disabled={(room?.players.length || 0) < 2 || busy} onClick={() => void run(() => api.start(session.gameId))}>
              {busy ? 'STARTING…' : `START GAME · ${room?.deck_count || 1} ${(room?.deck_count || 1) === 1 ? 'DECK' : 'DECKS'}`}
            </button>
          ) : (
            <p className="waiting-host" role="status">WAITING FOR THE HOST TO START</p>
          )}
          <small>{room?.deck_count || 1} {(room?.deck_count || 1) === 1 ? 'deck' : 'decks'} · up to 8 seats · 25-second turns · A♠ opens</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
        {confirmDialog}
      </main>
    );
  }

  if (screen === 'game' && session && game) {
    const quick = !!room?.matchmaking;
    if (game.status === 'finished') {
      const entries = (game.finishing_order || []).map((id: string) => {
        const player = game.players.find((item: any) => item.id === id);
        return { id, name: player?.name || 'Player', picture: player?.picture };
      });
      const champion = game.finishing_order?.[0] === session.playerId;
      return (
        <main className="page casino bl-results-page">
          {session.spectating ? (
            <button className="back" type="button" disabled={busy} onClick={() => void leaveSpectating()}>← LEAVE SPECTATING</button>
          ) : null}
          {accountChip()}
          {reveal && <BluffReveal key={reveal.key} data={reveal} fx={fx} onCue={cue} onDone={() => setReveal(null)} />}
          {fx && champion && !reveal && <Confetti count={80} />}
          <section className="results" aria-labelledby="bl-results-title">
            <SpectatorList names={room?.spectators} className="bluff-spectator-list" />
            <span className="eyebrow">FINAL TABLE</span><h2 id="bl-results-title">{champion ? 'YOU WIN!' : 'STANDINGS'}</h2>
            <Podium entries={entries} selfId={session.playerId} fx={fx} />
            <p className="leader-caption">The cards have spoken. The table remembers.</p>
            {session.spectating ? (
              <button className="gold" type="button" onClick={() => void leaveSpectating()}>LEAVE SPECTATING</button>
            ) : (
              <>
                {quick && <button className="gold" type="button" disabled={playingAgain} onClick={() => void playAgain()}>{playingAgain ? 'FINDING A TABLE…' : 'PLAY AGAIN'}</button>}
                <button className={quick ? 'dark' : 'gold'} type="button" onClick={resetBluffTable}>RETURN TO MENU</button>
              </>
            )}
            {error && <div className="err" role="alert">{error}</div>}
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
    const tableAnnouncement = announcement && describeEvent(announcement, game.players);
    const toggleCard = (index: number) => {
      haptic('select');
      setSelected((current) => current.includes(index) ? current.filter((item) => item !== index) : [...current, index]);
    };
    const currentName = game.players.find((player: any) => player.id === game.current_player_id)?.name || 'Player';
    const secondsLeft = Math.max(0, Math.min(turnLimit, Math.round(game.turn_seconds_left ?? turnLimit)));
    const hurry = !game.paused && secondsLeft <= 5;
    const canResume = game.paused_by === session.playerId || game.paused_by === 'system' || quick || room?.is_host
      || game.players.find((player: any) => player.id === game.paused_by)?.presence === 'left';
    return (
      <main className={`game bl-game ${motion ? 'motion' : ''}${shake ? ' bl-shake' : ''}${dealIntro ? ' bl-dealing' : ''}`}>
        <header>
          <div className="smallbrand">BLUFF ROYALE · BLUFF</div>
          <div className="bl-code">TABLE <b>{session.gameId}</b></div>
          {accountChip()}
          <div className="bl-head-actions">
            {session.spectating ? (
              <button type="button" onClick={() => void leaveSpectating()}>← LEAVE</button>
            ) : (
              <>
                <button type="button" onClick={() => void run(() => game.paused ? api.resume(session.gameId, session.playerId) : api.pause(session.gameId, session.playerId))}>{game.paused ? '▶ RESUME' : 'Ⅱ PAUSE'}</button>
                <button type="button" className="bl-exit" onClick={() => setBluffConfirm({
                  title: 'Leave this table?',
                  body: quick
                    ? 'You will give up your seat. You can jump into a new quick match any time.'
                    : 'Your seat stays visible as LEFT and the game goes on without you.',
                  label: 'LEAVE TABLE',
                  run: leaveTable,
                })}>EXIT</button>
              </>
            )}
          </div>
        </header>
        <SpectatorList names={room?.spectators} className="bluff-spectator-list" />
        <RoyaleTable game={game} playerId={session.playerId} motion={fx} />
        {!session.spectating && !quick && <RoomInvitePanel gameType="bluff" roomCode={session.gameId} />}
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
        {room?.is_host && !quick && !session.spectating && (
          <section className="host-kick-bar" aria-label="Host player controls">
            <b>HOST CONTROLS</b>
            {game.players.filter((player: any) => player.id !== session.playerId && !player.forfeited && !player.position).map((player: any) => (
              <button key={player.id} type="button" disabled={busy} onClick={() => setBluffConfirm({
                title: `Remove ${player.name}?`,
                body: `${player.name} will forfeit and the game continues without them.`,
                label: 'REMOVE PLAYER',
                run: () => run(() => api.kick(session.gameId, player.id)),
              })}>REMOVE {player.name}</button>
            ))}
          </section>
        )}
        <section className="hud" aria-label="Your hand and actions">
          <div className={`message bl-turn${turn && !game.paused ? ' mine' : ''}${hurry && turn ? ' hurry' : ''}`}>
            <div className="bl-turn-text" role="status" aria-live="polite">
              {session.spectating ? <><b>SPECTATING TABLE {session.gameId}</b><span>Players’ hands are hidden. Enjoy the show.</span></> : game.paused ? <><b>TABLE ON HOLD</b><span>{game.players.find((player: any) => player.id === game.paused_by)?.name || 'The table'} paused the game.</span></> : starter ? <><b>YOUR TURN · OPEN THE ROUND</b><span>Choose the rank you want everyone to claim.</span></> : turn ? <><b>YOUR TURN</b><span>Play, challenge the latest claim, or skip.</span></> : <><b>{currentName.toUpperCase()}’S TURN</b><span>Watch the table. Remember every claim.</span></>}
            </div>
            {!session.spectating && !game.paused && (
              <div className="bl-clock" role="timer" aria-label={`${secondsLeft} of ${turnLimit} seconds left`}>
                <span className="bl-clock-num" aria-hidden="true">{secondsLeft}<small>/{turnLimit}s</small></span>
                <span className="bl-meter" aria-hidden="true"><i style={{ width: `${Math.max(0, secondsLeft - 1) / turnLimit * 100}%` }} /></span>
              </div>
            )}
          </div>
          {starter && (
            <div className="rankbar" role="group" aria-label="Choose the rank to claim">
              {R.map((item) => <button key={item} type="button" aria-pressed={item === rank} aria-label={`Claim ${item}`} className={item === rank ? 'selected' : ''} onClick={() => { haptic('select'); setRank(item); }}>{item}</button>)}
            </div>
          )}
          {session.spectating ? (
            <p className="spectating-notice">SPECTATING · Players’ hands are hidden</p>
          ) : (
            <div className="cards bl-hand" role="group" aria-label={`Your hand, ${game.your_hand.length} cards`}>
              {game.your_hand.map((card: string, index: number) => {
                const suit = card.slice(-1);
                return (
                  <button
                    key={`${card}-${index}`}
                    type="button"
                    aria-pressed={selected.includes(index)}
                    aria-label={cardLabel(card)}
                    disabled={!turn || game.paused}
                    onClick={() => toggleCard(index)}
                    className={`${'HD'.includes(suit) ? 'red' : ''} ${selected.includes(index) ? 'picked' : ''}`}
                    style={{ '--i': index } as React.CSSProperties}
                  ><span>{card.slice(0, -1)}</span><b>{sym[suit]}</b></button>
                );
              })}
            </div>
          )}
          <div className="actions bl-actions">
            {!session.spectating && <>
              <button type="button" className="playbtn" disabled={!turn || game.paused || !selected.length || busy} onClick={() => {
                launchFlyers();
                haptic('confirm');
                cue('card');
                void run(async () => {
                  await api.play(session.gameId, session.playerId, selected, starter ? rank : undefined);
                  setSelected([]);
                });
              }}>PLAY {selected.length ? `${selected.length} ${selected.length === 1 ? 'CARD' : 'CARDS'}` : ''}</button>
              {game.available_actions.includes('challenge') && <button type="button" className="bluff" disabled={game.paused || busy} onClick={() => {
                haptic('warning');
                void run(() => api.challenge(session.gameId, session.playerId));
              }}>CALL BLUFF</button>}
              {game.available_actions.includes('skip') && <button type="button" className="skip" disabled={game.paused || busy} onClick={() => void run(() => api.skip(session.gameId, session.playerId))}>SKIP</button>}
              {game.available_actions.includes('close_round') && <button type="button" className="skip" disabled={game.paused || busy} onClick={() => void run(() => api.closeRound(session.gameId, session.playerId))}>CLOSE ROUND</button>}
            </>}
          </div>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
        <DraggableChatLauncher storageKey="bl-chat-launcher-y" className="draggable-chat-anchor bl-chat-anchor">
        <button type="button" data-chat-drag-handle className="bl-chat-toggle" aria-expanded={chatOpen} aria-controls="bl-sheet" aria-label={chatUnread ? `Table chat, ${chatUnread} new` : 'Table chat and reactions'} onClick={() => setChatOpen((open) => !open)}>
          <span aria-hidden="true">💬</span>
          {chatUnread > 0 && <i className="bl-unread" aria-hidden="true">{chatUnread}</i>}
        </button>
        {chatOpen && (
          <>
            <aside id="bl-sheet" className="bl-sheet" role="region" aria-label="Reactions and table chat" onKeyDown={(event) => { if (event.key === 'Escape') setChatOpen(false); }}>
              <div className="bl-sheet-head">
                <b>REACTIONS &amp; CHAT</b>
                <button type="button" className="bl-sheet-close" aria-label="Close chat" autoFocus onClick={() => setChatOpen(false)}>✕</button>
              </div>
              <div className="emote-bar" role="group" aria-label="Send an emote">
                {emoteOptions.map((option) => (
                  <button
                    key={option.name}
                    type="button"
                    aria-label={`Send ${option.label} emote`}
                    title={option.label}
                    disabled={sendingEmote || game.status !== 'playing' || game.paused}
                    onClick={() => { haptic('tap'); void sendEmote(option.name); }}
                  >
                    {option.symbol}
                  </button>
                ))}
              </div>
              <section className="table-chat" aria-label="Table chat and reactions">
                <div className="dialogue-bar" id="bl-dialogue" role="group" aria-label="Send table talk">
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
              </section>
            </aside>
          </>
        )}
        </DraggableChatLauncher>
        {flyers.map((flyer) => (
          <span key={flyer.id} className="bl-flyer" aria-hidden="true" style={{ left: flyer.x, top: flyer.y, '--dx': `${flyer.dx}px`, '--dy': `${flyer.dy}px` } as React.CSSProperties}>♠</span>
        ))}
        {dealIntro && <DealIntro players={game.players.length} fx={fx} />}
        {reveal && <BluffReveal key={reveal.key} data={reveal} fx={fx} onCue={cue} onDone={() => setReveal(null)} />}
        {game.paused && (
          <div className="pause" role="dialog" aria-modal="true" aria-label="Game paused">
            {confirmQuit ? (
              <article className="pause-card">
                <h2>QUIT TO MENU?</h2>
                <p>{quick ? 'You will give up your seat at this table.' : 'Your seat stays visible as LEFT. Turns will continue using the normal timeout rules.'}</p>
                <button className="gold" type="button" disabled={busy} onClick={() => void leaveTable()}>{busy ? 'LEAVING…' : 'LEAVE TABLE'}</button>
                <button className="dark" type="button" onClick={() => setConfirmQuit(false)}>CANCEL</button>
              </article>
            ) : pausePanel === 'options' ? (
              <article className="pause-card pause-options">
                <span>Ⅱ TABLE PAUSED</span>
                <h2>OPTIONS</h2>
                <label>PLAYER NAME<input value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} /></label>
                <div><span>SOUND &amp; TABLE CUES</span><button type="button" aria-pressed={sound} className={sound ? 'toggle on' : 'toggle'} onClick={() => { setSound(!sound); localStorage.setItem('br_sound', sound ? 'off' : 'on'); }}>{sound ? 'ON' : 'OFF'}</button></div>
                <div><span>TABLE ANIMATIONS</span><button type="button" aria-pressed={motion} className={motion ? 'toggle on' : 'toggle'} onClick={() => { setMotion(!motion); localStorage.setItem('br_motion', motion ? 'off' : 'on'); }}>{motion ? 'ON' : 'OFF'}</button></div>
                <div><span>HAPTIC FEEDBACK</span><button type="button" aria-pressed={haptics} className={haptics ? 'toggle on' : 'toggle'} onClick={() => { setHaptics(!haptics); localStorage.setItem('br_haptics', haptics ? 'off' : 'on'); }}>{haptics ? 'ON' : 'OFF'}</button></div>
                <button className="dark" type="button" onClick={() => setPausePanel('menu')}>BACK TO PAUSE MENU</button>
              </article>
            ) : (
              <article className="pause-card">
                <div aria-hidden="true">Ⅱ</div>
                <h2>TABLE PAUSED</h2>
                <p>{game.paused_by === 'system' ? `Turn clock frozen at ${game.turn_seconds_left}s` : `${game.players.find((player: any) => player.id === game.paused_by)?.name || 'A player'} put the table on hold.`}</p>
                {!session.spectating && canResume ? (
                  <button className="gold" type="button" disabled={busy} onClick={() => void run(() => api.resume(session.gameId, session.playerId))}>RESUME GAME</button>
                ) : (
                  <p className="waiting-host" role="status">{session.spectating ? 'WAITING FOR THE TABLE TO RESUME' : 'WAITING FOR THE HOST OR PAUSING PLAYER'}</p>
                )}
                {!session.spectating && <button className="dark" type="button" onClick={() => setPausePanel('options')}>OPTIONS</button>}
                {!session.spectating && <button className="quit-button" type="button" onClick={() => setConfirmQuit(true)}>QUIT TO MENU</button>}
              </article>
            )}
          </div>
        )}
        {confirmDialog}
      </main>
    );
  }
  return <main className="splash"><h1>CONNECTING…</h1></main>;
}

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <AppUpdatePrompt />
  </>,
);
