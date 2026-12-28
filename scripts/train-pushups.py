"""Train the push-up depth model used by public/js/fitness/pushup-model.js.

There is no open 3D recording of push-ups with a free licence, so the poses are computed: people of different build
(body proportions from anthropometry), different hands (narrow to wide, sometimes on dumbbells), elbows close to the
body or flared, straight, sagging or piked body, and any depth. Every repetition is "filmed" by a random virtual camera.
Input: ratios of the lowest point to the person's own top position. Output: angle of the upper arm above the horizon
(0 = parallel to the floor, shoulders level with the elbows; negative = deeper).

    python scripts/train-pushups.py --write

Real people are used only for checking: scripts/evaluate-exercise.mjs labels pushups.
"""

import argparse
from pathlib import Path

import numpy as np

from angle_model import fit, predict, script, write

MODEL = Path(__file__).resolve().parents[1] / "public/js/fitness/pushup-model.js"
PEOPLE = 40000
SIDE_VIEW = 0.35  # narrower shoulders on the picture: the site measures only the arm that is closer to the camera
NOISE = dict(height=0.04, upper=0.05, upper_side=0.10, facing=0.06, feet=0.08)  # spread of MediaPipe on real push-ups


def push_ups(count, rng):
    """Joints at the top and at the lowest point, metres: x towards the head, y to the left, z up. Arrays of (left, right)."""
    height = rng.normal(1.74, 0.08, count)
    part = lambda share, spread: share * height * rng.normal(1, spread, count)
    upper, fore, shoulder, hip, foot = part(0.178, 0.05), part(0.152, 0.05), part(0.104, 0.07), part(0.055, 0.10), part(0.04, 0.4)
    trunk, legs = part(0.29, 0.04), part(0.485, 0.03)
    wrist_z = np.where(rng.random(count) < 0.12, rng.uniform(0.12, 0.22, count), rng.normal(0.06, 0.012, count))
    wrist_y = shoulder + rng.uniform(-0.03, 0.42, count) * rng.beta(1.6, 1.6, count)
    straight = np.radians(rng.triangular(140, 168, 179, count))
    flare = np.radians(rng.triangular(5, 45, 88, count))
    angle = np.radians(np.where(rng.random(count) < 0.75, rng.uniform(-25, 45, count), rng.uniform(35, 62, count)))

    # Lowest point: the forearm stands over the hand, the upper arm goes from the elbow to the shoulder.
    elbow_y, elbow_x = shoulder + upper * np.cos(angle) * np.sin(flare), rng.normal(0, 0.05, count)
    rest = fore ** 2 - (wrist_y - elbow_y) ** 2 - elbow_x ** 2
    elbow_z = wrist_z + np.sqrt(np.maximum(rest, 1e-6))
    low_x, low_z = elbow_x + upper * np.cos(angle) * np.cos(flare), elbow_z + upper * np.sin(angle)

    # Top: almost straight arms.
    top_x = rng.normal(0.02, 0.05, count)
    reach = upper ** 2 + fore ** 2 - 2 * upper * fore * np.cos(straight)
    top_z = wrist_z + np.sqrt(np.maximum(reach - (wrist_y - shoulder) ** 2 - top_x ** 2, 0.01))
    share = upper / (upper + fore)
    bend = np.sqrt(np.maximum(upper ** 2 - share ** 2 * reach, 0))

    # Toes stay on the floor, hips are near the line between the shoulders and the ankles.
    ankle_z = rng.normal(0.11, 0.02, count) + np.where(rng.random(count) < 0.06, rng.uniform(0.1, 0.35, count), 0)
    ankle_x = top_x - np.sqrt(np.maximum((trunk + legs) ** 2 - (top_z - ankle_z) ** 2, 0.5))
    bow = np.where(rng.random(count) < 0.7, rng.normal(0, 0.03, count), rng.uniform(-0.13, 0.20, count))

    point = lambda x, y, z: np.stack([x, y, z], axis=1)
    top, low = {}, {}
    for side, sign in enumerate((1, -1)):
        top["shoulder", side], top["wrist", side] = point(top_x, sign * shoulder, top_z), point(0 * top_x, sign * wrist_y, wrist_z)
        middle = top["shoulder", side] + (top["wrist", side] - top["shoulder", side]) * share[:, None]
        top["elbow", side] = middle + point(-bend * np.cos(flare), sign * bend * np.sin(flare), 0 * bend)
        low["shoulder", side], low["elbow", side], low["wrist", side] = point(low_x, sign * shoulder, low_z), point(elbow_x, sign * elbow_y, elbow_z), top["wrist", side]
        for pose, x, z in ((top, top_x, top_z), (low, low_x, low_z)):
            pose["ankle", side] = point(ankle_x, sign * foot, ankle_z)
            pose["hip", side] = point(x + (ankle_x - x) * trunk / (trunk + legs), sign * hip, z + (ankle_z - z) * trunk / (trunk + legs) + bow)
    real = (rest > (0.6 * fore) ** 2) & (low_z > wrist_z + 0.02) & (low_z < wrist_z + (top_z - wrist_z) * 0.985) & (low_x < 0.45)
    return top, low, np.degrees(angle), real


def film(top, low, rng):
    """Features of the repetitions as the site computes them, one random camera each; camera height and turn for the report."""
    count = len(top["shoulder", 0])
    height = np.where(rng.random(count) < 0.6, rng.uniform(0.08, 0.9, count), rng.uniform(0.9, 2.6, count))
    distance = np.where(height > 1.6, rng.uniform(2.2, 5.5, count), rng.uniform(1.3, 4.5, count))
    kind = rng.random(count)
    turn = np.where(kind < 0.3, rng.choice([-90, 90], count) + rng.normal(0, 10, count),   # from the side
           np.where(kind < 0.5, rng.normal(0, 12, count),                                  # from the front
           np.where(kind < 0.93, rng.uniform(-110, 110, count), rng.uniform(110, 250, count))))
    direction = np.radians(turn)
    aim = np.stack([np.where(np.cos(direction) > 0.85, -0.1, -0.45) + rng.normal(0, 0.12, count), rng.normal(0, 0.08, count), rng.uniform(0.1, 0.6, count)], axis=1)
    camera = np.stack([aim[:, 0] + distance * np.cos(direction), aim[:, 1] + distance * np.sin(direction), height], axis=1)
    axis = aim - camera
    axis /= np.linalg.norm(axis, axis=1, keepdims=True)
    right = np.cross(axis, [0, 0, 1.0])
    right /= np.linalg.norm(right, axis=1, keepdims=True)
    down = np.cross(axis, right)
    dot = lambda points, vector: ((points - camera) * vector).sum(axis=1)
    depth = {(pose_name, *joint): dot(points, axis) for pose_name, pose in (("top", top), ("low", low)) for joint, points in pose.items()}
    seen = np.min(list(depth.values()), axis=0) > 0.35
    row = lambda name, pose, joint, side: dot(pose[joint, side], down) / np.maximum(depth[name, joint, side], 0.05)
    column = lambda joint, side: dot(top[joint, side], right) / np.maximum(depth["top", joint, side], 0.05)

    span = {side: row("top", top, "wrist", side) - row("top", top, "shoulder", side) for side in (0, 1)}
    tall = (span[0] + span[1]) / 2
    facing = np.abs(column("shoulder", 0) - column("shoulder", 1)) / tall
    near = np.where(depth["top", "wrist", 0] < depth["top", "wrist", 1], 0, 1)
    sideways = facing < SIDE_VIEW
    mix = lambda values: np.where(sideways, np.where(near == 0, values[0], values[1]), (values[0] + values[1]) / 2)
    own = lambda joint: mix([(row("low", low, joint, side) - row("low", low, "shoulder", side)) / span[side] for side in (0, 1)])
    size = np.where(sideways, np.where(near == 0, span[0], span[1]), tall)
    hands = mix([row("top", top, "wrist", side) for side in (0, 1)])
    feet = (hands - (row("top", top, "ankle", 0) + row("top", top, "ankle", 1)) / 2) / size
    noise = rng.normal(0, 1, (4, count))
    rows = np.stack([own("wrist") + NOISE["height"] * noise[0], own("elbow") + np.where(sideways, NOISE["upper_side"], NOISE["upper"]) * noise[1],
                     facing + NOISE["facing"] * noise[2], feet + NOISE["feet"] * noise[3]], axis=1)
    usable = seen & (span[0] > 0.03) & (span[1] > 0.03) & (np.abs(rows) < 6).all(axis=1)
    return rows, usable, height, np.abs((turn + 180) % 360 - 180)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--write", action="store_true", help="put the weights into pushup-model.js")
    args = parser.parse_args()
    rng = np.random.default_rng(1)
    top, low, angle, real = push_ups(PEOPLE, rng)
    rows, usable, height, turn = film(top, low, rng)
    keep = real & usable
    rows, angle, height, turn = rows[keep], angle[keep], height[keep], turn[keep]
    print(f"{len(rows)} virtual people and pictures")

    half = len(rows) // 2
    error = predict(fit(rows[:half], angle[:half]), rows[half:]) - angle[half:]
    height, turn = height[half:], turn[half:]
    for name, group in (("all", height > 0), ("front", turn < 25), ("diagonal", (turn > 25) & (turn < 65)), ("side", (turn > 65) & (turn < 115)), ("camera above 1.6 m", height > 1.6)):
        print(f"new people, {name}: error {np.sqrt(np.mean(error[group] ** 2)):.1f} deg")

    text = script(fit(rows, angle), "train-pushups.py", len(rows), len(rows))
    if args.write:
        write(MODEL, text)
    else:
        print(text)


if __name__ == "__main__":
    main()
