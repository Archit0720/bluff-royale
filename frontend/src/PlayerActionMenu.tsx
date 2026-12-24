import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import './polish.css';

type GameType = 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep';

type Props = {
  player: { id: string; name: string; picture?: string | null };
  gameType: GameType;
  roomCode: string;
  isSelf?: boolean;
  isBot?: boolean;
  picture?: string | null;
  className?: string;
  children: ReactNode;
};

export default function PlayerActionMenu({ player, gameType, roomCode, isSelf = false, isBot = false, picture, className = '', children }: Props) {
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('cheating');
  const [details, setDetails] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    if (open) window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  async function showProfile() {
    setError('');
    setNotice('');
    try {
      const nextProfile = await api.seatProfile(gameType, roomCode, player.id);
      setProfile(nextProfile);
    } catch (cause) {
      setProfile({ display_name: player.name, picture: picture || null, status: '' });
    }
  }

  async function addFriend() {
    if (isSelf) return;
    setError('');
    setNotice('');
    try {
      await api.addSeatFriend(gameType, roomCode, player.id);
      setNotice('Friend request sent');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send friend request.');
    }
  }

  async function submitReport() {
    setError('');
    try {
      await api.reportSeatPlayer(gameType, roomCode, player.id, reason as any, details);
      setNotice('Report submitted');
      setReporting(false);
      setDetails('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit report.');
    }
  }

  return (
    <div className={`player-action-menu ${className}`} ref={menuRef}>
      <button
        type="button"
        className="player-action-trigger"
        aria-label={`Open actions for ${player.name}`}
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
          setNotice('');
          setError('');
          setProfile(null);
        }}
      >
        {children}
      </button>
      {open && (
        <div className="player-action-popover" role="menu">
          {profile ? (
            <div className="player-mini-profile">
              {profile.picture
                ? <img src={profile.picture} alt="" referrerPolicy="no-referrer" />
                : <span>{profile.display_name?.slice(0, 1).toUpperCase()}</span>}
              <div><b>{profile.display_name}</b><small>{profile.status || 'PlayAdda player'}</small></div>
            </div>
          ) : (
            <button role="menuitem" onClick={() => void showProfile()}><span>◉</span> PROFILE</button>
          )}
          {!isSelf && !isBot && <button role="menuitem" onClick={() => void addFriend()}><span>＋</span> ADD FRIEND</button>}
          {!isSelf && !isBot && !reporting && <button role="menuitem" className="player-action-danger" onClick={() => setReporting(true)}><span>⚑</span> REPORT</button>}
          {reporting && (
            <div className="player-report-form">
              <select aria-label="Report reason" value={reason} onChange={(event) => setReason(event.target.value)}>
                <option value="abusive_language">Abusive language</option>
                <option value="cheating">Using cheats or exploiting</option>
                <option value="intentional_harm">Intentional harm to gameplay</option>
                <option value="spam">Spam or repeated disruption</option>
                <option value="impersonation">Impersonation</option>
                <option value="other">Other</option>
              </select>
              <textarea aria-label="Report details" maxLength={300} value={details} onChange={(event) => setDetails(event.target.value)} placeholder="Optional details" />
              <button type="button" onClick={() => void submitReport()}>SUBMIT REPORT</button>
              <button type="button" className="player-action-cancel" onClick={() => setReporting(false)}>CANCEL</button>
            </div>
          )}
          {notice && <small className="player-action-notice">{notice}</small>}
          {error && <small className="player-action-error">{error}</small>}
        </div>
      )}
    </div>
  );
}
