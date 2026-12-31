"""Compare a Bandit JSON report with the reviewed cross-platform baseline."""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
from collections import Counter
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
RELEVANT_LEVELS = {"MEDIUM", "HIGH"}
FindingKey = tuple[str, str, str, str, str, str]


def _normalized_path(value: object) -> str:
    return str(value or "").replace("\\", "/").removeprefix("./")


def _enclosing_function(tree: ast.AST, line: int) -> str:
    """Name the innermost function around a line, e.g. ``Class.method``."""
    name = ""
    pending: list[tuple[ast.AST, str]] = [(tree, "")]
    while pending:
        node, prefix = pending.pop()
        for child in ast.iter_child_nodes(node):
            child_prefix = prefix
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                if not child.lineno <= line <= (child.end_lineno or child.lineno):
                    continue
                child_prefix = f"{prefix}.{child.name}".lstrip(".")
                if len(child_prefix) > len(name):
                    name = child_prefix
            pending.append((child, child_prefix))
    return name


def with_context(report: dict[str, Any], root: Path = ROOT) -> dict[str, Any]:
    """Add the enclosing function and a hash of the flagged statement to each finding."""
    sources: dict[str, tuple[list[str], ast.AST]] = {}
    results = []
    for finding in report.get("results", []):
        filename = _normalized_path(finding.get("filename"))
        if filename not in sources:
            text = (root / filename).read_text(encoding="utf-8")
            sources[filename] = (text.splitlines(), ast.parse(text))
        lines, tree = sources[filename]
        line = int(finding.get("line_number") or 0)
        covered = finding.get("line_range") or [line]
        statement = "\n".join(
            text.strip() for text in lines[min(covered) - 1 : max(covered)]
        )
        results.append({
            **finding,
            "function": _enclosing_function(tree, line),
            "fingerprint": hashlib.sha256(statement.encode("utf-8")).hexdigest(),
        })
    return {**report, "results": results}


def finding_key(finding: dict[str, Any]) -> FindingKey:
    """Identify a finding by its code, so that moving it does not reopen the review."""
    return (
        str(finding.get("test_id") or ""),
        _normalized_path(finding.get("filename")),
        str(finding.get("function") or ""),
        str(finding.get("fingerprint") or ""),
        str(finding.get("issue_severity") or "").upper(),
        str(finding.get("issue_confidence") or "").upper(),
    )


def relevant_findings(report: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        finding for finding in report.get("results", [])
        if str(finding.get("issue_severity") or "").upper() in RELEVANT_LEVELS
        and str(finding.get("issue_confidence") or "").upper() in RELEVANT_LEVELS
    ]


def compare_reports(
    baseline: dict[str, Any], current: dict[str, Any]
) -> list[tuple[str, str, int, str, str]]:
    """List findings absent from the baseline; repeated copies count separately."""
    reviewed = Counter(finding_key(finding) for finding in relevant_findings(baseline))
    unreviewed = []
    for finding in relevant_findings(current):
        key = finding_key(finding)
        if reviewed[key] > 0:
            reviewed[key] -= 1
            continue
        unreviewed.append(
            (key[0], key[1], int(finding.get("line_number") or 0), key[4], key[5])
        )
    return sorted(unreviewed)


def _load_report(path: Path) -> dict[str, Any]:
    try:
        report = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise SystemExit(f"Relatorio Bandit invalido: {path}: {exc}") from exc
    if not isinstance(report, dict) or not isinstance(report.get("results"), list):
        raise SystemExit(f"Relatorio Bandit sem uma lista de resultados: {path}")
    return report


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("report", type=Path, help="Relatorio JSON produzido pelo Bandit")
    parser.add_argument(
        "--baseline", type=Path, default=Path(".bandit-baseline.json")
    )
    args = parser.parse_args()

    baseline = _load_report(args.baseline)
    current = with_context(_load_report(args.report))
    new_findings = compare_reports(baseline, current)
    if new_findings:
        print(f"Bandit encontrou {len(new_findings)} ocorrencia(s) nova(s):")
        for test_id, filename, line, severity, confidence in new_findings:
            print(f"- {severity}/{confidence} {test_id} {filename}:{line}")
        return 1

    reviewed = len(relevant_findings(current))
    print(f"Bandit: nenhuma ocorrencia nova; {reviewed} ocorrencia(s) revista(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
