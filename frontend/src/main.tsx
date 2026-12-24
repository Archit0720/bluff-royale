import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, api } from './api';
import GoogleSignIn from './GoogleSignIn';
import FriendsHub from './FriendsHub';
import RoyaleTable from './RoyaleTable';
import RoomInvitePanel from './RoomInvitePanel';
import SpectatorList from './SpectatorList';
import PlayerActionMenu from './PlayerActionMenu';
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
type Profile = { display_name: string; picture: string | null; status?: string; username?: string | null; username_set?: boolean };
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
  const [haptics, setHaptics] = useState(localStorage.getItem('br_haptics') !== 'off');
  const [homeTab, setHomeTab] = useState<'stage' | 'history' | 'rules'>('stage');
  const [gameEntryType, setGameEntryType] = useState<'bluff' | 'teen_patti' | 'drawing_guess' | 'seep'>('bluff');
  const [usernameSetup, setUsernameSetup] = useState('');
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [friendsOnline, setFriendsOnline] = useState(0);
  const [friendRequests, setFriendRequests] = useState(0);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [unreadAnnouncements, setUnreadAnnouncements] = useState(0);
  const [announcementPopup, setAnnouncementPopup] = useState<any | null>(null);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementMessage, setAnnouncementMessage] = useState('');
  const [announcementPinned, setAnnouncementPinned] = useState(false);
  const [announcementSaving, setAnnouncementSaving] = useState(false);
  const [logsPeriod, setLogsPeriod] = useState<'today' | 'week' | 'month' | 'year'>('today');
  const [logsData, setLogsData] = useState<any>(null);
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
      setScreen(authIntent === 'profile' ? 'profile' : 'signin');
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

  async function openMenuHistory() {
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
      return;
    }
    let active = true;
    const refreshAnnouncements = () => api.announcements().then((data) => {
      if (!active) return;
      setAnnouncements(data.announcements || []);
      setUnreadAnnouncements(Number(data.unread_count || 0));
      const newestUnread = (data.announcements || []).find((item: any) => !item.read);
      if (newestUnread) setAnnouncementPopup(newestUnread);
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
      if (haptics && 'vibrate' in navigator) navigator.vibrate(control.classList.contains('gold') ? 18 : 8);
    };
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, [playUiSound, haptics]);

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
        {announcementPopup && (
          <div className="announcement-popup" role="dialog" aria-modal="false">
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
                : <span>{auth.status === 'signed_in' ? auth.profile.display_name.slice(0, 1).toUpperCase() : 'P'}</span>}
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
            <button className="home-icon-button" aria-label="Stats" title="Stats" onClick={() => auth.status === 'signed_in' ? void openProfile() : setScreen('profile')}><svg className="stats-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V11h3v9H5Zm5.5 0V6h3v14h-3Zm5.5 0V3h3v17h-3Z"/><path d="M3 21h18"/></svg></button>
            <button className="home-icon-button friend-icon" aria-label="Friends" title="Friends" onClick={() => auth.status === 'signed_in' ? setScreen('friends') : requestEntry('friends')}>
              <svg className="friends-symbol" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9" r="2.5"/><path d="M3.5 19c.4-3.7 2.3-5.5 5.5-5.5s5.1 1.8 5.5 5.5H3.5Zm10.5-1.1c.3-2.4 1.7-3.8 4-3.8 2.3 0 3.7 1.4 4 3.8H14Z"/></svg>
              {friendRequests > 0 ? <b className="friend-request-badge">{friendRequests}</b> : friendsOnline > 0 ? <b className="friend-online-badge">{friendsOnline}</b> : null}
            </button>
            <button className="home-icon-button" aria-label="Settings" title="Settings" onClick={() => setScreen('options')}><span className="settings-symbol" aria-hidden="true">⚙</span></button>
            <button className="home-icon-button" aria-label="About" title="About" onClick={() => setScreen('guide')}><span className="about-symbol" aria-hidden="true">ⓘ</span></button>
          </nav>
        </header>
        {authError && <div className="auth-status" role="status">{authError}</div>}
        {homeTab === 'stage' && (
          <section className="home-stage" aria-label="Bluff Royale">
            <div className="home-stage-suits" aria-hidden="true"><span>♠</span><span>♥</span><span>♣</span><span>♦</span></div>
            <div className="home-stage-copy">
              <span>PLAYADDA</span>
              <h1>BLUFF <b>ROYALE</b></h1>
              <p>Read the table. Sell the story. Catch the bluff.</p>
            </div>
          </section>
        )}
        <nav className="home-tabs" aria-label="Main menu">
          <button className={homeTab === 'history' ? 'active' : ''} onClick={() => void openMenuHistory()}><span aria-hidden="true">◷</span><b>HISTORY</b></button>
          <button className={homeTab === 'rules' ? 'active' : ''} onClick={() => setHomeTab('rules')}><span aria-hidden="true">▤</span><b>RULES</b></button>
        </nav>
        {homeTab === 'stage' && (
          <section className="home-game-list" id="home-games" aria-label="Games">
            {[
              ['♠', 'BLUFF ROYALE', 'Claim the rank, hide the cards, catch the lie.', '2–8 players', 'play'],
              ['♛', 'TEEN PATTI', 'Three cards, sharp reads, virtual-coin showdowns.', '2–8 players', 'teen-patti'],
              ['✎', 'DRAW & GUESS', 'Sketch a secret prompt and race to solve it.', '2–8 players', 'drawing-guess'],
              ['♦', 'SEEP', 'Capture the floor, build houses, sweep for points.', '2 or 4 players', 'seep'],
            ].map(([icon, name, text, players, target]) => (
              <button key={name} className="home-game-row" onClick={() => {
                setGameEntryType(target === 'teen-patti' ? 'teen_patti' : target === 'drawing-guess' ? 'drawing_guess' : target === 'seep' ? 'seep' : 'bluff');
                if (target === 'teen-patti') setScreen('game-entry');
                else if (target === 'drawing-guess') setScreen('game-entry');
                else if (target === 'seep') setScreen('game-entry');
                else setScreen('game-entry');
              }}>
                <i>{icon}</i>
                <span className="home-game-copy"><b>{name}</b><small>{text}</small></span>
                <em>{players}</em>
                <strong>PLAY →</strong>
              </button>
            ))}
          </section>
        )}
        {homeTab === 'history' && (
          <section className="home-history" aria-label="Match history">
            {history.length ? history.map((match: any, index: number) => (
              <article className="home-history-card" key={match.id || index}>
                <div className="home-history-icon">{match.game_type === 'teen_patti' ? '♛' : match.game_type === 'drawing_guess' ? '✎' : match.game_type === 'seep' ? '♦' : '♠'}</div>
                <div><small>{match.game_type === 'teen_patti' ? 'TEEN PATTI' : match.game_type === 'drawing_guess' ? 'DRAW & GUESS' : match.game_type === 'seep' ? 'SEEP' : 'BLUFF ROYALE'} · {match.room_code}</small><b>{new Date(match.finished_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</b></div>
                <div className="home-history-standing">{match.standings?.slice(0, 3).map((id: string, place: number) => <span key={id}><em>{place + 1}</em>{match.players.find((player: any) => player.id === id)?.name}</span>)}</div>
              </article>
            )) : <div className="empty">No completed matches yet. Your next table starts the story.</div>}
          </section>
        )}
        {homeTab === 'rules' && (
          <section className="home-rules" aria-label="Game rules">
            {[
              ['♠', 'BLUFF ROYALE', 'Keep the claimed rank fixed, add face-down cards, skip, or call bluff on the latest contributor. A caught lie makes that player take the pile; a true claim makes the challenger take it.'],
              ['♛', 'TEEN PATTI', 'Three-card hands rank from trail and pure sequence to high card. Match or raise the stake, fold weak hands, top up three times, and finish the selected 3, 5, or 10-hand match.'],
              ['✎', 'DRAW & GUESS', 'The drawer chooses one secret prompt and draws for 60 seconds. Guessers earn server-scored points; hints arrive at 20 and 40 seconds, then the drawing is rated.'],
              ['♦', 'SEEP', 'Capture loose floor cards or houses, build a 9–13 house while keeping a matching card, raise uncemented houses, and sweep the floor for bonus points.'],
            ].map(([icon, name, text]) => <article key={name}><i>{icon}</i><div><h3>{name}</h3><p>{text}</p></div></article>)}
            <button className="dark" onClick={() => setScreen('rules')}>READ COMPLETE RULES</button>
          </section>
        )}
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
        <footer>BLUFF ROYALE · v0.9 · © 2026</footer>
      </main>
    );
  }

  if (screen === 'game-entry') {
    const gameNames = {
      bluff: ['♠', 'BLUFF ROYALE'],
      teen_patti: ['♛', 'TEEN PATTI'],
      drawing_guess: ['✎', 'DRAW & GUESS'],
      seep: ['♦', 'SEEP'],
    } as const;
    const [icon, title] = gameNames[gameEntryType];
    const startQuick = async () => {
      if (auth.status !== 'signed_in') {
        setAuthIntent('play');
        setReturnScreen('game-entry');
        return;
      }
      if (gameEntryType === 'bluff') {
        setBusy(true);
        setError('');
        try {
          const match = await api.quickMatch(name || auth.profile.display_name, deckCount);
          setSession({ gameId: match.game_id, playerId: match.player_id, name: match.player_name });
          setScreen('lobby');
        } catch (cause) {
          await handleRequestError(cause);
        } finally {
          setBusy(false);
        }
      } else if (gameEntryType === 'teen_patti') {
        setBusy(true);
        try {
          const match = await api.teenPattiQuickMatch();
          setSession({ gameId: match.game_id, playerId: match.player_id, name: match.player_name });
          setScreen('teen-patti');
        } catch (cause) {
          await handleRequestError(cause);
        } finally {
          setBusy(false);
        }
      } else {
        setScreen(gameEntryType === 'drawing_guess' ? 'drawing-guess' : 'seep');
      }
    };
    return (
      <main className="page game-entry-page">
        {back}
        <section className="game-entry-panel">
          <div className="game-entry-mark">{icon}</div>
          <span className="eyebrow">CHOOSE YOUR TABLE</span>
          <h2>{title}</h2>
          <p>Jump into live matchmaking or open a private room for friends.</p>
          <div className="game-entry-actions">
            <button className="gold" disabled={busy} onClick={() => void startQuick()}><b>PLAY NOW</b><small>Find a table and start a match</small></button>
            <button className="dark" onClick={() => {
              if (auth.status !== 'signed_in') {
                setAuthIntent('play');
                setReturnScreen(gameEntryType === 'bluff' ? 'play' : gameEntryType === 'teen_patti' ? 'teen-patti' : gameEntryType === 'drawing_guess' ? 'drawing-guess' : 'seep');
                return;
              }
              setScreen(gameEntryType === 'bluff' ? 'play' : gameEntryType === 'teen_patti' ? 'teen-patti' : gameEntryType === 'drawing_guess' ? 'drawing-guess' : 'seep');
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
          <span className="eyebrow">PLAYADDA BULLETIN</span>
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
    const chartEntries = Object.entries(logsData?.registration_counts || {}).sort(([a], [b]) => a.localeCompare(b));
    const maxCount = Math.max(1, ...chartEntries.map(([, count]) => Number(count)));
    return (
      <main className="page logs-page">
        {back}
        <section className="logs-panel">
          <span className="eyebrow">ADMIN · ACCOUNT LOGS</span>
          <h2>SIGNUPS &amp; ACTIVITY</h2>
          <nav className="logs-periods" aria-label="Log period">
            {(['today', 'week', 'month', 'year'] as const).map((period) => (
              <button key={period} className={logsPeriod === period ? 'active' : ''} onClick={() => setLogsPeriod(period)}>{period.toUpperCase()}</button>
            ))}
          </nav>
          {logsData && (
            <>
              <div className="logs-kpis">
                <article><small>REGISTERED</small><b>{logsData.registered_users?.length || 0}</b><span>{logsPeriod}</span></article>
                <article><small>DAU TODAY</small><b>{logsData.dau_today || 0}</b><span>unique users</span></article>
                <article><small>ACTIVE · 24H</small><b>{logsData.active_24h || 0}</b><span>unique users</span></article>
                <article><small>DAU AVG</small><b>{logsData.dau_average || 0}</b><span>{logsPeriod}</span></article>
                <article><small>TOTAL USERS</small><b>{logsData.total_users || 0}</b><span>accounts</span></article>
              </div>
              <div className="logs-chart">
                <b>NEW REGISTRATIONS</b>
                {chartEntries.length ? <div className="logs-bars">{chartEntries.map(([day, count]) => (
                  <div key={day}><span style={{ height: `${Math.max(12, Number(count) / maxCount * 100)}%` }} /><small>{day.slice(5)}</small><em>{String(count)}</em></div>
                ))}</div> : <p>No registrations in this period.</p>}
              </div>
              <div className="logs-dau-chart">
                <b>DAILY ACTIVE USERS</b>
                {Object.keys(logsData.dau_by_day || {}).length ? <div className="logs-bars">{Object.entries(logsData.dau_by_day).sort(([a], [b]) => a.localeCompare(b)).map(([day, count]) => (
                  <div key={day}><span style={{ height: `${Math.max(12, Number(count) / Math.max(1, ...Object.values(logsData.dau_by_day as Record<string, number>)) * 100)}%` }} /><small>{day.slice(5)}</small><em>{String(count)}</em></div>
                ))}</div> : <p>No active-user activity in this period.</p>}
              </div>
              <div className="logs-table-wrap">
                <table className="logs-table">
                  <thead><tr><th>USERNAME</th><th>EMAIL</th><th>REGISTERED</th><th>LAST SEEN</th><th>STATUS</th></tr></thead>
                  <tbody>{logsData.registered_users?.map((user: any) => (
                    <tr key={user.id}><td>{user.username}</td><td>{user.email}</td><td>{user.registered_at ? new Date(user.registered_at * 1000).toLocaleString() : '—'}</td><td>{user.last_seen_at ? new Date(user.last_seen_at * 1000).toLocaleString() : '—'}</td><td><span className={user.banned ? 'log-banned' : 'log-active'}>{user.banned ? 'BANNED' : 'ACTIVE'}</span></td></tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          )}
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (screen === 'support') {
    return (
      <main className="page support-page">
        {back}
        <section className="support-panel">
          <span className="eyebrow">PLAYADDA SUPPORT</span>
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
              window.location.href = 'mailto:architdogra07@gmail.com?subject=PlayAdda%20Support&body=Player%20name%3A%0ARoom%20code%20(if%20any)%3A%0AIssue%20details%3A%0AExpected%20result%3A';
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
              <span className="game-card-icon">♠</span>
              <h3>BLUFF ROYALE</h3>
              <p>Read the table, sell the lie, and catch the bluff.</p>
              <button className="gold" onClick={() => { setGameEntryType('bluff'); setScreen('game-entry'); }}>PLAY BLUFF</button>
            </article>
            <article className="game-card teen-patti-card">
              <span className="game-card-icon">♛</span>
              <h3>TEEN PATTI</h3>
              <p>Three-card showdowns. Virtual coins only. No real-money gambling.</p>
              <button className="gold" onClick={() => { setGameEntryType('teen_patti'); setScreen('game-entry'); }}>PLAY TEEN PATTI</button>
            </article>
            <article className="game-card drawing-game-card">
              <span className="game-card-icon">✎</span>
              <h3>DRAW &amp; GUESS</h3>
              <p>Sketch the secret prompt, race to guess, and rate each masterpiece.</p>
              <button className="gold" onClick={() => { setGameEntryType('drawing_guess'); setScreen('game-entry'); }}>PLAY DRAW &amp; GUESS</button>
            </article>
            <article className="game-card seep-game-card">
              <span className="game-card-icon">♠</span>
              <h3>SEEP</h3>
              <p>Build houses, sweep the floor, and win the match with a partner or head-to-head.</p>
              <button className="gold" onClick={() => { setGameEntryType('seep'); setScreen('game-entry'); }}>PLAY SEEP</button>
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
          {(auth.status === 'signed_out' || auth.status === 'checking' || auth.status === 'signing_in') && (
            <div className="profile-signin">
              <div className="profile-signin-card">
                <span>♠</span>
                <small>PLAYADDA</small>
                <b>PLAYER PASS</b>
              </div>
              <div className="profile-signin-copy">
                <span className="eyebrow">ONE ACCOUNT · ALL TABLES</span>
                <h3>Sign in to enter the PlayAdda table</h3>
                <p>Sign in to enter the table and reserve your unique player name.</p>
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
                <div className="profile-card-suits" aria-hidden="true"><span>♠</span><span>♥</span></div>
                <div className="profile-identity">
                  {profileData.picture
                    ? <img src={profileData.picture} alt="" referrerPolicy="no-referrer" />
                    : <span>{profileData.display_name.slice(0, 1).toUpperCase()}</span>}
                  <div><small>PLAYER CARD</small><b>{profileData.username || profileData.display_name}</b><em>{profileData.status || 'Ready for the next table'}</em></div>
                </div>
              </div>
              <div className="profile-card-skills">
                <div className="profile-radar" aria-label="Player skill summary">
                  {(() => {
                    const stats = profileData.stats;
                    const played = Math.max(1, stats.games_played || 0);
                    const wins = (stats.bluff_wins || 0) + (stats.teen_patti_wins || 0) + (stats.drawing_guess_wins || 0);
                    const skills = {
                      Bluff: Math.min(100, 35 + (stats.bluff_wins || 0) * 8),
                      Strategy: Math.min(100, 30 + wins * 7),
                      Reading: Math.min(100, 28 + (stats.bluff_wins || 0) * 9),
                      Streak: Math.min(100, 20 + wins * 5),
                      Activity: Math.min(100, 18 + played * 6),
                    };
                    const points = Object.entries(skills).map(([label, value], index) => {
                      const angle = (-90 + index * 72) * Math.PI / 180;
                      const radius = 74 * (value as number) / 100;
                      return `${150 + Math.cos(angle) * radius},${150 + Math.sin(angle) * radius}`;
                    }).join(' ');
                    return (
                      <>
                        <svg viewBox="0 0 300 300" role="img" aria-label="Skill radar chart">
                          {[0.25, 0.5, 0.75, 1].map((scale) => <polygon key={scale} className="radar-grid" points={Object.entries(skills).map(([,], index) => { const angle = (-90 + index * 72) * Math.PI / 180; const radius = 74 * scale; return `${150 + Math.cos(angle) * radius},${150 + Math.sin(angle) * radius}`; }).join(' ')} />)}
                          <polygon className="radar-score" points={points} />
                          {Object.entries(skills).map(([label, value], index) => {
                            const angle = (-90 + index * 72) * Math.PI / 180;
                            return <text key={label} x={150 + Math.cos(angle) * 108} y={150 + Math.sin(angle) * 108} textAnchor="middle">{label}</text>;
                          })}
                        </svg>
                        <div className="profile-skill-list">{Object.entries(skills).map(([label, value]) => <div key={label}><span>{label}</span><b>{value}</b></div>)}</div>
                      </>
                    );
                  })()}
                </div>
              </div>
              <form className="profile-form" onSubmit={(event) => void saveProfile(event)}>
                {profileData.username_set
                  ? <label>USERNAME<input value={profileData.username || profileName} readOnly /><small>Permanent player identity.</small></label>
                  : <label>DISPLAY NAME<input value={profileName} maxLength={120} required onChange={(event) => setProfileName(event.target.value)} /></label>}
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
              <div className="profile-card-actions">
                <button className="dark" onClick={() => void openHistory()}>VIEW GAME HISTORY</button>
                <button className="gold" type="button" onClick={() => {
                  const card = document.querySelector('.profile-player-card') as HTMLElement | null;
                  if (!card) return;
                  const shareText = `${profileData.username || profileData.display_name} · ${profileData.stats.games_played} games · ${profileData.status || 'PlayAdda player'}`;
                  const canvas = document.createElement('canvas');
                  canvas.width = 1080;
                  canvas.height = 1920;
                  const ctx = canvas.getContext('2d');
                  if (!ctx) return;
                  const gradient = ctx.createLinearGradient(0, 0, 1080, 1920);
                  gradient.addColorStop(0, '#183829');
                  gradient.addColorStop(0.55, '#0a1710');
                  gradient.addColorStop(1, '#050805');
                  ctx.fillStyle = gradient;
                  ctx.fillRect(0, 0, 1080, 1920);
                  ctx.strokeStyle = '#d8b84f';
                  ctx.lineWidth = 8;
                  ctx.strokeRect(40, 40, 1000, 1840);
                  ctx.fillStyle = '#d8b84f';
                  ctx.font = '900 64px Georgia';
                  ctx.fillText('PLAYADDA', 80, 130);
                  ctx.fillStyle = '#fff4d2';
                  ctx.font = '900 82px Georgia';
                  ctx.fillText(profileData.username || profileData.display_name, 80, 360);
                  ctx.fillStyle = '#b9c7bd';
                  ctx.font = '32px Arial';
                  ctx.fillText(profileData.status || 'PlayAdda player', 80, 430);
                  ctx.fillStyle = '#d8b84f';
                  ctx.font = '900 150px Georgia';
                  ctx.fillText('♠', 760, 390);
                  ctx.fillStyle = '#f2dc91';
                  ctx.font = '900 58px Georgia';
                  ctx.fillText(`${profileData.stats.games_played || 0} GAMES`, 80, 610);
                  ctx.fillStyle = '#d6ded8';
                  ctx.font = '40px Arial';
                  ctx.fillText(`Bluff wins  ${profileData.stats.bluff_wins || 0}`, 80, 700);
                  ctx.fillText(`Teen Patti wins  ${profileData.stats.teen_patti_wins || 0}`, 80, 770);
                  ctx.fillText(`Draw & Guess wins  ${profileData.stats.drawing_guess_wins || 0}`, 80, 840);
                  canvas.toBlob((blob) => {
                    if (!blob) return;
                    const file = new File([blob], 'playadda-player-card.png', { type: 'image/png' });
                    if (navigator.share && navigator.canShare?.({ files: [file] })) {
                      void navigator.share({ title: 'My PlayAdda player card', text: shareText, files: [file] }).catch(() => undefined);
                    } else {
                      const url = URL.createObjectURL(blob);
                      const link = document.createElement('a');
                      link.href = url;
                      link.download = 'playadda-player-card.png';
                      link.click();
                      URL.revokeObjectURL(url);
                    }
                  }, 'image/png');
                }}>SHARE PLAYER CARD</button>
              </div>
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
          <h3 className="rules-game-heading">DRAW &amp; GUESS</h3>
          <div className="rules">
            <article><b>01</b><h3>CHOOSE THE WORD</h3><p>The drawer receives four curated prompts and has seven seconds to choose. The secret word stays private and the 60-second drawing turn begins immediately.</p></article>
            <article><b>02</b><h3>DRAW</h3><p>Use the canvas, colors, and brush sizes. Selected strokes are sent to all guessers in real time without exposing the drawer’s private prompt.</p></article>
            <article><b>03</b><h3>GUESS</h3><p>Two category hints appear at 20 and 40 seconds. Correct guesses turn green and receive server-scored points; incorrect guesses remain chat messages.</p></article>
            <article><b>04</b><h3>RATE THE DRAWING</h3><p>Each completed drawing has a seven-second rating window. Ratings and scores determine the final standings and become part of match history.</p></article>
          </div>
          <h3 className="rules-game-heading">SEEP · 1V1 OR 2V2</h3>
          <div className="rules">
            <article><b>01</b><h3>DEAL &amp; BID</h3><p>The first player receives four cards and bids 9–13 only for a value held in hand. The bidder then captures, builds, or throws the matching opening move before remaining cards are dealt.</p></article>
            <article><b>02</b><h3>CAPTURE</h3><p>A card captures loose floor cards that form one or more exact groups of its value, and can capture a house of the same value. When any capture is available, it must be taken.</p></article>
            <article><b>03</b><h3>BUILD</h3><p>Combine a played card with loose floor cards to make a house from 9–13. Keep a matching card in hand. A second house of the same value joins and strengthens the existing house.</p></article>
            <article><b>04</b><h3>BREAK &amp; PARTNER</h3><p>An opponent may raise an ordinary house and keep a card matching the new value. Cemented houses cannot be broken. In 2V2, partners sit opposite and share team captures and sweeps.</p></article>
            <article><b>05</b><h3>SCORE</h3><p>Spades score face value, aces score 1, and 10♦ scores 6. Sweeps score 25 on the opening sweep or 50 later. The first team to lead by 100 points wins the match.</p></article>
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
          <div><span>SOUND &amp; TABLE CUES<small>Original ambient tones, actions, and button clicks</small></span><button className={sound ? 'toggle on' : 'toggle'} onClick={() => { setSound(!sound); localStorage.setItem('br_sound', sound ? 'off' : 'on'); }}>{sound ? 'ON' : 'OFF'}</button></div>
          <div><span>TABLE ANIMATIONS<small>Glow and card motion</small></span><button className={motion ? 'toggle on' : 'toggle'} onClick={() => { setMotion(!motion); localStorage.setItem('br_motion', motion ? 'off' : 'on'); }}>{motion ? 'ON' : 'OFF'}</button></div>
          <div><span>HAPTIC FEEDBACK<small>Touch vibration for actions and turns</small></span><button className={haptics ? 'toggle on' : 'toggle'} onClick={() => { setHaptics(!haptics); localStorage.setItem('br_haptics', haptics ? 'off' : 'on'); }}>{haptics ? 'ON' : 'OFF'}</button></div>
          {auth.status === 'signed_in' && <button className="settings-signout" onClick={() => void signOut()}>SIGN OUT</button>}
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
              <b>{match.game_type === 'teen_patti' ? 'TEEN PATTI' : match.game_type === 'drawing_guess' ? 'DRAW & GUESS' : match.game_type === 'seep' ? 'SEEP' : 'BLUFF'} · ROOM {match.room_code}</b>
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
                <PlayerActionMenu player={player} gameType="bluff" roomCode={session.gameId} isSelf={player.id === session.playerId} isBot={player.is_bot} picture={player.picture}>
                  <div className="seat-avatar">{player.picture ? <img src={player.picture} alt="" referrerPolicy="no-referrer" /> : player.name[0]?.toUpperCase()}</div>
                </PlayerActionMenu>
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
                <div><span>HAPTIC FEEDBACK</span><button className={haptics ? 'toggle on' : 'toggle'} onClick={() => { setHaptics(!haptics); localStorage.setItem('br_haptics', haptics ? 'off' : 'on'); }}>{haptics ? 'ON' : 'OFF'}</button></div>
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
