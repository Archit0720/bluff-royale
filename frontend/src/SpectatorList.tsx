type Props = {
  names?: string[];
  className?: string;
};

export default function SpectatorList({ names = [], className = '' }: Props) {
  return (
    <details className={`spectator-list ${className}`.trim()}>
      <summary aria-label={`${names.length} spectators, show list`}>
        <span>SPECTATORS</span>
        <b>{names.length}</b>
        <small>VIEW</small>
      </summary>
      <div>
        <strong>WATCHING NOW</strong>
        {names.length ? (
          <ul>{names.map((name, index) => <li key={`${name}-${index}`}>{name}</li>)}</ul>
        ) : <p>No spectators yet.</p>}
      </div>
    </details>
  );
}