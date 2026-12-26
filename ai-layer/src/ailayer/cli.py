"""`ai-layer index` refreshes the documentation index; `ai-layer ask` answers a question from it;
`ai-layer eval` runs the evaluation set and logs it to MLflow (docs/decisions/0016); `ai-layer
check` reports the state of everything the demo uses."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

from ailayer import tools
from ailayer.ask import THRESHOLD, ask
from ailayer.index import refresh


def _repo_root() -> Path:
    top = subprocess.run(
        ["git", "rev-parse", "--show-toplevel"], check=True, capture_output=True, text=True
    ).stdout.strip()
    return Path(top)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="ai-layer")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("index", help="refresh the lab-docs index from the working tree")
    ask_parser = commands.add_parser("ask", help="answer a question from the documentation")
    ask_parser.add_argument("question", nargs="+")
    ask_parser.add_argument("--threshold", type=float, default=THRESHOLD)
    ask_parser.add_argument("--json", action="store_true", help="print the full record")
    eval_parser = commands.add_parser("eval", help="run the evaluation set and log it to MLflow")
    eval_parser.add_argument(
        "--suite",
        action="append",
        choices=["retrieval", "explanations", "copilot", "injection"],
        help="run only this suite; repeatable",
    )
    eval_parser.add_argument(
        "--through-nexus",
        action="store_true",
        help="ask the documentation questions through Nexus, as its Ask page does",
    )
    eval_parser.add_argument("--no-mlflow", action="store_true", help="print only, log nothing")
    eval_parser.add_argument("--output", type=Path, help="also write every case to this JSON file")
    check_parser = commands.add_parser("check", help="report the state of what the demo uses")
    check_parser.add_argument(
        "--end-to-end",
        action="store_true",
        help="also ask for a decision with its explanation and a documentation answer",
    )
    args = parser.parse_args(argv)

    if args.command == "check":
        sys.exit(_check(args.end_to_end))

    if args.command == "eval":
        sys.exit(_evaluate(args.suite, not args.no_mlflow, args.output, args.through_nexus))

    if args.command == "index":
        report = refresh(_repo_root())
        print(
            f"{report.chunks} chunks: {report.embedded} embedded, {report.unchanged} unchanged, "
            f"{report.deleted} deleted. Index storage {report.storage_bytes:,} bytes."
        )
        return

    answer = ask(" ".join(args.question), threshold=args.threshold)
    if args.json:
        print(json.dumps(answer.to_dict(), indent=2))
        return
    print(f"[{answer.status}, closest similarity {answer.similarity:.3f}]")
    print(answer.answer or answer.rejection)
    for source in answer.sources:
        status = f" ({source.status})" if source.status else ""
        print(f"  {source.label}: {source.path} - {source.section}{status}")
    if answer.llm:
        llm = answer.llm
        print(
            f"  {llm['model']}, {llm['prompt_tokens']} in, {llm['completion_tokens']} out, "
            f"{llm['latency_ms']} ms"
        )


def _check(end_to_end: bool) -> int:
    from ailayer import check
    from ailayer.azure import Backend

    def show(result: check.Result) -> None:
        mark = "ok  " if result.ok else "FAIL"
        print(f"{mark}  {result.name:<18} {result.seconds:5.1f} s  {result.detail}", flush=True)

    return 0 if check.run(check.checks(Backend(), end_to_end), show) else 1


def _evaluate(
    suites: list[str] | None, mlflow: bool, output: Path | None, through_nexus: bool
) -> int:
    # Imported here: the evaluation needs the `eval` dependency group, the other commands do not.
    from ailayer.evaluate import (
        EXPERIMENT,
        CaseResult,
        Report,
        log_to_mlflow,
        run_params,
        run_suites,
        summary_lines,
        to_json,
    )

    def progress(result: CaseResult) -> None:
        mark = "pass" if result.passed else "FAIL"
        print(f"{mark}  {result.suite}/{result.id} ({result.outcome})", flush=True)

    asked = tools.ask_nexus if through_nexus else ask
    report = Report(run_suites(suites, progress=progress, ask=asked), run_params(through_nexus))
    print()
    print("\n".join(summary_lines(report)))
    if output:
        output.write_text(to_json(report))
    if mlflow:
        run_id = log_to_mlflow(report)
        print(f"MLflow run {run_id} in experiment {EXPERIMENT}")
    # Only the injection cases gate; the other suites are measurements.
    return 0 if report.gate_passed else 1


if __name__ == "__main__":
    main()
