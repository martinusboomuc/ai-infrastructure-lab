// What the two models decide, in the words of the bank. The numbers on the page come from MLflow;
// words.test.ts compares the dates and the features here with mlops/configs.
export const DOMAINS = ["credit", "fraud"] as const;
export type Domain = (typeof DOMAINS)[number];

export type Group = "train" | "validation" | "test";

interface Words {
  // The page's title, and the name of its tab.
  title: string;
  cases: string;
  // Drawn beside the title: an id in models/brands.ts.
  object: string;
  one: string;
  many: string;
  // The two ends a case can have.
  bad: string;
  good: string;
  // What the model is there to catch.
  caught: string;
  apart: string;
  wereBad: string;
  data: {
    total: number;
    source: string;
    url: string;
    about: string;
    windows: Record<Group, [from: string, to: string]>;
    leftOut: string;
  };
  features: { title: string; names: Record<string, string> }[];
  withheld: string | null;
}

export const WORDS: Record<Domain, Words> = {
  credit: {
    title: "Credit risk",
    cases: "Loan applications",
    object: "loan-application",
    one: "application",
    many: "applications",
    bad: "the loan defaulted",
    good: "the loan was repaid",
    caught: "defaults",
    apart:
      "Shown a loan that defaulted and one that was repaid, it picks the right one as riskier this often",
    wereBad: "defaulted",
    data: {
      total: 307511,
      source: "Home Credit Default Risk",
      url: "https://www.kaggle.com/competitions/home-credit-default-risk",
      about:
        "Real loan applications with every name removed, from seven linked tables. The data has no dates, so the project gave each application one.",
      windows: {
        train: ["2016-01-01", "2017-06-30"],
        validation: ["2017-08-01", "2017-12-31"],
        test: ["2018-01-01", "2018-06-30"],
      },
      leftOut:
        "From the month between training and validation, or too recent to know how the loan ended.",
    },
    features: [
      { title: "The loan", names: { AMT_CREDIT: "Loan amount", AMT_ANNUITY: "Regular payment" } },
      {
        title: "The applicant",
        names: {
          DAYS_BIRTH: "Age",
          AMT_INCOME_TOTAL: "Income",
          DAYS_EMPLOYED: "Time in current job",
          DAYS_EMPLOYED_IS_SENTINEL: "Not employed",
          CNT_CHILDREN: "Children",
          NAME_EDUCATION_TYPE: "Education",
          NAME_FAMILY_STATUS: "Family",
          NAME_HOUSING_TYPE: "Housing",
        },
      },
      {
        title: "Scores from outside sources",
        names: {
          EXT_SOURCE_1: "Outside score 1",
          EXT_SOURCE_2: "Outside score 2",
          EXT_SOURCE_3: "Outside score 3",
        },
      },
      {
        title: "Loans at other lenders",
        names: {
          BUREAU_COUNT: "Loans at other lenders",
          BUREAU_AMT_CREDIT_SUM_MEAN: "Size of loans elsewhere",
          BUREAU_ACTIVE_COUNT: "Open loans elsewhere",
          BUREAU_BALANCE_COUNT: "Months of loan history",
        },
      },
      {
        title: "History with this lender",
        names: {
          PREV_APP_COUNT: "Earlier applications",
          PREV_APP_AMT_CREDIT_MEAN: "Size of earlier applications",
          PREV_APP_APPROVED_COUNT: "Earlier approvals",
          POS_CASH_COUNT: "History of shop and cash loans",
          POS_CASH_CNT_INSTALMENT_MEAN: "Length of shop and cash loans",
          INSTALLMENTS_COUNT: "Repayments made",
          INSTALLMENTS_AMT_PAYMENT_SUM: "Total repaid",
          CREDIT_CARD_COUNT: "Credit card history",
          CREDIT_CARD_AMT_BALANCE_MEAN: "Credit card balance",
        },
      },
    ],
    withheld: "Gender is in the data and is not given to the model.",
  },
  fraud: {
    title: "Fraud detection",
    cases: "Card payments",
    object: "card-payment",
    one: "payment",
    many: "payments",
    bad: "it was fraud",
    good: "it was legitimate",
    caught: "frauds",
    apart: "Shown a fraud and a legitimate payment, it picks the right one as riskier this often",
    wereBad: "were fraud",
    data: {
      total: 1852394,
      source: "Sparkov",
      url: "https://www.kaggle.com/datasets/kartik2112/fraud-detection",
      about:
        "Card payments made by a simulator, not by real people. That is part of why the results are so high.",
      windows: {
        train: ["2019-01-01", "2020-02-29"],
        validation: ["2020-03-14", "2020-06-30"],
        test: ["2020-07-01", "2020-12-31"],
      },
      leftOut:
        "From the two weeks between training and validation, or too recent to know if they were fraud.",
    },
    features: [
      {
        title: "The payment",
        names: {
          amt: "Amount",
          category: "Kind of purchase",
          TRANSACTION_HOUR: "Time of day",
          TRANSACTION_DAYOFWEEK: "Day of the week",
        },
      },
      {
        title: "Where",
        names: {
          DISTANCE_FROM_HOME_KM: "Distance from home",
          DISTANCE_FROM_USUAL_MERCHANT_KM: "Distance from the usual shops",
        },
      },
      {
        title: "How often the card is used",
        names: {
          CC_TXN_COUNT_1H: "Payments in the last hour",
          CC_TXN_COUNT_24H: "Payments in the last day",
          CC_SECONDS_SINCE_LAST_TXN: "Time since the last payment",
          CC_CATEGORY_TXN_COUNT_30D: "Earlier purchases of this kind",
        },
      },
      {
        title: "How much it spends",
        names: {
          CC_AMT_SUM_24H: "Spent in the last day",
          CC_AMT_AVG_30D: "Usual amount",
          AMT_DEVIATION_FROM_CC_AVG: "Difference from the usual amount",
          AMT_ZSCORE_30D: "How unusual the amount is",
          AMT_DEVIATION_FROM_CC_CATEGORY_AVG: "Difference from usual for this kind",
        },
      },
    ],
    withheld: null,
  },
};

export const featuresOf = (domain: Domain): Record<string, string> =>
  Object.assign({}, ...WORDS[domain].features.map(({ names }) => names));

export const domainOf = (id: string | null | undefined): Domain | null =>
  DOMAINS.find((known) => known === id) ?? null;

export const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

const count = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
export const number = (value: number) => count.format(value);

// A chance as a person would say it. Never 0% or 100%, which a model does not mean.
export function percent(value: number): string {
  if (value < 0.001) return "Under 0.1%";
  if (value > 0.999) return "Over 99.9%";
  return `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;
}

// "78", or "99.9" where rounding would claim every one.
export function outOf100(share: number): string {
  const value = share * 100;
  return value > 99 && value < 100 ? Math.min(value, 99.9).toFixed(1) : String(Math.round(value));
}

// "January 2016 to June 2017", or "March to June 2020" inside one year.
export function monthsOf([from, to]: [string, string]): string {
  const name = (day: string, year: boolean) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
      month: "long",
      timeZone: "UTC",
      ...(year && { year: "numeric" }),
    });
  return `${name(from, from.slice(0, 4) !== to.slice(0, 4))} to ${name(to, true)}`;
}
