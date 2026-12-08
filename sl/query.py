"""Step 7: ask the semantic layer for metrics from the command line."""
import argparse
from decimal import Decimal

from sl.compiler import SemanticLayerCompiler, SemanticLayerError


def show(cols, rows):
    fmt = lambda v: f"{v:,.2f}" if isinstance(v, (float, Decimal)) else str(v)
    cells = [[fmt(v) for v in r] for r in rows]
    widths = [max(len(c), *(len(r[i]) for r in cells)) if cells else len(c) for i, c in enumerate(cols)]
    print("  ".join(c.ljust(w) for c, w in zip(cols, widths)))
    print("  ".join("-" * w for w in widths))
    for r in cells:
        print("  ".join(v.rjust(w) if v[:1].isdigit() or v[:1] == "-" else v.ljust(w) for v, w in zip(r, widths)))


def main():
    p = argparse.ArgumentParser(description="Query the retail semantic layer")
    p.add_argument("--metrics", required=True, help="comma-separated metric names")
    p.add_argument("--by", default="", help="comma-separated dimension names")
    p.add_argument("--grain", default="month", help="time grain for TIME dimensions")
    p.add_argument("--where", action="append", default=[], help="dimension=value (repeatable)")
    p.add_argument("--allow-draft", action="store_true")
    p.add_argument("--show-sql", action="store_true")
    a = p.parse_args()

    try:
        sl = SemanticLayerCompiler()
        sql = sl.compile(
            metrics=[m.strip() for m in a.metrics.split(",")],
            dimensions=[d.strip() for d in a.by.split(",") if d.strip()],
            grain=a.grain,
            where=dict(w.split("=", 1) for w in a.where),
            allow_draft=a.allow_draft,
        )
    except SemanticLayerError as e:
        raise SystemExit(f"✗ {e}")
    if a.show_sql:
        print(sql, "\n")
    show(*sl.run(sql))


if __name__ == "__main__":
    main()