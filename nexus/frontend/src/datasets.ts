// The training data on docker-01, in mlops/data. The sizes are the ones DVC recorded in the
// repository, and datasets.test.ts compares them.
export interface DataFile {
  path: string;
  name: string;
  bytes: number;
}

export interface Dataset {
  title: string;
  text: string;
  files: DataFile[];
}

const CREDIT = "data/raw/credit/";
const FRAUD = "data/raw/fraud/";

// Files from the largest to the smallest.
export const RAW_DATASETS: Dataset[] = [
  {
    title: "Credit data",
    text: "Home Credit's public tables: 307,511 loan applications, and the past loans of the people who made them.",
    files: [
      { path: `${CREDIT}installments_payments.csv`, name: "Instalments paid", bytes: 723118349 },
      { path: `${CREDIT}credit_card_balance.csv`, name: "Credit cards, by month", bytes: 424582605 },
      { path: `${CREDIT}previous_application.csv`, name: "Earlier applications", bytes: 404973293 },
      { path: `${CREDIT}POS_CASH_balance.csv`, name: "Cash loans, by month", bytes: 392703158 },
      { path: `${CREDIT}bureau_balance.csv`, name: "Other banks, by month", bytes: 375592889 },
      { path: `${CREDIT}bureau.csv`, name: "Loans at other banks", bytes: 170016717 },
      { path: `${CREDIT}application_train.csv`, name: "Applications", bytes: 166133370 },
    ],
  },
  {
    title: "Fraud data",
    text: "1,852,394 simulated card payments from 2019 and 2020. No real cardholder is in it.",
    files: [
      { path: `${FRAUD}fraudTrain.csv`, name: "Payments, first file", bytes: 351238196 },
      { path: `${FRAUD}fraudTest.csv`, name: "Payments, second file", bytes: 150354339 },
    ],
  },
];

export const READY_DATASET: Dataset = {
  title: "Ready for training",
  text: "One table per model, built from those files. DVC records the version of every file and keeps a copy in Azure Blob Storage.",
  files: [
    { path: "data/processed/fraud/features.parquet", name: "Fraud", bytes: 184072750 },
    { path: "data/processed/credit/features.parquet", name: "Credit", bytes: 19179979 },
  ],
};

export const totalBytes = (files: DataFile[]) => files.reduce((sum, { bytes }) => sum + bytes, 0);

// In the same units as the disks: 1 GB is 1024 MB.
export function size(bytes: number): string {
  const mb = bytes / 2 ** 20;
  return mb < 1000 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}
