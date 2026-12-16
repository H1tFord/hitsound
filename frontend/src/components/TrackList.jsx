import { TrackRow } from './TrackRow';

export function TrackList({ tracks, queue, showIndex = true, className = '', onDelete = null }) {
  const queueTracks = queue || tracks;
  return (
    <div className={`space-y-0.5 ${className}`}>
      {tracks.map((track, index) => (
        <TrackRow
          key={`${track.id}-${index}`}
          track={track}
          position={showIndex ? (track.rank ?? index + 1) : null}
          queue={queueTracks}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
}
