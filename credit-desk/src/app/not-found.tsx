import Link from "next/link";
import { connection } from "next/server";

export default async function NotFound() {
  // Rendered per request, because the security policy needs a new nonce each time.
  await connection();
  return (
    <>
      <h1>Application not found</h1>
      <p>
        It is not in the credit team&apos;s pipeline. <Link href="/">See all applications</Link>
      </p>
    </>
  );
}
