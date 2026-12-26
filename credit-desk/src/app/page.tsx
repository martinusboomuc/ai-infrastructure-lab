import { redirect } from "next/navigation";

import { signedIn } from "@/lib/auth";

/** Opens the first area of this person's role. */
export default async function Home() {
  const { areas } = await signedIn();
  redirect(`/${areas[0]}`);
}
