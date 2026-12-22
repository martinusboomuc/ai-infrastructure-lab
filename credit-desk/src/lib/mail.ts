import "server-only";

import { EmailClient } from "@azure/communication-email";
import { DefaultAzureCredential } from "@azure/identity";

import type { Letter } from "@/lib/letter";
import { setting, UpstreamError } from "@/lib/upstream";

const TIMEOUT_MS = 60_000;

let client: EmailClient | null = null;

/** No key: on k3s the credential is the pod's workload identity (ADR-0015), and on a Mac it is
 * the Azure CLI's sign-in. */
function emailClient(): EmailClient {
  client ??= new EmailClient(setting("ACS_ENDPOINT"), new DefaultAzureCredential());
  return client;
}

/** Sends a letter and waits until Azure has handed it over. That is not proof of delivery. */
export async function sendLetter(to: string, letter: Letter): Promise<void> {
  const senderAddress = setting("ACS_SENDER");
  const abortSignal = AbortSignal.timeout(TIMEOUT_MS);
  let poller;
  try {
    poller = await emailClient().beginSend(
      {
        senderAddress,
        content: { subject: letter.subject, plainText: letter.text },
        recipients: { to: [{ address: to }] },
      },
      { abortSignal },
    );
  } catch (error) {
    const status = (error as { statusCode?: unknown }).statusCode;
    if (status === 429) {
      throw new UpstreamError(
        "Azure's sending limit is reached: 5 letters a minute, 10 an hour. Try again later.",
      );
    }
    throw new UpstreamError(
      typeof status === "number"
        ? `Azure refused to send the letter (HTTP ${status}).`
        : "The letter could not be sent: Azure did not answer or gave no access.",
    );
  }
  let result;
  try {
    result = await poller.pollUntilDone({ abortSignal });
  } catch {
    throw new UpstreamError(
      "Azure accepted the letter but did not confirm it. Check the mailbox before you send it again.",
    );
  }
  if (result.status !== "Succeeded") {
    throw new UpstreamError(`Azure did not send the letter (status ${result.status}).`);
  }
}
