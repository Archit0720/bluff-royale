import { useEffect, useState } from 'react';
import { api } from './api';

type Props = {
  gameType: 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep';
  roomCode: string;
};

export default function RoomInvitePanel({ gameType, roomCode }: Props) {
  const [friends, setFriends] = useState<any[]>([]);
  const [friendId, setFriendId] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.social().then((data) => {
      setFriends(data.friends);
      setFriendId(data.friends[0]?.id || '');
    }).catch((cause) => {
      setError(cause instanceof Error ? cause.message : 'Could not load your friends.');
    });
  }, []);

  async function shareLink() {
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('game', gameType);
    url.searchParams.set('room', roomCode);
    setError('');
    try {
      if (navigator.share) {
        await navigator.share({
          title: `Join my ${gameType === 'teen_patti' ? 'Teen Patti' : gameType === 'drawing_guess' ? 'Draw & Guess' : gameType === 'seep' ? 'Seep' : 'Bluff'} room on Bluff Royale`,
          text: `Room code: ${roomCode}`,
          url: url.toString(),
        });
        setMessage('Invite link shared.');
      } else {
        await navigator.clipboard.writeText(url.toString());
        setMessage('Invite link copied.');
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setError(cause instanceof Error ? cause.message : 'Could not share the invite link.');
    }
  }

  async function inviteFriend() {
    if (!friendId) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.sendRoomInvite(friendId, gameType, roomCode);
      setMessage('Room invite sent.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send the room invite.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="room-invite">
      <div className="room-invite-actions">
        <button className="dark" onClick={() => void shareLink()}>↗ SHARE ROOM LINK</button>
        <button className="dark" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? '− HIDE FRIEND INVITES' : '♙ INVITE A FRIEND'}</button>
      </div>
      {open && (
        <div className="room-invite-friend">
          {friends.length ? (
            <>
              <select aria-label="Choose a friend to invite" value={friendId} onChange={(event) => setFriendId(event.target.value)}>
                {friends.map((friend) => <option key={friend.id} value={friend.id}>{friend.display_name}</option>)}
              </select>
              <button className="gold" disabled={busy || !friendId} onClick={() => void inviteFriend()}>{busy ? 'SENDING…' : 'SEND INVITE'}</button>
            </>
          ) : <p>Add friends with their Bluff Royale friend code to send in-app invitations.</p>}
        </div>
      )}
      {message && <small className="room-invite-message" role="status">{message}</small>}
      {error && <small className="room-invite-error" role="alert">{error}</small>}
    </section>
  );
}
