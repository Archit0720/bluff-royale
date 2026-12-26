import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from './api';

type GameType = 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep';
type Props = {
  onBack: () => void;
  onEnterRoom: (gameType: GameType, roomCode: string) => void;
};

const inviteGameName = (type: string) => ({ teen_patti: 'TEEN PATTI', drawing_guess: 'DRAW & GUESS', seep: 'SEEP' } as Record<string, string>)[type] || 'BLUFF';

export default function FriendsHub({ onBack, onEnterRoom }: Props) {
  const [data, setData] = useState<any>(null);
  const [invites, setInvites] = useState<any[]>([]);
  const [friendCode, setFriendCode] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [nextData, nextInvites] = await Promise.all([
      api.social(),
      api.socialInvites(),
    ]);
    setData(nextData);
    setInvites(nextInvites);
    setError('');
  }, []);

  useEffect(() => {
    refresh().catch((cause) => {
      setError(cause instanceof Error ? cause.message : 'Could not load friends and invites.');
    });
    const interval = window.setInterval(() => {
      refresh().catch((cause) => {
        setError(cause instanceof Error ? cause.message : 'Could not refresh friends and invites.');
      });
    }, 15000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  async function run(action: () => Promise<any>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The request could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  async function addFriend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = friendCode.trim().toUpperCase();
    if (!code) return;
    await run(async () => {
      await api.sendFriendRequest(code);
      setFriendCode('');
      setNotice('Friend request sent.');
    });
  }

  async function copyFriendCode() {
    setError('');
    try {
      await navigator.clipboard.writeText(data.friend_code);
      setNotice('Your friend code was copied.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not copy the friend code.');
    }
  }

  async function shareFriendCode() {
    setError('');
    setNotice('');
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Add me on Bluff Royale',
          text: `Add me as a friend on Bluff Royale with my friend code: ${data.friend_code}`,
        });
        setNotice('Friend code shared.');
      } else {
        await navigator.clipboard.writeText(
          `Add me as a friend on Bluff Royale with my friend code: ${data.friend_code}`,
        );
        setNotice('Friend code message copied.');
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setError(cause instanceof Error ? cause.message : 'Could not share the friend code.');
    }
  }

  async function answerInvite(invite: any, accept: boolean) {
    setBusy(true);
    setError('');
    try {
      const result = await api.respondRoomInvite(invite.id, accept);
      await refresh();
      if (result.accepted) onEnterRoom(result.game_type, result.room_code);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not respond to the invite.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page friends-page">
      <button className="back" type="button" onClick={onBack}>← MENU</button>
      <section className="friends-panel">
        <span className="eyebrow">BLUFF ROYALE · YOUR PEOPLE</span>
        <h2>FRIENDS &amp; INVITES</h2>
        {data && (
          <>
            <div className="friend-code-card">
              <div>
                <small>YOUR FRIEND CODE · SHARE THIS WITH A FRIEND</small>
                <b>{data.friend_code}</b>
              </div>
              <div className="friend-code-actions">
                <button className="dark" disabled={busy} onClick={() => void copyFriendCode()}>COPY CODE</button>
                <button className="gold" disabled={busy} onClick={() => void shareFriendCode()}>SHARE CODE</button>
              </div>
            </div>
            <p className="friend-code-help">
              They can paste your code under “Add a friend by code” and send you a request.
              Accept it in “Incoming friend requests” to connect.
            </p>
            <form className="friend-add-form" onSubmit={(event) => void addFriend(event)}>
              <label htmlFor="friend-code">ADD A FRIEND · ENTER THEIR 12-CHARACTER CODE</label>
              <div><input id="friend-code" value={friendCode} maxLength={12} autoCapitalize="characters" placeholder="PA7K3M8PQ2X4" onChange={(event) => setFriendCode(event.target.value.toUpperCase())} /><button className="gold" type="submit" disabled={busy || friendCode.trim().length !== 12}>SEND REQUEST</button></div>
            </form>

            <section className="friends-section">
              <h3>INCOMING FRIEND REQUESTS</h3>
              {data.incoming_requests.length ? data.incoming_requests.map((request: any) => (
                <article className="friend-row" key={request.id}>
                  <div><b>{request.display_name}</b><small>{request.friend_code}</small></div>
                  <div>
                    <button className="gold" disabled={busy} onClick={() => void run(() => api.respondFriendRequest(request.id, true))}>ACCEPT</button>
                    <button className="dark" disabled={busy} onClick={() => void run(() => api.respondFriendRequest(request.id, false))}>DECLINE</button>
                  </div>
                </article>
              )) : <p className="empty">No new friend requests.</p>}
            </section>

            <section className="friends-section">
              <h3>YOUR FRIENDS · {data.friends.length}</h3>
              {data.friends.length ? data.friends.map((friend: any) => (
                <article className="friend-row" key={friend.id}>
                  <div className="friend-identity">
                    {friend.picture ? <img src={friend.picture} alt="" referrerPolicy="no-referrer" /> : <span>{friend.display_name.slice(0, 1).toUpperCase()}</span>}
                    <div className="friend-identity-copy">
                      <b>{friend.display_name}</b>
                      <small className={`friend-presence${friend.online ? ' is-online' : ''}`}>
                        <i aria-hidden="true" />{friend.online ? 'ONLINE' : 'OFFLINE'}
                      </small>
                      <small>{friend.friend_code}</small>
                    </div>
                  </div>
                  <button className="dark" disabled={busy} onClick={() => {
                    if (window.confirm(`Remove ${friend.display_name} from your friends?`)) {
                      void run(() => api.removeFriend(friend.id));
                    }
                  }}>REMOVE</button>
                </article>
              )) : <p className="empty">Share your friend code to start building your list.</p>}
              {!!data.outgoing_requests.length && (
                <div className="outgoing-requests">
                  {data.outgoing_requests.map((request: any) => <small key={request.id}>Request sent to {request.display_name}</small>)}
                </div>
              )}
            </section>

            <section className="friends-section">
              <h3>ROOM INVITES</h3>
              {invites.filter((invite) => invite.direction === 'incoming').length
                ? invites.filter((invite) => invite.direction === 'incoming').map((invite: any) => (
                  <article className="friend-row" key={invite.id}>
                    <div><b>{invite.display_name} invited you</b><small>{inviteGameName(invite.game_type)} · ROOM {invite.room_code}</small></div>
                    <div>
                      <button className="gold" disabled={busy} onClick={() => void answerInvite(invite, true)}>JOIN / WATCH</button>
                      <button className="dark" disabled={busy} onClick={() => void answerInvite(invite, false)}>DECLINE</button>
                    </div>
                  </article>
                ))
                : <p className="empty">No room invites right now.</p>}
              {invites.filter((invite) => invite.direction === 'outgoing').map((invite: any) => (
                <article className="friend-row friend-outgoing" key={invite.id}>
                  <div><b>Invite sent to {invite.display_name}</b><small>{inviteGameName(invite.game_type)} · ROOM {invite.room_code}</small></div>
                  <span>PENDING</span>
                </article>
              ))}
            </section>
          </>
        )}
        {notice && <p className="feedback-status" role="status">{notice}</p>}
        {error && <div className="err" role="alert">{error}</div>}
      </section>
    </main>
  );
}
