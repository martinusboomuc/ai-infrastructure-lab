import { type Domain, sentence } from "./words";

// The part of a request a person can change, as the BankML API takes it.
export type Fields = Record<string, unknown>;

export type Input =
  | { kind: "number"; unit?: string; min?: number; max?: number; optional?: string }
  | { kind: "choice"; options: string[] }
  // From 0 to 1, as the outside sources give it.
  | { kind: "score" }
  | { kind: "time" };

export interface Field {
  name: string;
  input: Input;
  read: (from: Fields) => string;
  write: (to: Fields, text: string) => void;
}

interface Form {
  // The object of the request that holds these fields.
  part: string;
  groups: { title: string; fields: Field[] }[];
  // What goes with the case and is not changed here.
  history: (request: Fields) => string;
  flagged: string;
  passed: string;
  score: string;
}

const text = (value: unknown) => (value == null ? "" : String(value));
const numberOrNull = (value: string) => (value.trim() === "" ? null : Number(value));

type NumberInput = Omit<Extract<Input, { kind: "number" }>, "kind">;

const amount = (name: string, key: string, input: NumberInput = {}): Field => ({
  name,
  input: { kind: "number", min: 0, ...input },
  read: (from) => text(from[key]),
  write: (to, value) => {
    to[key] = numberOrNull(value);
  },
});

const choice = (name: string, key: string, options: string[]): Field => ({
  name,
  input: { kind: "choice", options },
  read: (from) => text(from[key]),
  write: (to, value) => {
    to[key] = value;
  },
});

const score = (name: string, key: string): Field => ({
  ...amount(name, key),
  input: { kind: "score" },
});

const YEAR = 365.25;
// Home Credit's own mark for a person with no job (mlops/configs/credit.yaml).
export const NOT_EMPLOYED = 365243;

// The data counts days back from the application, so an age of 50 is about -18,262.
const years = (name: string, key: string, input: NumberInput, empty: number | null): Field => ({
  name,
  input: { kind: "number", min: 0, unit: "years", ...input },
  read: (from) => {
    const days = from[key];
    return typeof days !== "number" || days === empty ? "" : String(Math.floor(-days / YEAR));
  },
  write: (to, value) => {
    const count = numberOrNull(value);
    // A little more than the whole years, so it reads back as the same number.
    to[key] = count === null ? empty : -Math.round(count * YEAR + 20);
  },
});

const RADIANS = Math.PI / 180;
function kilometres(from: Fields): number {
  const [lat, long, toLat, toLong] = ["lat", "long", "merch_lat", "merch_long"].map(
    (key) => Number(from[key]) * RADIANS,
  );
  const a =
    Math.sin((toLat - lat) / 2) ** 2 +
    Math.cos(lat) * Math.cos(toLat) * Math.sin((toLong - long) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

// Moves the shop along the line from the cardholder's home, so the direction stays.
const distance: Field = {
  name: "Distance from home",
  input: { kind: "number", min: 0, unit: "km" },
  read: (from) => String(Math.round(kilometres(from))),
  write: (to, value) => {
    const now = kilometres(to);
    if (now < 0.01) {
      to.merch_lat = Number(to.lat) + Number(value) / 111.2;
      return;
    }
    const share = Number(value) / now;
    for (const [home, shop] of [
      ["lat", "merch_lat"],
      ["long", "merch_long"],
    ]) {
      to[shop] = Number(to[home]) + (Number(to[shop]) - Number(to[home])) * share;
    }
  },
};

const time: Field = {
  name: "Date and time",
  input: { kind: "time" },
  read: (from) => text(from.trans_date_trans_time).slice(0, 16),
  write: (to, value) => {
    to.trans_date_trans_time = `${value}:00`;
  },
};

const rows = (request: Fields, key: string) => {
  const found = request[key];
  return Array.isArray(found) ? found.length : 0;
};
const some = (count: number, one: string, many: string) =>
  `${count === 0 ? "no" : count} ${count === 1 ? one : many}`;

export const FORMS: Record<Domain, Form> = {
  credit: {
    part: "applicant",
    groups: [
      {
        title: "The loan",
        fields: [
          amount("Amount", "AMT_CREDIT"),
          amount("Regular payment", "AMT_ANNUITY", { optional: "Not given" }),
        ],
      },
      {
        title: "The applicant",
        fields: [
          amount("Income", "AMT_INCOME_TOTAL"),
          years("Age", "DAYS_BIRTH", { min: 18, max: 100 }, null),
          years("In current job", "DAYS_EMPLOYED", { optional: "Not employed" }, NOT_EMPLOYED),
          amount("Children", "CNT_CHILDREN"),
          choice("Education", "NAME_EDUCATION_TYPE", [
            "Lower secondary",
            "Secondary / secondary special",
            "Incomplete higher",
            "Higher education",
            "Academic degree",
          ]),
          choice("Family", "NAME_FAMILY_STATUS", [
            "Single / not married",
            "Married",
            "Civil marriage",
            "Separated",
            "Widow",
          ]),
          choice("Housing", "NAME_HOUSING_TYPE", [
            "House / apartment",
            "Rented apartment",
            "With parents",
            "Municipal apartment",
            "Office apartment",
            "Co-op apartment",
          ]),
        ],
      },
      {
        title: "Scores from outside sources",
        fields: [
          score("Score 1", "EXT_SOURCE_1"),
          score("Score 2", "EXT_SOURCE_2"),
          score("Score 3", "EXT_SOURCE_3"),
        ],
      },
    ],
    history: (request) =>
      sentence(
        `${some(rows(request, "bureau"), "loan", "loans")} at other lenders and ${some(rows(request, "previous_application"), "earlier application", "earlier applications")} go with the case as recorded.`,
      ),
    flagged: "The model asks for a manual review",
    passed: "The model sees no concern",
    score: "estimated risk of default",
  },
  fraud: {
    part: "transaction",
    groups: [
      {
        title: "The payment",
        fields: [
          amount("Amount", "amt"),
          choice("Kind of purchase", "category", [
            "entertainment",
            "food_dining",
            "gas_transport",
            "grocery_net",
            "grocery_pos",
            "health_fitness",
            "home",
            "kids_pets",
            "misc_net",
            "misc_pos",
            "personal_care",
            "shopping_net",
            "shopping_pos",
            "travel",
          ]),
          time,
          distance,
        ],
      },
    ],
    history: (request) =>
      sentence(
        `${some(rows(request, "history"), "earlier payment", "earlier payments")} of this card, from the last 30 days, go with the case as recorded.`,
      ),
    flagged: "The model sends it to fraud review",
    passed: "The model lets it through",
    score: "estimated chance of fraud",
  },
};

const CHOICES: Record<string, string> = {
  "Secondary / secondary special": "Secondary",
  "Single / not married": "Single",
  "House / apartment": "House or apartment",
  gas_transport: "Fuel and transport",
  food_dining: "Food and dining",
  health_fitness: "Health and fitness",
  kids_pets: "Children and pets",
  misc_net: "Other, online",
  misc_pos: "Other, in a shop",
  grocery_net: "Groceries, online",
  grocery_pos: "Groceries, in a shop",
  shopping_net: "Shopping, online",
  shopping_pos: "Shopping, in a shop",
  personal_care: "Personal care",
};
export const choiceName = (value: string) => CHOICES[value] ?? sentence(value);

// What a person changed, by the field's name.
export type Edits = Record<string, string>;

export const fieldsOf = (domain: Domain) => FORMS[domain].groups.flatMap(({ fields }) => fields);

// The request with the changes in it. Whatever was not changed is sent exactly as recorded.
export function withEdits(domain: Domain, request: Fields, edits: Edits): Fields {
  const { part } = FORMS[domain];
  const changed = { ...(request[part] as Fields) };
  for (const field of fieldsOf(domain)) {
    if (field.name in edits) field.write(changed, edits[field.name]);
  }
  return { ...request, [part]: changed };
}
