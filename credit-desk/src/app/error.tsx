"use client";

import { Message } from "./message";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main>
      <Message title="This page could not be shown">
        <p>The error is in the desk&apos;s log. Nothing was changed.</p>
        <button type="button" className="go" onClick={() => retry()}>
          Try again
        </button>
      </Message>
    </main>
  );
}
