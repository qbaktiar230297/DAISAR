"""Train the squat depth model used by public/js/fitness/squat-model.js.

Data: "3D Keypoints for Squats (Exercise) Analysis", Zenodo 24918574, CC BY 4.0. 19 people, 7 ways of
squatting, about 10 repetitions each, 3D joints from two calibrated cameras. Unpack dataset.rar and run:

    python scripts/train-squats.py path/to/dataset --write

Every repetition is "filmed" by random virtual cameras (height 0.3-2.8 m, distance 1.8-5 m, any side), so the
model learns how perspective changes the picture. Input: ratios of the lowest point to the person's own stance.
Output: angle of the thighs above the horizon (0 = parallel to the floor, negative = deeper).
Check the result on other people and real videos with scripts/evaluate-squats.mjs.
"""

import argparse
import json
import warnings
from pathlib import Path

import numpy as np
from sklearn.model_selection import GroupKFold

from angle_model import fit, predict, script, write

MODEL = Path(__file__).resolve().parents[1] / "public/js/fitness/squat-model.js"
FEATURES = ("hip", "thigh", "facing", "foot")
JOINTS = ("LShoulder", "RShoulder", "LHip", "RHip", "LKnee", "RKnee", "LAnkle", "RAnkle", "LHeel", "RHeel", "LBigToe", "RBigToe")
JOINT = {name: index for index, name in enumerate(JOINTS)}
# Recording number -> participant, from the README of the data set.
RANGES = dict(A=(1, 6), B=(7, 13), C=(14, 20), F=(35, 41), G=(42, 48), H=(49, 55), I=(56, 62), J=(63, 69), K=(70, 76),
              L=(77, 83), M=(84, 90), N=(91, 97), O=(98, 104), P=(105, 111), Q=(112, 118), R=(119, 126), S=(127, 133))
PEOPLE = {n: person for person, (first, last) in RANGES.items() for n in range(first, last + 1)}
PEOPLE.update({n: "D" for n in range(21, 34, 2)} | {n: "E" for n in range(22, 35, 2)})
CAMERAS_PER_REP = 10
NOISE = dict(hip=0.03, thigh=0.06, foot=0.015, facing=0.04)  # spread of MediaPipe against depth sensors (FMS data, 45 people)


def read_trc(path):
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    names = [name for name in lines[3].split("\t")[2:] if name]
    rows = []
    for line in lines[5:]:
        cells = line.split("\t")
        if len(cells) < 5 or not cells[0].strip():
            continue
        values = [float(cell) if cell.strip() not in ("", "nan", "NaN") else np.nan for cell in cells[2:2 + 3 * len(names)]]
        rows.append(values + [np.nan] * (3 * len(names) - len(values)))
    points = np.array(rows).reshape(len(rows), -1, 3)
    return np.stack([points[:, names.index(name)] for name in JOINTS], axis=1)


def thigh_angle(points):
    """Mean inclination of both thighs above the horizon, degrees (Y is up)."""
    angles = []
    for side in "LR":
        thigh = points[:, JOINT[side + "Hip"]] - points[:, JOINT[side + "Knee"]]
        angles.append(np.degrees(np.arcsin(np.clip(thigh[:, 1] / np.linalg.norm(thigh, axis=1), -1, 1))))
    return np.mean(angles, axis=0)


def repetitions(root):
    """Stance and lowest point of every repetition whose bones keep their length (triangulation fails in some recordings)."""
    result = []
    for number, person in sorted(PEOPLE.items()):
        folder = root / f"p{number}"
        if not (folder / "points3d.trc").exists():
            continue
        label = json.loads((folder / "meta.json").read_text(encoding="utf-8"))["error_performed"].strip('" ')
        points = read_trc(folder / "points3d.trc")
        bone = lambda a, b: np.linalg.norm(points[:, JOINT[a]] - points[:, JOINT[b]], axis=1)
        bones = np.stack([bone("LHip", "LKnee"), bone("RHip", "RKnee"), bone("LKnee", "LAnkle"), bone("RKnee", "RAnkle")], axis=1)
        size = np.nanmedian(bones, axis=0)
        if (size < 0.3).any() or (size > 0.55).any() or abs(size[0] / size[1] - 1) > 0.15 or abs(size[2] / size[3] - 1) > 0.15:
            continue
        steady = (np.abs(bones / size - 1) < 0.15).all(axis=1)
        height = np.mean([points[:, JOINT[s + "Hip"], 1] - points[:, JOINT[s + "Ankle"], 1] for s in "LR"], axis=0)
        angle = thigh_angle(points)
        tall = np.nanpercentile(height[steady], [90, 95])
        for line in (folder / "reps.csv").read_text(encoding="utf-8").splitlines()[1:]:
            first, last = [int(float(cell)) for cell in line.split(",")[1:3]]
            frames = np.arange(first, min(last + 1, len(points)))
            frames = frames[steady[frames]]
            if len(frames) < 12:
                continue
            lowest = frames[np.argmin(height[frames])]
            top = frames[height[frames] >= tall[0] * 0.97]
            if len(top) < 3 or height[lowest] / tall[1] > 0.93:
                continue
            near = frames[height[frames] <= height[lowest] + 0.05 * (np.median(height[top]) - height[lowest])]
            stand, low = np.nanmedian(points[top], axis=0), np.nanmedian(points[near], axis=0)
            if np.isfinite(stand[2:]).all() and np.isfinite(low[2:]).all():
                result.append(dict(person=person, label=label, stand=stand, low=low, angle=float(np.median(angle[near]))))
    return result


def film(reps, cameras, seed=0):
    """Pictures of the repetitions from random cameras: features (as on the site), true angle, person, camera height."""
    rng = np.random.default_rng(seed)
    up = np.array([0.0, 1.0, 0.0])
    rows, angles, people, heights = [], [], [], []
    for rep in reps:
        stand, low = rep["stand"], rep["low"]
        centre = (stand[JOINT["LAnkle"]] + stand[JOINT["RAnkle"]]) / 2
        floor = min(stand[JOINT[name], 1] for name in ("LHeel", "RHeel", "LBigToe", "RBigToe"))
        side = stand[JOINT["LHip"]] - stand[JOINT["RHip"]]
        side[1] = 0
        side /= np.linalg.norm(side)
        forward = np.cross(side, up)
        toes = stand[JOINT["LBigToe"]] + stand[JOINT["RBigToe"]] - stand[JOINT["LHeel"]] - stand[JOINT["RHeel"]]
        forward *= 1 if toes @ forward >= 0 else -1
        for _ in range(cameras):
            height = rng.choice([rng.uniform(0.3, 0.7), rng.uniform(0.7, 1.6), rng.uniform(1.6, 2.8)], p=[0.15, 0.6, 0.25])
            distance = rng.uniform(1.8, 5.0)
            if rng.random() < 0.25:
                turn = rng.uniform(110, 250)                        # from behind
            elif rng.random() < 0.7:
                turn = rng.uniform(-110, 110)
            else:
                turn = rng.choice([0, -90, 90]) + rng.normal(0, 8)  # straight front or side, as the site advises
            if rng.random() < 0.05:
                distance = 60.0                                     # no perspective: the 3D mode of the site
            turn = np.radians(turn)
            camera = np.array([centre[0], floor + height, centre[2]]) + distance * (np.cos(turn) * forward + np.sin(turn) * side)
            axis = np.array([centre[0], floor + rng.uniform(0.6, 1.1), centre[2]]) - camera
            axis /= np.linalg.norm(axis)
            right = np.cross(axis, up)
            right /= np.linalg.norm(right)
            down = np.cross(axis, right)
            down *= 1 if down[1] < 0 else -1
            if ((low - camera) @ axis).min() < 0.6:
                continue
            row = lambda pose: ((pose - camera) @ down) / ((pose - camera) @ axis)
            before, after = row(stand), row(low)
            span = lambda y, a, b: np.mean([y[JOINT[s + b]] - y[JOINT[s + a]] for s in "LR"])
            leg = span(before, "Hip", "Ankle")
            noise = rng.normal(0, 1, 4)
            rows.append((span(after, "Hip", "Ankle") / leg + NOISE["hip"] * noise[0],
                         span(after, "Hip", "Knee") / span(before, "Hip", "Knee") + NOISE["thigh"] * noise[1] + NOISE["hip"] * noise[0],
                         np.clip(abs(np.cos(turn)) * 0.55 + 0.04 + NOISE["facing"] * noise[2], 0, 0.8),
                         span(before, "Heel", "BigToe") / leg + NOISE["foot"] * noise[3]))
            angles.append(rep["angle"])
            people.append(rep["person"])
            heights.append(height)
    return np.array(rows), np.array(angles), np.array(people), np.array(heights)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("dataset", type=Path, help="unpacked dataset.rar of Zenodo 24918574")
    parser.add_argument("--write", action="store_true", help="put the weights into squat-model.js")
    args = parser.parse_args()
    warnings.filterwarnings("ignore", category=RuntimeWarning)
    root = args.dataset / "preprocessed_data" if (args.dataset / "preprocessed_data").exists() else args.dataset
    reps = repetitions(root)
    rows, angles, people, heights = film(reps, CAMERAS_PER_REP)
    print(f"{len(reps)} repetitions, {len(set(people))} people, {len(rows)} virtual pictures")

    # Every person is judged by a model that has never seen this person.
    guess = np.empty(len(rows))
    for train, test in GroupKFold(len(set(people))).split(rows, groups=people):
        guess[test] = predict(fit(rows[train], angles[train]), rows[test])
    error = guess - angles
    print(f"unseen people: error {np.sqrt(np.mean(error ** 2)):.1f} deg, camera above 1.6 m {np.sqrt(np.mean(error[heights > 1.6] ** 2)):.1f} deg")

    model = fit(rows, angles)
    text = script(model, "train-squats.py", len(set(people)), len(reps))
    if args.write:
        write(MODEL, text)
    else:
        print(text)


if __name__ == "__main__":
    main()
