import type { Metadata } from "next";
import Link from "next/link";

import { signedIn } from "@/lib/auth";

import { Message } from "./message";
import { Shell } from "./shell";

export const metadata: Metadata = { title: "Not found" };

export default async function NotFound() {
  // Asking who is there also makes this page anew each time, which the security policy needs.
  const person = await signedIn();
  return (
    <Shell person={person}>
      <Message title="There is nothing here">
        <p>The case is not on the desk, or the address is wrong.</p>
        <Link href="/" className="go">
          Go to the desk
        </Link>
      </Message>
    </Shell>
  );
}
