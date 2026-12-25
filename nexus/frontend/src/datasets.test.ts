import { expect, it } from "vitest";
import lock from "../../../mlops/dvc.lock?raw";
import { RAW_DATASETS, READY_DATASET, size, totalBytes } from "./datasets";

const tracked = import.meta.glob<string>("../../../mlops/data/raw/**/*.dvc", {
  query: "?raw",
  import: "default",
  eager: true,
});

it("lists every raw file DVC tracks, with its size", () => {
  const found = Object.entries(tracked).map(([file, text]) => [
    file.replace("../../../mlops/", "").replace(/\.dvc$/, ""),
    Number(/size: (\d+)/.exec(text)?.[1]),
  ]);
  const shown = RAW_DATASETS.flatMap(({ files }) => files.map(({ path, bytes }) => [path, bytes]));
  expect(Object.fromEntries(shown)).toEqual(Object.fromEntries(found));
});

it("has the size of the tables the models train on", () => {
  for (const { path, bytes } of READY_DATASET.files) {
    const recorded = lock.split(`- path: ${path}`)[1];
    expect(Number(/size: (\d+)/.exec(recorded)?.[1])).toBe(bytes);
  }
});

it("writes sizes in the units of the disks", () => {
  expect(size(19179979)).toBe("18 MB");
  expect(size(totalBytes(RAW_DATASETS[0].files))).toBe("2.5 GB");
});
