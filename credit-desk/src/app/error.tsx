"use client";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <>
      <h1>This page could not be shown</h1>
      <p>The error is in the server log. Nothing was changed in the CRM.</p>
      <button type="button" onClick={() => retry()}>
        Try again
      </button>
    </>
  );
}
