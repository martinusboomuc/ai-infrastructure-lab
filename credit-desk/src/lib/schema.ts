/** What the desk keeps itself (docs/decisions/0026). `credit_cases` holds the work on an
 * application under its number, never the applicant's name: the application and its decision are in
 * the CRM. `payments` holds a stopped card payment from its arrival to its decision. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS credit_cases (
  application_id integer PRIMARY KEY,
  estimate jsonb,
  draft jsonb,
  recorded_review text,
  reviewed_at timestamptz,
  letter_sent_at timestamptz,
  letter_error text
);
CREATE TABLE IF NOT EXISTS payments (
  transaction_id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now(),
  request jsonb NOT NULL,
  amount double precision NOT NULL,
  category text NOT NULL,
  card_ending text NOT NULL,
  spending jsonb NOT NULL,
  estimate jsonb NOT NULL,
  draft jsonb,
  recorded_review text,
  outcome text CHECK (outcome IN ('released', 'blocked')),
  reasons text,
  reviewer text,
  decided_at timestamptz,
  CHECK (outcome IS NULL OR (reasons IS NOT NULL AND reviewer IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS payments_waiting ON payments (amount DESC) WHERE outcome IS NULL;
`;
