import { expect, it } from "vitest";
import terraform from "../../../infrastructure/homelab/main.tf?raw";
import { amount, MACHINE_SIZES } from "./hardware";

it("gives each machine the size Terraform gives it", () => {
  const found = [
    ...terraform.matchAll(
      /^ {4}([\w-]+) = \{\n(?:.*\n)*? +cpu_cores +=\s(\d+)\n +memory_mb +=\s(\d+).*\n +disk_gb +=\s(\d+)/gm,
    ),
  ].map(([, name, cores, ram, ssd]) => [
    name,
    { cores: Number(cores), ram: Number(ram) / 1024, ssd: Number(ssd) },
  ]);
  expect(Object.fromEntries(found)).toEqual(MACHINE_SIZES);
});

it("writes sizes the way a person says them", () => {
  expect(amount(3.31, 5)).toBe("3.3 of 5 GB");
  expect(amount(36.1, 60)).toBe("36 of 60 GB");
  expect(amount(null, 5)).toBe("5 GB");
});
