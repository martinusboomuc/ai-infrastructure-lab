import { expect, it } from "vitest";
import copilot from "../../../ai-layer/src/ailayer/copilot.py?raw";
import { MAX_MESSAGE_CHARS, stateOfRun, TOOLS, withRun } from "./alerts";
import type { CopilotRun, RunSummary } from "./api";

it("has a name for every tool the copilot may use, and no other", () => {
  const [, block] = /^(?:_?TOOLS?\w*)\b[^=\n]*= *[[({]([\s\S]*?)^[\])}]/m.exec(copilot) ?? [];
  const used = [...new Set([...(block ?? "").matchAll(/\b((?:get|search)_\w+)\b/g)].map(([name]) => name))];
  expect(used.sort()).toEqual(Object.keys(TOOLS).sort());
});

it("says what a person decided, and whether the message left", () => {
  expect(stateOfRun({ status: "draft", review: null, sent: null })).toBe("Waiting for a person");
  expect(stateOfRun({ status: "draft", review: "approve", sent: true })).toBe("Approved and sent");
  expect(stateOfRun({ status: "draft", review: "approve", sent: false })).toBe("Approved, not sent");
  expect(stateOfRun({ status: "draft", review: "reject", sent: false })).toBe("Rejected");
});

it("has the copilot's limit for a message", () => {
  expect(copilot).toContain(`MAX_MESSAGE_CHARS = ${MAX_MESSAGE_CHARS}\n`);
});

it("shows a run in the list before the list is read again", () => {
  const old = { id: "a", status: "draft", review: null, sent: null } as RunSummary;
  const run = { id: "b", status: "running", alert: { name: "Disk", target: "docker-01" } } as CopilotRun;
  expect(withRun([old], run).map(({ id, alert }) => [id, alert])).toEqual([
    ["b", "Disk"],
    ["a", undefined],
  ]);
  const approved = { ...run, id: "a", review: { decision: "approve", sent: true } } as CopilotRun;
  expect(withRun([old], approved).map(stateOfRun)).toEqual(["Approved and sent"]);
  expect(withRun([old], null)).toEqual([old]);
});
