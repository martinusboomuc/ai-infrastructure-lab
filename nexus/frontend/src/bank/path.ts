import type { Stage, StageNumbers } from "../api";
import { when } from "../inside";
import type { Domain } from "./words";

export interface Step {
  title: string;
  text: string;
  // The service that does it, by its id in the catalog, or an object from models/brands.ts. A step
  // with neither does not exist yet.
  service?: string;
  object?: string;
  // The stage of the cases that wait for this step, and what they wait for.
  waiting?: Stage;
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
        text: "The bank's customer system keeps the applicant and what was asked for.",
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
        text: "A language model puts them into plain words. Code checks the draft against the model's own reasons.",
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
        text: "It compares the payment with the last 30 days of the card.",
        service: "bankml-api",
      },
      {
        title: "A person decides",
        text: "They release the payment or block it. This step is not built yet, so nobody decides these.",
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
      text: "How many cases are at each step, and since when. Names and amounts stay in Odoo and the Credit desk.",
    },
    {
      title: "Who keeps an eye on it",
      text: "On weekdays at 09:00, n8n tells the team on Discord how many applications are waiting.",
    },
  ],
  fraud: [
    {
      title: "What stays on record",
      text: "The model's version, its estimate, and whether the payment was stopped.",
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

// What the numbers say at one step of a loan application.
export function countAt(step: number, numbers: StageNumbers, now: number): Count | null {
  const { waiting, until } = PATHS.credit.steps[step];
  if (step === 0) {
    const all = Object.values(numbers).reduce((sum, { count }) => sum + count, 0);
    return { number: all, text: all === 1 ? "application so far" : "applications so far" };
  }
  if (!waiting) return null;
  const { count, oldest } = numbers[waiting];
  if (waiting === "Decided") {
    const sent = numbers["Letter sent"].count;
    const late = count > 0 ? `, and ${count} still to send` : "";
    return { number: sent, text: `${sent === 1 ? "letter" : "letters"} sent${late}` };
  }
  const since = oldest ? `. The oldest arrived ${when(Date.parse(oldest) / 1000, now)}` : "";
  return { number: count, text: `${until}${since}` };
}
