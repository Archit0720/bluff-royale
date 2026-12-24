import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import PlayerActionMenu from './PlayerActionMenu';
import './royale-table.css';

type Seat = {id:string; name:string; picture?:string|null; is_bot?:boolean; presence?:'online'|'left'; on_hold?:boolean; card_count:number; position?:number|null; provisional?:boolean; forfeited?:boolean};
type TableState = {room_code?:string; players:Seat[]; current_player_id:string|null; current_rank:string|null; pile_size:number; turn_seconds_left:number; turn_limit_seconds?:number; paused:boolean; paused_by?:string|null; last_play?:{player_id:string; card_count:number; claimed_rank:string}|null};
const layouts = [[], [[50,90]], [[50,90],[50,10]], [[50,90],[16,21],[84,21]], [[50,90],[13,50],[50,10],[87,50]], [[50,90],[14,68],[23,17],[77,17],[86,68]], [[50,90],[13,66],[21,20],[50,9],[79,20],[87,66]], [[50,90],[16,73],[10,37],[34,10],[67,10],[90,37],[84,73]], [[50,91],[18,78],[9,48],[20,17],[50,8],[80,17],[91,48],[82,78]]];
const suits = ['♠','♥','♣','♦'];
const ordinal = (n:number) => `${n}${n===1?'st':n===2?'nd':n===3?'rd':'th'}`;
const RING = 2 * Math.PI * 22;

export default function RoyaleTable({game,playerId,motion}: {game:TableState;playerId:string;motion:boolean}) {
  const self = game.players.find(p=>p.id===playerId);
  const order = self ? [...game.players.slice(game.players.indexOf(self)), ...game.players.slice(0,game.players.indexOf(self))] : game.players;
  const locations = layouts[order.length] || layouts[6];
  const last = game.last_play;
  const limit = Math.max(1, game.turn_limit_seconds || 25);
  const previous = useRef(game.pile_size);
  const [arrival,setArrival] = useState({count:0, first:0, tick:0});
  useEffect(()=>{
    const before=previous.current;
    previous.current=game.pile_size;
    if(game.pile_size<=before || !motion) {setArrival(a=>a.count?{...a,count:0}:a);return;}
    setArrival(a=>({count:Math.min(game.pile_size-before,6),first:Math.min(before,14),tick:a.tick+1}));
  },[game.pile_size,motion]);
  const seat = locations[order.findIndex(p=>p.id===last?.player_id)] || [50,50];
  const cards = Math.min(game.pile_size, 14);
  const lastName = order.find(p=>p.id===last?.player_id)?.name;
  return <section className={'rt-stage'+(motion?' rt-motion':'')} aria-label="Bluff Royale table">
    <div className="rt-felt" />
    <div className="rt-claim"><small>{game.current_rank?'ROUND CLAIM':'NEW ROUND'}</small><strong key={game.current_rank||'none'} className="rt-claim-rank">{game.current_rank || 'Choose a rank'}</strong></div>
    <div className="rt-pot" aria-hidden="true">{Array.from({length:cards},(_,i)=>{
      const x=(i*37%85)-42, y=(i*29%49)-24;
      const animate=motion && arrival.count>0 && i>=Math.min(arrival.first,Math.max(0,cards-arrival.count));
      return <div key={animate?`${i}-${arrival.tick}`:i} className={'rt-back'+(animate?' rt-deal':'')} style={{'--x':`${x}px`,'--y':`${y}px`,'--r':`${i*59%113-56}deg`,'--sx':`${(seat[0]-50)*2.1}px`,'--sy':`${(seat[1]-50)*2.2}px`,animationDelay:`${i%6*28}ms`} as CSSProperties}>{suits[0]}</div>;
    })}</div>
    <div className="rt-count"><b>{game.pile_size}</b> {game.pile_size===1?'card':'cards'} in the pot</div>
    {last && <div className="rt-last" key={`${last.player_id}-${last.card_count}-${game.pile_size}`}><span>{lastName} claimed</span> <b>{last.card_count} &times; {last.claimed_rank}</b></div>}
    {order.map((p,i)=>{
      const [x,y]=locations[i];
      const active=p.id===game.current_player_id && !p.position;
      const mine=p.id===playerId;
      const left=Math.max(0,Math.min(limit,game.turn_seconds_left));
      const urgent=active && !game.paused && left<=5;
      const side=x<30?'rt-side-l':x>70?'rt-side-r':'rt-side-c';
      const vert=y>60?'rt-low':'rt-high';
      const status=p.forfeited?'REMOVED':p.on_hold?'ON HOLD':p.presence==='left'?'LEFT':p.position?`${ordinal(p.position)} place`:p.provisional?'Finish pending':`${p.card_count} ${p.card_count===1?'card':'cards'}`;
      return <div key={p.id} className={'rt-seat '+side+' '+vert+(active?' rt-active':'')+(urgent?' rt-hurry':'')+(p.position?' rt-finished':'')+(p.presence==='left'?' rt-left':'')+(p.on_hold?' rt-on-hold':'')+(p.forfeited?' rt-forfeited':'')} style={{'--x':`${x}%`,'--y':`${y}%`} as CSSProperties}>
        <PlayerActionMenu player={p} gameType="bluff" roomCode={game.room_code || ''} isSelf={mine} isBot={p.is_bot} picture={p.picture}>
          <span className="rt-avatar-wrap">
            {active && <svg className="rt-ring" viewBox="0 0 52 52" aria-hidden="true" focusable="false">
              <circle className="rt-ring-bg" cx="26" cy="26" r="22" />
              <circle className="rt-ring-fg" cx="26" cy="26" r="22" strokeDasharray={RING} strokeDashoffset={RING*(1-(game.paused?left:Math.max(0,left-1))/limit)} style={{transitionDuration:motion&&!game.paused?'1s':'0s'}} />
            </svg>}
            <span className="rt-avatar">{p.picture ? <img src={p.picture} alt="" referrerPolicy="no-referrer" /> : <span aria-hidden="true">{p.name.slice(0,1).toUpperCase() || suits[i%4]}</span>}</span>
          </span>
        </PlayerActionMenu>
        <b title={p.name}>{mine?'You':p.name}</b>
        <small>{status}</small>
        {active&&!mine&&!game.paused&&<span className="rt-think" role="img" aria-label={`${p.name} is thinking`}><i/><i/><i/></span>}
        {active&&<span className={'rt-clock'+(urgent?' rt-urgent':'')} role="timer" aria-label={game.paused?'Paused turn':`Turn: ${left} seconds left`}>{game.paused?'II':left}</span>}
      </div>;
    })}
  </section>;
}
