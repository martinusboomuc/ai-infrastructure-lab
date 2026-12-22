import type { CreditCase } from "@/lib/cases";

export interface Fact {
  label: string;
  value: string;
}

const NOT_GIVEN = "Not given";
const DAYS_PER_YEAR = 365.25;
/** The dataset's marker for an applicant without employment, such as a pensioner. */
const NOT_EMPLOYED = 365_243;

const amounts = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

function amount(value: unknown): string {
  return typeof value === "number" ? amounts.format(value) : NOT_GIVEN;
}

function words(value: unknown): string {
  return typeof value === "string" && value !== "" ? value : NOT_GIVEN;
}

/** Days are counted back from the application, so they are negative. */
function years(days: unknown): string {
  if (typeof days !== "number") return NOT_GIVEN;
  const count = Math.floor(-days / DAYS_PER_YEAR);
  if (count < 1) return "Less than a year";
  return count === 1 ? "1 year" : `${count} years`;
}

function score(value: unknown): string {
  return typeof value === "number" ? value.toFixed(2) : NOT_GIVEN;
}

function records(value: unknown): string {
  return String(Array.isArray(value) ? value.length : 0);
}

/** What the analyst reads about an applicant. Gender is in the model's input and is left out here:
 * a person should not weigh it in a credit decision. */
export function describeCase(creditCase: CreditCase): { title: string; facts: Fact[] }[] {
  const a = creditCase.applicant;
  return [
    {
      title: "Request",
      facts: [
        { label: "Credit amount", value: amount(a.AMT_CREDIT) },
        { label: "Loan annuity", value: amount(a.AMT_ANNUITY) },
        { label: "Income", value: amount(a.AMT_INCOME_TOTAL) },
      ],
    },
    {
      title: "Applicant",
      facts: [
        { label: "Age", value: years(a.DAYS_BIRTH) },
        {
          label: "In current job",
          value: a.DAYS_EMPLOYED === NOT_EMPLOYED ? "Not employed" : years(a.DAYS_EMPLOYED),
        },
        { label: "Education", value: words(a.NAME_EDUCATION_TYPE) },
        { label: "Family status", value: words(a.NAME_FAMILY_STATUS) },
        { label: "Children", value: amount(a.CNT_CHILDREN) },
        { label: "Housing", value: words(a.NAME_HOUSING_TYPE) },
      ],
    },
    {
      title: "Credit history",
      facts: [
        { label: "Loans at other lenders", value: records(creditCase.bureau) },
        { label: "Earlier applications here", value: records(creditCase.previous_application) },
        { label: "External score 1", value: score(a.EXT_SOURCE_1) },
        { label: "External score 2", value: score(a.EXT_SOURCE_2) },
        { label: "External score 3", value: score(a.EXT_SOURCE_3) },
      ],
    },
  ];
}
