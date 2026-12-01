import { createSignal, Show } from 'solid-js';

interface MonitorThumbnailProps {
  imagePath: string | null;
  fullName: string;
  sizeInches: number;
  /** Size class from index.css, e.g. `thumb-size-row`. */
  sizeClass?: string;
}

export function MonitorThumbnail(props: MonitorThumbnailProps) {
  const [failed, setFailed] = createSignal(false);

  return (
    <Show
      when={props.imagePath && !failed()}
      fallback={
        <div class={`thumb ${props.sizeClass ?? 'thumb-size-row'}`} aria-hidden="true">
          <svg
            viewBox="0 0 64 44"
            class="placeholder"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
          >
            <rect x="4" y="4" width="56" height="30" rx="2.5" />
            <line x1="32" y1="34" x2="32" y2="40" />
            <line x1="21" y1="40" x2="43" y2="40" stroke-linecap="round" />
          </svg>
          <span class="thumb-caption">{props.sizeInches}&Prime;</span>
        </div>
      }
    >
      <div class={`thumb thumb-image ${props.sizeClass ?? 'thumb-size-row'}`}>
        <img
          src={`/api/monitor-image?path=${encodeURIComponent(props.imagePath ?? '')}`}
          alt={props.fullName}
          referrerpolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      </div>
    </Show>
  );
}
