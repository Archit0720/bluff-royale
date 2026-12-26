import { Capacitor } from '@capacitor/core';

const API = '/api';
const MOBILE_API = (
  import.meta.env.VITE_MOBILE_API_URL || 'https://bluff-royale-kuuq.onrender.com'
).replace(/\/+$/, '');
const API_BASE = Capacitor.isNativePlatform() ? MOBILE_API : API;

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

async function q(path: string, options: RequestInit = {}) {
  const response = await fetch(API_BASE + path, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  let data: any;
  try {
    data = await response.json();
  } catch {
    const message = response.ok
      ? 'The server returned an unexpected response. Try again shortly.'
      : `The game server is temporarily unavailable (HTTP ${response.status}).`;
    throw new ApiError(message, response.status);
  }
  if (!response.ok) {
    throw new ApiError(data.detail || `Request failed (${response.status})`, response.status);
  }
  return data;
}

const post = (path: string, body?: unknown) =>
  q(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });

export const api = {
  nonce: () => q('/auth/nonce'),
  guest: () => post('/auth/guest', {}),
  login: (credential: string, nonce: string) => post('/auth/google', { credential, nonce }),
  me: () => q('/auth/me'),
  setupUsername: (username: string) => post('/auth/me/username', { username }),
  profile: () => q('/auth/me/profile'),
  updateProfile: (display_name: string, status: string, avatar_id: string | null, city: string) =>
    q('/auth/me/profile', {
      method: 'PATCH',
      body: JSON.stringify({ display_name, status, avatar_id, city }),
    }),
  logout: () => post('/auth/logout', {}),
  create: (player_name: string, deck_count = 1) =>
    post('/games', { player_name, deck_count }),
  quickMatch: (player_name: string, deck_count = 1) =>
    post('/games/matchmaking/quick', { player_name, deck_count }),
  join: (gameId: string, player_name: string) =>
    post(`/games/${gameId}/join`, { player_name }),
  spectate: (gameId: string) => post(`/games/${gameId}/spectate`, {}),
  leaveSpectating: (gameId: string) => post(`/games/${gameId}/spectate/leave`, {}),
  kick: (gameId: string, playerId: string) =>
    post(`/games/${gameId}/players/${playerId}/kick`, {}),
  room: (gameId: string) => q(`/games/${gameId}`),
  start: (gameId: string) => post(`/games/${gameId}/start`),
  state: (gameId: string, _playerId?: string) => q(`/games/${gameId}/state`),
  play: (gameId: string, _playerId: string, card_indices: number[], claimed_rank?: string) =>
    post(`/games/${gameId}/play`, { card_indices, claimed_rank }),
  skip: (gameId: string, _playerId?: string) => post(`/games/${gameId}/skip`, {}),
  closeRound: (gameId: string, _playerId?: string) => post(`/games/${gameId}/close-round`, {}),
  challenge: (gameId: string, _playerId?: string) => post(`/games/${gameId}/challenge`, {}),
  pause: (gameId: string, _playerId?: string) => post(`/games/${gameId}/pause`, {}),
  resume: (gameId: string, _playerId?: string) => post(`/games/${gameId}/resume`, {}),
  emote: (
    gameId: string,
    emote: 'laugh' | 'wow' | 'clap' | 'heart' | 'bluff' | 'cool' | 'fire' | 'crown' | 'eyes' | 'sweat' | 'shrug',
  ) =>
    post(`/games/${gameId}/emote`, { emote }),
  dialogue: (
    gameId: string,
    message:
      | {
          dialogue:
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
        }
      | { custom_text: string },
  ) => post(`/games/${gameId}/dialogue`, message),
  leave: (gameId: string) => post(`/games/${gameId}/leave`, {}),
  history: (_playerName?: string) => q('/auth/me/matches'),
  social: () => q('/social/me'),
  socialLeaderboard: () => q('/social/leaderboard'),
  sendFriendRequest: (friend_code: string) => post('/social/requests', { friend_code }),
  respondFriendRequest: (requestId: string, accept: boolean) =>
    post(`/social/requests/${requestId}/respond`, { accept }),
  seatProfile: (game_type: 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep', room_code: string, player_id: string) =>
    post('/social/seat/profile', { game_type, room_code, player_id }),
  addSeatFriend: (game_type: 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep', room_code: string, player_id: string) =>
    post('/social/seat/friend', { game_type, room_code, player_id }),
  reportSeatPlayer: (
    game_type: 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep',
    room_code: string,
    player_id: string,
    reason: 'abusive_language' | 'cheating' | 'intentional_harm' | 'spam' | 'impersonation' | 'other',
    details: string,
  ) => post('/social/seat/report', { game_type, room_code, player_id, reason, details }),
  removeFriend: (friendId: string) =>
    q(`/social/friends/${friendId}`, { method: 'DELETE' }),
  socialInvites: () => q('/social/invites'),
  sendRoomInvite: (
    recipient_id: string,
    game_type: 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep',
    room_code: string,
  ) => post('/social/invites', { recipient_id, game_type, room_code }),
  respondRoomInvite: (inviteId: string, accept: boolean) =>
    post(`/social/invites/${inviteId}/respond`, { accept }),
  recordVisit: () => post('/analytics/visit', {}),
  analytics: () => q('/analytics/summary'),
  adminLogs: (period: 'today' | 'week' | 'month' | 'year' = 'today') =>
    q(`/analytics/logs?period=${period}`),
  announcements: () => q('/analytics/announcements'),
  readAnnouncements: () => post('/analytics/announcements/read', {}),
  createAnnouncement: (title: string, message: string, pinned = false) =>
    post('/analytics/announcements', { title, message, pinned }),
  feedback: (message: string) => post('/feedback', { message }),
  teenPattiCreate: (player_name: string) =>
    post('/teen-patti/rooms', { player_name }),
  teenPattiJoin: (gameId: string, player_name: string) =>
    post(`/teen-patti/rooms/${gameId}/join`, { player_name }),
  teenPattiRoom: (gameId: string) => q(`/teen-patti/rooms/${gameId}`),
  teenPattiState: (gameId: string) => q(`/teen-patti/rooms/${gameId}/state`),
  teenPattiStart: (gameId: string, hands: 3 | 5 | 10) =>
    post(`/teen-patti/rooms/${gameId}/start`, { hands }),
  teenPattiNextHand: (gameId: string) =>
    post(`/teen-patti/rooms/${gameId}/next-hand`, {}),
  teenPattiQuickMatch: (hands: 3 | 5 | 10) =>
    post('/teen-patti/rooms/matchmaking/quick', { hands }),
  teenPattiLeaveLobby: (gameId: string) => post(`/teen-patti/rooms/${gameId}/leave`, {}),
  teenPattiRematch: (gameId: string, hands: 3 | 5 | 10) =>
    post(`/teen-patti/rooms/${gameId}/rematch`, { hands }),
  teenPattiSpectate: (gameId: string) =>
    post(`/teen-patti/rooms/${gameId}/spectate`, {}),
  teenPattiLeaveSpectating: (gameId: string) =>
    post(`/teen-patti/rooms/${gameId}/spectate/leave`, {}),
  teenPattiAction: (
    gameId: string,
    action: 'see' | 'chaal' | 'double' | 'fold' | 'show' | 'accept_show' | 'decline_show',
  ) => post(`/teen-patti/rooms/${gameId}/action`, { action }),
  teenPattiEmote: (gameId: string, emote: string) =>
    post(`/teen-patti/rooms/${gameId}/emote`, { emote }),
  teenPattiDialogue: (gameId: string, message: unknown) =>
    post(`/teen-patti/rooms/${gameId}/dialogue`, message),
  drawingQuickMatch: () => post('/drawing-guess/rooms/matchmaking/quick', {}),
  drawingLeaveLobby: (gameId: string) => post(`/drawing-guess/rooms/${gameId}/leave`, {}),
  drawingCreate: (player_name: string) =>
    post('/drawing-guess/rooms', { player_name }),
  drawingJoin: (gameId: string, player_name: string) =>
    post(`/drawing-guess/rooms/${gameId}/join`, { player_name }),
  drawingSpectate: (gameId: string) =>
    post(`/drawing-guess/rooms/${gameId}/spectate`, {}),
  drawingLeaveSpectating: (gameId: string) =>
    post(`/drawing-guess/rooms/${gameId}/spectate/leave`, {}),
  drawingRoom: (gameId: string) => q(`/drawing-guess/rooms/${gameId}`),
  drawingState: (gameId: string) => q(`/drawing-guess/rooms/${gameId}/state`),
  drawingStart: (gameId: string) =>
    post(`/drawing-guess/rooms/${gameId}/start`, {}),
  drawingChooseWord: (gameId: string, word: string) =>
    post(`/drawing-guess/rooms/${gameId}/choose-word`, { word }),
  drawingStroke: (gameId: string, stroke: unknown) =>
    post(`/drawing-guess/rooms/${gameId}/stroke`, stroke),
  drawingClear: (gameId: string) =>
    post(`/drawing-guess/rooms/${gameId}/clear`, {}),
  drawingGuess: (gameId: string, guess: string) =>
    post(`/drawing-guess/rooms/${gameId}/guess`, { guess }),
  drawingChat: (gameId: string, text: string) =>
    post(`/drawing-guess/rooms/${gameId}/chat`, { text }),
  drawingRate: (gameId: string, rating: number) =>
    post(`/drawing-guess/rooms/${gameId}/rate`, { rating }),
  seepQuickMatch: (mode: '1v1' | '2v2') =>
    post('/seep/rooms/matchmaking/quick', { mode }),
  seepLeaveLobby: (gameId: string) => post(`/seep/rooms/${gameId}/leave`, {}),
  seepCreate: (player_name: string) =>
    post('/seep/rooms', { player_name }),
  seepJoin: (gameId: string, player_name: string) =>
    post(`/seep/rooms/${gameId}/join`, { player_name }),
  seepSpectate: (gameId: string) =>
    post(`/seep/rooms/${gameId}/spectate`, {}),
  seepLeaveSpectating: (gameId: string) =>
    post(`/seep/rooms/${gameId}/spectate/leave`, {}),
  seepRoom: (gameId: string) => q(`/seep/rooms/${gameId}`),
  seepState: (gameId: string) => q(`/seep/rooms/${gameId}/state`),
  seepStart: (gameId: string, mode: '1v1' | '2v2') =>
    post(`/seep/rooms/${gameId}/start`, { mode }),
  seepBid: (gameId: string, bid_value: number) =>
    post(`/seep/rooms/${gameId}/bid`, { bid_value }),
  seepAction: (
    gameId: string,
    action: 'capture' | 'build' | 'break' | 'throw',
    card: string,
    floor_ids: string[],
    house_value?: number,
  ) => post(`/seep/rooms/${gameId}/action`, { action, card, floor_ids, house_value }),
  seepRematch: (gameId: string) =>
    post(`/seep/rooms/${gameId}/rematch`, {}),
  seepNextDeal: (gameId: string, dealer_player_id?: string) =>
    post(`/seep/rooms/${gameId}/next-deal`, { dealer_player_id }),
  seepChat: (gameId: string, text: string) =>
    post(`/seep/rooms/${gameId}/chat`, { text }),
  seepEmote: (gameId: string, emote: string) =>
    post(`/seep/rooms/${gameId}/emote`, { emote }),
  seepDialogue: (gameId: string, message: unknown) =>
    post(`/seep/rooms/${gameId}/dialogue`, message),
};
