import { Link } from '@codeui/solid';
import { Show } from 'solid-js';
import { safeExternalUrl } from '../utils/format';
import { ArrowUpRightIcon } from './icons';

interface StoreLinkProps {
  url: string | null | undefined;
  label: string;
}

/** External store link. Renders nothing unless the URL passes the http(s) allowlist. */
export function StoreLink(props: StoreLinkProps) {
  const href = () => safeExternalUrl(props.url);
  return (
    <Show when={href()}>
      {(safe) => (
        <Link
          as="a"
          href={safe()}
          target="_blank"
          rel="noopener noreferrer"
          variant="underline"
          class="link-with-icon"
        >
          {props.label}
          <ArrowUpRightIcon size="12px" />
        </Link>
      )}
    </Show>
  );
}
