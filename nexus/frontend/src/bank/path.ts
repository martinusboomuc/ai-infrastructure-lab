import type { PaymentNumbers, Stage, StageNumbers } from "../api";
import { when } from "../inside";
import type { Domain } from "./words";

export interface Step {
  title: string;
  text: string;
  // The service that does it, by its id in the catalog, or an object from models/brands.ts.
  service?: string;
  object?: string;
  // Which cases wait for this step, and what they wait for.
  waiting?: Stage | "payments";
  until?: string;
}

// What happens to a case, in order.
export const PATHS: Record<Domain, { title: string; text: string; steps: Step[] }> = {
  credit: {
    title: "From application to letter",
    text: "A model estimates the risk. A person decides.",
    steps: [
      {
        title: "An application arrives",
        text: "The CRM, where a bank keeps its customers, holds the applicant and what was asked for.",
        service: "odoo",
      },
      {
        title: "The model estimates",
        text: "It answers with the risk that the loan is not repaid, and what moved it. It refuses nobody.",
        service: "bankml-api",
        waiting: "New",
        until: "waiting for an analyst to open them and ask the model",
      },
      {
        title: "The reasons are drafted",
        text: "A language model (LLM) puts them into plain words. Code checks the draft against the model's own reasons.",
        service: "foundry",
      },
      {
        title: "An analyst decides",
        text: "They read the case, correct the reasons, and grant or decline. They can disagree with the model.",
        service: "credit-desk",
        waiting: "Scored",
        until: "waiting for the analyst to decide",
      },
      {
        title: "A letter goes out",
        text: "The applicant reads the decision and the reasons that the analyst approved.",
        service: "email",
        waiting: "Decided",
      },
    ],
  },
  fraud: {
    title: "From payment to decision",
    text: "A model stops the payments that look wrong. A person looks at those.",
    steps: [
      {
        title: "A payment arrives",
        text: "Here it comes from test data made by a simulator. No bank is connected.",
        object: "card-payment",
      },
      {
        title: "The model checks it",
        text: "It compares the payment with the last 30 days of the card, and stops the ones that look wrong.",
        service: "bankml-api",
      },
      {
        title: "It joins the queue",
        text: "A stopped payment waits at the Desk for a fraud analyst. The largest are first.",
        object: "stopped-payments",
      },
      {
        title: "The reasons are drafted",
        text: "A language model (LLM) puts them into plain words. Code checks the draft against the model's own reasons.",
        service: "foundry",
        waiting: "payments",
      },
      {
        title: "An analyst decides",
        text: "They compare it with what the card usually spends, correct the reasons, and release or block it.",
        service: "credit-desk",
      },
    ],
  },
};

// What is behind a decision, besides its steps.
export const RULES: Record<Domain, { title: string; text: string }[]> = {
  credit: [
    {
      title: "What stays on record",
      text: "The model's version and estimate, the reasons as they were sent, and who decided.",
    },
    {
      title: "What Nexus knows",
      text: "How many cases are at each step, and since when. Names and amounts stay in Odoo and the Desk.",
    },
    {
      title: "Who keeps an eye on it",
      text: "On weekdays at 09:00, n8n tells the team on Discord how many applications are waiting.",
    },
  ],
  fraud: [
    {
      title: "What stays on record",
      text: "The model's version and estimate, the reasons as the analyst approved them, and who decided.",
    },
    {
      title: "What Nexus knows",
      text: "How many payments wait, and how many were released or blocked. Cards and amounts stay in the Desk.",
    },
    {
      title: "Why not every payment",
      text: "A person cannot read them all. The model sends the riskiest 1 in 100, and misses few frauds that way.",
    },
  ],
};

export interface Count {
  number: number;
  text: string;
}

const since = (oldest: string | null, happened: string, now: number) =>
  oldest ? `. The oldest ${happened} ${when(Date.parse(oldest) / 1000, now)}` : "";

// What the numbers say at one step of a loan application.
export function countAt(step: number, numbers: StageNumbers, now: number): Count | null {
  const { waiting, until } = PATHS.credit.steps[step];
  if (step === 0) {
    const all = Object.values(numbers).reduce((sum, { count }) => sum + count, 0);
    return { number: all, text: all === 1 ? "application so far" : "applications so far" };
  }
  if (!waiting || waiting === "payments") return null;
  const { count, oldest } = numbers[waiting];
  if (waiting === "Decided") {
    const sent = numbers["Letter sent"].count;
    const late = count > 0 ? `, and ${count} still to send` : "";
    return { number: sent, text: `${sent === 1 ? "letter" : "letters"} sent${late}` };
  }
  return { number: count, text: `${until}${since(oldest, "arrived", now)}` };
}

// The same for a card payment. `stopped` is how many in 100 the model stopped in testing.
export function paymentCountAt(
  step: number,
  numbers: PaymentNumbers | null,
  stopped: number | null,
  now: number,
): Count | null {
  if (step === 1 && stopped) {
    return { number: 100 - stopped, text: "in 100 went through at once, in testing" };
  }
  if (!numbers) return null;
  const { waiting, released, blocked, oldest } = numbers;
  if (step === 2) {
    return { number: waiting, text: `waiting for an analyst${since(oldest, "was stopped", now)}` };
  }
  if (step === 4) {
    const decided = released + blocked;
    return {
      number: decided,
      text: decided ? `decided: ${released} released and ${blocked} blocked` : "decided so far",
    };
  }
  return null;
}
