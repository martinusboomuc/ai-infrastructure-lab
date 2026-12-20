"""`ai-layer index` refreshes the documentation index; `ai-layer ask` answers a question from it."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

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
    args = parser.parse_args(argv)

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


if __name__ == "__main__":
    main()
