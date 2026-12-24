import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api';
import { haptic } from './haptics';
import PlayerCardView from './PlayerCard';
import { sharePlayerCard, toCardData } from './playerCardImage';
import './polish.css';
import './playercard.css';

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
  onOpenProfile?: (profile: any) => void;
};

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function CardModal({ profile, loading, onClose, extra }: { profile: any; loading: boolean; onClose: () => void; extra?: ReactNode }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [saveNote, setSaveNote] = useState('');
  const data = profile ? toCardData(profile) : null;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    sheetRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !sheetRef.current) return;
      const items = Array.from(sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (!items.length) { event.preventDefault(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === sheetRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, [onClose]);

  return createPortal(
    <div className="pc-modal" onClick={(event) => event.stopPropagation()} onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="pc-sheet" ref={sheetRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <button type="button" className="pc-close" aria-label="Close player card" onClick={onClose}>×</button>
        {loading || !data ? <div className="pc-skeleton" role="status" aria-label="Loading player card" /> : <PlayerCardView data={data} headingId={titleId} />}
        {!loading && data && (
          <div className="pc-actions">
            <button type="button" className="gold" onClick={async () => {
              haptic('confirm');
              const result = await sharePlayerCard(data);
              setSaveNote(result === 'failed' ? 'Could not create the card image.' : result === 'shared' ? 'Card shared.' : 'Card saved to your downloads.');
            }}>SAVE CARD</button>
            <button type="button" onClick={onClose}>CLOSE</button>
          </div>
        )}
        {saveNote && <p className="pc-note" role="status">{saveNote}</p>}
        {extra}
      </div>
    </div>,
    document.body,
  );
}

export default function PlayerActionMenu({ player, gameType, roomCode, isSelf = false, isBot = false, picture, className = '', children, onOpenProfile }: Props) {
  const [open, setOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const [cardLoading, setCardLoading] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('cheating');
  const [details, setDetails] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);
  const reasonId = useId();
  const detailsId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  async function showProfile() {
    setError('');
    setNotice('');
    setOpen(false);
    setCardOpen(true);
    setCardLoading(true);
    setProfile(null);
    haptic('select');
    const id = ++requestId.current;
    let next: any;
    try {
      next = await api.seatProfile(gameType, roomCode, player.id);
    } catch {
      next = { display_name: player.name, picture: picture || player.picture || null, status: '', stats: null };
    }
    if (id !== requestId.current) return;
    setProfile(next);
    setCardLoading(false);
    onOpenProfile?.(next);
  }

  function closeCard() {
    requestId.current += 1;
    setCardOpen(false);
    setProfile(null);
  }

  async function addFriend() {
    if (isSelf) return;
    setError('');
    setNotice('');
    try {
      await api.addSeatFriend(gameType, roomCode, player.id);
      setNotice('Friend request sent');
      haptic('success');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send friend request.');
      haptic('error');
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
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
          setNotice('');
          setError('');
        }}
      >
        {children}
      </button>
      {cardOpen && <CardModal profile={profile} loading={cardLoading} onClose={closeCard} />}
      {open && (
        <div className="player-action-popover" role="menu">
          <button type="button" role="menuitem" onClick={() => void showProfile()}><span aria-hidden="true">◉</span> PROFILE</button>
          {!isSelf && !isBot && <button type="button" role="menuitem" onClick={() => void addFriend()}><span aria-hidden="true">＋</span> ADD FRIEND</button>}
          {!isSelf && !isBot && !reporting && <button type="button" role="menuitem" className="player-action-danger" onClick={() => setReporting(true)}><span aria-hidden="true">⚑</span> REPORT</button>}
          {reporting && (
            <div className="player-report-form">
              <label className="sr-only" htmlFor={reasonId}>Report reason</label>
              <select id={reasonId} value={reason} onChange={(event) => setReason(event.target.value)}>
                <option value="abusive_language">Abusive language</option>
                <option value="cheating">Using cheats or exploiting</option>
                <option value="intentional_harm">Intentional harm to gameplay</option>
                <option value="spam">Spam or repeated disruption</option>
                <option value="impersonation">Impersonation</option>
                <option value="other">Other</option>
              </select>
              <label className="sr-only" htmlFor={detailsId}>Report details</label>
              <textarea id={detailsId} maxLength={300} value={details} onChange={(event) => setDetails(event.target.value)} placeholder="Optional details" />
              <button type="button" onClick={() => void submitReport()}>SUBMIT REPORT</button>
              <button type="button" className="player-action-cancel" onClick={() => setReporting(false)}>CANCEL</button>
            </div>
          )}
          {notice && <small className="player-action-notice" role="status">{notice}</small>}
          {error && <small className="player-action-error" role="alert">{error}</small>}
        </div>
      )}
    </div>
  );
}
