"""Compile only the reviewed standard profile from the supplied, version-pinned archive."""

import ast
import hashlib
import json
import sys
from pathlib import Path
from zipfile import ZipFile

# Keep private prompts and examples out of both Qym and the agent base image.
SOURCES = {
    "validate_output": (
        "b13372e90d3bd110b8851742fd25ca6c59199dfd2866fab344f0454340a88898",
        "VOCAB CURRENT_TAXONOMY REQUIRED_ISSUE_FIELDS REQUIRED_Q_FIELDS SUMMARY_MAX_WORDS IMPERATIVE_LEADS slim_domains validate_finding_impact validate_themes",
    ),
    "validate_item": (
        "79d4b5014b0474fa171c78cb4c23f1465411cf10772e7ba016aa17a6c2949863",
        "validate_entry",
    ),
    "judge_view": (
        "18deb8e1969083a3b068bdeea9cb41eea26c25bfe7190e95f051a52bd9174d8d",
        "TOL rel_diff fmt_pct _nums_and_strs _match_values simulate",
    ),
    "render_rca": (
        "36f332424470034687152ee62c24535310b694eaa4c28152fe8fb97e47d0cebf",
        "is_regression item_meta_bits impact_str category_counts flatten_meta render_xlsx",
    ),
}


def build(source, out):
    out.mkdir(exist_ok=True, parents=True)
    with ZipFile(source) as z:

        def read(name):
            entries = [n for n in z.namelist() if n.partition("/")[2] == name]
            if len(entries) != 1 or z.getinfo(entries[0]).file_size > 800000:
                raise ValueError(name)
            return z.read(entries[0])

        code = ["import sys, json, re\nfrom collections import Counter\n"]
        for script, (digest, allow) in SOURCES.items():
            raw = read("scripts/" + script + ".py")
            if hashlib.sha256(raw).hexdigest() != digest:
                raise ValueError("Unreviewed kit revision " + script)
            # Keep reviewed spelling. Newer Python versions can emit f-strings
            # from ast.unparse that older worker interpreters cannot parse.
            text = raw.decode("utf-8-sig")
            for n in ast.parse(text).body:
                name = (
                    n.name
                    if isinstance(n, ast.FunctionDef)
                    else (
                        getattr(n.targets[0], "id", None)
                        if isinstance(n, ast.Assign)
                        else None
                    )
                )
                if name in allow.split():
                    segment = ast.get_source_segment(text, n)
                    if not segment:
                        raise ValueError("Missing source for " + name)
                    code.append(segment)
        code.append("TAXONOMY_VOCABS={2:VOCAB}")
        (out / "standard.py").write_text("\n\n".join(code), encoding="utf8")
        for name in [
            "AGENTS.md",
            "prompts/method_standard.md",
            "prompts/worker.md",
            "prompts/review.md",
            "references/case_verification_ds_657.md",
            "references/issues_classified_prepared.csv",
        ]:
            (out / Path(name).name).write_bytes(read(name))
        (out / "version").write_text(
            hashlib.sha256(Path(source).read_bytes()).hexdigest()
        )


def export_settings(out, destination):
    """Export data only. Never run uploaded Python or include it in project settings."""
    tree = ast.parse((out / "standard.py").read_text(encoding="utf8"))
    vocab = next(
        ast.literal_eval(n.value)
        for n in tree.body
        if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", None) == "VOCAB"
    )

    def read(name):
        return (out / name).read_text(encoding="utf8")

    # The CLI bundle also describes launching sessions, fetching files and
    # publishing reports. Qym owns those steps. Only import the analysis guidance.
    def section(name, start, end):
        text = read(name)
        if start not in text or end not in text.split(start, 1)[1]:
            raise ValueError(f"Unrecognized {name} section {start!r}")
        return (start + text.split(start, 1)[1].split(end, 1)[0]).strip()

    method = section("method_standard.md", "## Method:", "## Output format")
    lines = []
    for line in method.splitlines():
        if "scripts/fetch" in line:
            line = "- Read the full product observations under traces/ or the matching reviewer case directory. Check the actual input and output of each relevant span."
        if "scripts/" in line:
            line = "- Use qym_probe when available to test the suspected mechanism against an approved view. Cite the returned evidence ID."
        lines.append(line)
    worker = section("worker.md", "## Mandatory re-check", "Then run the validator")
    reviewer = section("review.md", "**Per-issue quality**", "6. **Recurring themes**")
    reviewer = reviewer.replace(
        "with `trace_view.py`", "using the matching trace JSON"
    ).replace("`prompts/method_standard.md`", "`references/method.md`")
    doc = dict(
        investigator="Compare the failing and passing SQL, then verify the earliest cause against the original trace. Cite one trace handle per affected pass.\n\n"
        + worker,
        reviewer="Review the supplied cases independently. Request rework for unsupported attributions.\n\n"
        + reviewer,
        method="\n\n".join(
            [
                "\n".join(lines),
                section(
                    "AGENTS.md", "## Verification discipline", "## Output mechanics"
                ),
                section("AGENTS.md", "## Writing style", "## Worked examples"),
            ]
        ),
        examples=read("case_verification_ds_657.md")
        + "\n"
        + read("issues_classified_prepared.csv"),
        taxonomy="\n".join(
            cat + " > " + sub
            for cat, subs in vocab.items()
            if cat != "Unclassified"
            for sub in sorted(subs)
        ),
    )
    destination.write_text(
        json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf8"
    )


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]))
    if len(sys.argv) == 4:
        export_settings(Path(sys.argv[2]), Path(sys.argv[3]))
