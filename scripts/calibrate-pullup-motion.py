"""Fit a research counter to replay counts, holding out entire recording groups."""

import argparse
import itertools
import json
import statistics
from pathlib import Path


def count_motion(samples, hang, top, gap, *, require_chin=False):
    count = 0
    state = "search"
    start = top_since = last_valid = None
    for sample in samples:
        t, elbow, distance = sample["seconds"], sample["elbow"], sample["gap"]
        valid = elbow is not None and distance is not None
        if last_valid is not None and t - last_valid > 0.26:
            state = "search"
            top_since = None
        if not valid:
            top_since = None
            continue
        last_valid = t
        hanging = elbow >= hang and distance >= 0.60
        upper = elbow <= top and distance <= gap
        if require_chin:
            upper = upper and sample["chinAbove"] is True
        if state == "search":
            if hanging:
                state = "hang"
        elif state == "hang":
            if elbow < hang - 12:
                state, start = "rising", t
        elif state == "rising":
            if upper:
                top_since = t if top_since is None else top_since
                if t - top_since >= 0.07:
                    state = "top"
            else:
                top_since = None
                if hanging:
                    state = "hang"
        elif hanging:
            if 0.75 <= t - start <= 20:
                count += 1
            state, top_since = "hang", None
    return count


def metrics(rows, key):
    errors = [row[key] - row["expected"] for row in rows]
    positives = [error for row, error in zip(rows, errors) if row["expected"] > 0]
    return {
        "clips": len(rows),
        "exact": errors.count(0),
        "positive_clips": len(positives),
        "positive_exact": positives.count(0),
        "mae": round(statistics.mean(map(abs, errors)), 4),
        "overcount": sum(max(0, error) for error in errors),
        "undercount": sum(max(0, -error) for error in errors),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path, help="DAISAR replay report with includeSignals enabled")
    parser.add_argument("groups", type=Path, help="JSON mapping clip IDs to recording groups")
    parser.add_argument("output", type=Path, help="New path for JSON report")
    parser.add_argument("--require-chin", action="store_true", help="Require observed chin clearance at the top")
    args = parser.parse_args()

    records = json.loads(args.replay.read_text(encoding="utf-8-sig"))["records"]
    groups = json.loads(args.groups.read_text(encoding="utf-8-sig"))
    ids = {record["id"] for record in records}
    if len(records) != len(ids) or ids != groups.keys() or len(set(groups.values())) < 3:
        parser.error("Provide one detector per run and at least three disjoint recording groups.")
    if any(not record.get("motion") for record in records):
        parser.error("Replay report must include per-frame motion signals.")
    if args.require_chin and any("chinAbove" not in frame for record in records for frame in record["motion"]):
        parser.error("Run the current replay script to record chin clearance.")
    if any(not isinstance(group, str) or not group for group in groups.values()):
        parser.error("Each recording group must have a name.")
    if sum(any(groups[r["id"]] == g and r["expected"] > 0 for r in records) for g in set(groups.values())) < 3:
        parser.error("At least three recording groups must contain positive examples.")

    candidates = itertools.product(range(140, 166, 5), range(70, 116, 5), (0.40, 0.50, 0.60, 0.70))
    predictions = {
        params: {r["id"]: count_motion(r["motion"], *params, require_chin=args.require_chin) for r in records}
        for params in candidates
    }

    def training_loss(params, training):
        counts = predictions[params]
        errors = [counts[r["id"]] - r["expected"] for r in training]
        # Prefer accurate counts, then fewer false counts, then smaller departures
        # from the current geometric thresholds.
        hang, top, gap = params
        return (
            -errors.count(0),
            sum(map(abs, errors)),
            sum(max(0, error) for error in errors),
            abs(hang - 152) + abs(top - 92) + 100 * abs(gap - 0.50),
        )

    results, folds = [], {}
    for group in sorted(set(groups.values())):
        training = [r for r in records if groups[r["id"]] != group]
        held_out = [r for r in records if groups[r["id"]] == group]
        best = min(predictions, key=lambda params: training_loss(params, training))
        folds[group] = dict(zip(("hang_elbow", "top_elbow", "top_gap"), best))
        for r in held_out:
            results.append({
                "clip": r["id"], "group": group, "expected": r["expected"],
                "current": r["count"], "research": predictions[best][r["id"]],
            })

    report = {
        "target": "motion cycles with observed chin clearance" if args.require_chin else "visible motion cycles; no verification of chin clearance",
        "current": metrics(results, "current"),
        "research": metrics(results, "research"),
        "groups": folds,
        "records": results,
    }
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, indent=2)
        stream.write("\n")
    print(json.dumps({key: report[key] for key in ("current", "research")}, indent=2))


if __name__ == "__main__":
    main()
