import type { Area } from "@/lib/auth";

/** What moves each model's estimate, in the words of the bank. words.test.ts compares the names with
 * the ones in mlops/configs. */
export const FEATURES: Record<Area, Record<string, string>> = {
  credit: {
    AMT_CREDIT: "Loan amount",
    AMT_ANNUITY: "Regular payment",
    DAYS_BIRTH: "Age",
    AMT_INCOME_TOTAL: "Income",
    DAYS_EMPLOYED: "Time in current job",
    DAYS_EMPLOYED_IS_SENTINEL: "Not employed",
    CNT_CHILDREN: "Children",
    NAME_EDUCATION_TYPE: "Education",
    NAME_FAMILY_STATUS: "Family",
    NAME_HOUSING_TYPE: "Housing",
    EXT_SOURCE_1: "Outside score 1",
    EXT_SOURCE_2: "Outside score 2",
    EXT_SOURCE_3: "Outside score 3",
    BUREAU_COUNT: "Loans at other lenders",
    BUREAU_AMT_CREDIT_SUM_MEAN: "Size of loans elsewhere",
    BUREAU_ACTIVE_COUNT: "Open loans elsewhere",
    BUREAU_BALANCE_COUNT: "Months of loan history",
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
  fraud: {
    amt: "Amount",
    category: "Kind of purchase",
    TRANSACTION_HOUR: "Time of day",
    TRANSACTION_DAYOFWEEK: "Day of the week",
    DISTANCE_FROM_HOME_KM: "Distance from home",
    DISTANCE_FROM_USUAL_MERCHANT_KM: "Distance from the usual shops",
    CC_TXN_COUNT_1H: "Payments in the last hour",
    CC_TXN_COUNT_24H: "Payments in the last day",
    CC_SECONDS_SINCE_LAST_TXN: "Time since the last payment",
    CC_CATEGORY_TXN_COUNT_30D: "Earlier purchases of this kind",
    CC_AMT_SUM_24H: "Spent in the last day",
    CC_AMT_AVG_30D: "Usual amount",
    AMT_DEVIATION_FROM_CC_AVG: "Difference from the usual amount",
    AMT_ZSCORE_30D: "How unusual the amount is",
    AMT_DEVIATION_FROM_CC_CATEGORY_AVG: "Difference from usual for this kind",
  },
};

const KINDS: Record<string, string> = {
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

/** The kind of purchase, as in "Shopping, online". */
export const kindOf = (category: string) => KINDS[category] ?? sentence(category);

function sentence(value: string): string {
  const words = value.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The dataset's own values that read badly. */
const CHOICES: Record<string, string> = {
  "Secondary / secondary special": "Secondary",
  "Single / not married": "Single",
  "House / apartment": "House or apartment",
};
export const choiceName = (value: string) => CHOICES[value] ?? value;
