"""The documents that may be searched, and their chunks (docs/decisions/0012).

Only Markdown that Git tracks is read, listed with `git ls-files`: an ignored file such as a
local `.env` can never be indexed, and so can never reach the chat model. The repository is
public, so a tracked file is already published.
"""

from __future__ import annotations

import hashlib
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

MAX_CHUNK_CHARS = 1800
# Instructions for Claude Code, and the ADR index pages, which only repeat the ADR titles.
EXCLUDED_NAMES = {"CLAUDE.md"}
EXCLUDED_PATHS = {"docs/decisions/README.md", "mlops/docs/decisions/README.md"}
GITHUB_BLOB_URL = "https://github.com/martinusboomuc/ai-infrastructure-lab/blob/main"

_HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
# A note for whoever edits the file, which the rendered page does not show either.
_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)
_ADR_NAME = re.compile(r"^\d{4}-.+\.md$")
_STATUS = re.compile(r"^\*\*Status:\*\*\s*(.+?)\s*$", re.MULTILINE)


@dataclass(frozen=True)
class Chunk:
    id: str
    path: str
    title: str
    section: str
    content: str
    doc_type: str
    project: str
    status: str

    @property
    def url(self) -> str:
        return f"{GITHUB_BLOB_URL}/{self.path}"


def tracked_markdown(repo_root: Path) -> list[str]:
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--", "*.md"],
        cwd=repo_root,
        check=True,
        capture_output=True,
    ).stdout.decode("utf-8")
    paths = [p for p in listed.split("\0") if p]
    return sorted(
        p
        for p in paths
        if Path(p).name not in EXCLUDED_NAMES
        and p not in EXCLUDED_PATHS
        and "node_modules/" not in p
    )


def doc_type(path: str) -> str:
    parts = Path(path).parts
    name = Path(path).name
    if "decisions" in parts and _ADR_NAME.match(name):
        return "adr"
    if "runbooks" in parts:
        return "runbook"
    if "model-cards" in parts:
        return "model_card"
    if "roadmap" in parts or name == "ROADMAP.md":
        return "roadmap"
    if "architecture" in parts or name == "ARCHITECTURE.md":
        return "architecture"
    if name == "README.md":
        return "readme"
    return "other"


def project(path: str) -> str:
    top = Path(path).parts[0]
    return top if top in {"mlops", "nexus", "infrastructure", "ai-layer"} else "lab"


def adr_status(text: str) -> str:
    match = _STATUS.search(text)
    return match.group(1) if match else ""


def _sections(text: str) -> tuple[str, list[tuple[str, str]]]:
    """The document title (its first H1) and its sections, split at H2 and H3 headings. Text
    before the first such heading is a section named after the title."""
    title = ""
    sections: list[tuple[str, list[str]]] = [("", [])]
    in_fence = False
    for line in text.splitlines():
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
        match = None if in_fence else _HEADING.match(line)
        if match and len(match.group(1)) == 1 and not title:
            title = match.group(2)
            continue
        if match and len(match.group(1)) in (2, 3):
            sections.append((match.group(2), []))
            continue
        sections[-1][1].append(line)
    return title, [
        (heading or title, "\n".join(lines).strip())
        for heading, lines in sections
        if "".join(lines).strip()
    ]


def _pack(parts: list[str], separator: str, limit: int) -> list[str]:
    pieces: list[str] = []
    current = ""
    for part in parts:
        candidate = f"{current}{separator}{part}" if current else part
        if current and len(candidate) > limit:
            pieces.append(current)
            current = part
        else:
            current = candidate
    if current:
        pieces.append(current)
    return pieces


def _split(body: str, limit: int = MAX_CHUNK_CHARS) -> list[str]:
    """`body` in pieces of at most `limit` characters, cut at blank lines. A paragraph longer
    than the limit, usually a long list, is cut between its lines instead. A single line longer
    than the limit is kept whole rather than cut mid-sentence."""
    paragraphs: list[str] = []
    for paragraph in re.split(r"\n\s*\n", body):
        if len(paragraph) > limit:
            paragraphs.extend(_pack(paragraph.splitlines(), "\n", limit))
        else:
            paragraphs.append(paragraph)
    return _pack(paragraphs, "\n\n", limit)


def chunk_document(path: str, text: str) -> list[Chunk]:
    title, sections = _sections(_COMMENT.sub("", text))
    title = title or Path(path).stem
    kind = doc_type(path)
    status = adr_status(text) if kind == "adr" else ""
    chunks: list[Chunk] = []
    for heading, body in sections:
        for piece in _split(body):
            index = len(chunks)
            chunks.append(
                Chunk(
                    id=hashlib.sha256(f"{path}#{index}".encode()).hexdigest()[:40],
                    path=path,
                    title=title,
                    section=heading,
                    # The title and heading travel with the passage, so "Consequences" alone
                    # still says which decision it belongs to.
                    content=f"{title}\n{heading}\n\n{piece}"
                    if heading != title
                    else f"{title}\n\n{piece}",
                    doc_type=kind,
                    project=project(path),
                    status=status,
                )
            )
    return chunks


def build_corpus(repo_root: Path) -> list[Chunk]:
    chunks: list[Chunk] = []
    for path in tracked_markdown(repo_root):
        chunks.extend(chunk_document(path, (repo_root / path).read_text(encoding="utf-8")))
    return chunks
