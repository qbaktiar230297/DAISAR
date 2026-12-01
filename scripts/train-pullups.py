"""Train and evaluate pull-up form classifiers on a landmark archive or labeled clips."""

import argparse
import csv
import hashlib
import io
import json
import re
import zipfile
from pathlib import Path

import joblib
import numpy as np
import sklearn
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import balanced_accuracy_score, confusion_matrix
from sklearn.model_selection import LeaveOneGroupOut
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits


ENTRY = re.compile(r"/(not_standard|standard)/(ytc|ytz)/\d+\.csv$")
FRAME = re.compile(r"(yt[cz]\d+)[-_]\d+")
MIN_SCORE = 0.20
# HSiPu2 uses its own landmark ordering: github.com/mindayao/HSiPu2/issues/3
SHOULDERS, ELBOWS, WRISTS = [1, 4], [2, 5], [3, 6]
HIPS, KNEES, ANKLES = [7, 10], [8, 11], [9, 12]
SIGNALS = ("elbow", "elbow_asymmetry", "shoulder_to_grip", "nose_to_grip",
           "torso_lean", "hip_to_grip_x", "knee", "knee_to_hip_x")
STATS = ("low", "median", "high", "range", "movement", "net_change")
FEATURES = tuple(f"{signal}_{stat}" for signal in SIGNALS for stat in STATS)
# Convert MediaPipe's 33-point layout to the body order used by frame_signals.
MEDIAPIPE_BODY = (0, 11, 13, 15, 12, 14, 16, 23, 25, 27, 24, 26, 28)
DEFAULT_POSE_MODEL = Path(__file__).resolve().parents[1] / "public/vendor/mediapipe/models/pose_landmarker_heavy.task"


def frame_signals(pose):
    """Extract dimensionless geometry and reject unavailable joints."""
    nose = pose[0]
    shoulders, elbows, wrists = pose[SHOULDERS], pose[ELBOWS], pose[WRISTS]
    hips, knees, ankles = pose[HIPS], pose[KNEES], pose[ANKLES]
    torso = hips - shoulders
    scale = np.linalg.norm(torso, axis=1)
    scale[scale < 1e-4] = np.nan
    scale = np.nanmean(scale) if np.isfinite(scale).any() else np.nan
    def mean(values):
        return np.nanmean(values) if np.isfinite(values).any() else np.nan

    def angles(first, joint, second):
        upper, lower = first - joint, second - joint
        norm = np.linalg.norm(upper, axis=1) * np.linalg.norm(lower, axis=1)
        norm[norm < 1e-8] = np.nan
        return np.arccos(np.clip(np.sum(upper * lower, axis=1) / norm, -1, 1)) / np.pi

    elbow = angles(shoulders, elbows, wrists)
    return [
        mean(elbow), abs(elbow[0] - elbow[1]),
        mean((shoulders[:, 1] - wrists[:, 1]) / scale),
        mean((nose[1] - wrists[:, 1]) / scale),
        mean(np.arctan2(np.abs(torso[:, 0]), np.abs(torso[:, 1]))),
        mean(np.abs(hips[:, 0] - wrists[:, 0]) / scale),
        mean(angles(hips, knees, ankles)),
        mean(np.abs(knees[:, 0] - hips[:, 0]) / scale),
    ]


def sequence_features(points):
    signals = np.array([frame_signals(pose) for pose in points]).T
    features = []
    for series in signals:
        valid = series[np.isfinite(series)]
        if len(valid) < 3:
            features.extend([np.nan] * len(STATS))
            continue
        low, middle, high = np.quantile(valid, [0.1, 0.5, 0.9])
        steps = np.diff(series)
        steps = steps[np.isfinite(steps)]
        features.extend([low, middle, high, high - low,
                         np.median(np.abs(steps)) if steps.size else np.nan,
                         valid[-1] - valid[0]])
    return features


def read_archive(archive, featurize=sequence_features):
    features, labels, groups = [], [], []
    with zipfile.ZipFile(archive) as source:
        for name in sorted(source.namelist()):
            match = ENTRY.search(name)
            if not match:
                continue
            label, view = match.groups()
            with source.open(name) as member:
                rows = list(csv.reader(io.TextIOWrapper(member, encoding="utf-8-sig")))[1:]
            if len(rows) != 10 or any(len(row) != 69 for row in rows):
                raise ValueError(f"Unexpected sequence shape in {name}")
            frame_ids = [FRAME.fullmatch(row[0]) for row in rows]
            if any(frame is None for frame in frame_ids):
                raise ValueError(f"Missing recording identifier in {name}")
            recording_ids = {frame[1] for frame in frame_ids}
            if len(recording_ids) != 1 or not next(iter(recording_ids)).startswith(view):
                raise ValueError(f"Mixed recording identifiers in {name}")
            values = np.asarray([row[1:] for row in rows], dtype=float).reshape(10, 17, 4)
            if not np.array_equal(values[0, :, 0], np.arange(17)):
                raise ValueError(f"Unexpected landmark ordering in {name}")
            points = values[:, :, 1:3].copy()
            valid = np.isfinite(values[:, :, 3]) & (values[:, :, 3] >= MIN_SCORE)
            valid &= np.isfinite(points).all(axis=2) & ((0 <= points) & (points <= 1)).all(axis=2)
            points[~valid] = np.nan
            features.append(featurize(points))
            labels.append(int(label == "standard"))
            groups.append(next(iter(recording_ids)))
    return np.asarray(features), np.asarray(labels), np.asarray(groups)


def video_points(video, pose_model):
    import cv2
    import mediapipe as mp

    if not video.is_file():
        raise ValueError("Video must be an existing local file")
    stream = cv2.VideoCapture(str(video))
    try:
        fps = stream.get(cv2.CAP_PROP_FPS)
        count = stream.get(cv2.CAP_PROP_FRAME_COUNT)
        if not stream.isOpened() or fps <= 0 or not 0.5 <= count / fps <= 20:
            raise ValueError("Video must be a readable 0.5–20 second attempt")
        options = mp.tasks.vision.PoseLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_buffer=pose_model),
            running_mode=mp.tasks.vision.RunningMode.VIDEO, num_poses=2,
        )
        sample_at = 0.0
        with mp.tasks.vision.PoseLandmarker.create_from_options(options) as detector:
            for frame_index in range(int(count)):
                ok, frame = stream.read()
                if not ok:
                    break
                elapsed = frame_index / fps
                if elapsed < sample_at:
                    continue
                sample_at += 1 / 12
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
                result = detector.detect_for_video(image, round(elapsed * 1000))
                points = np.full((len(MEDIAPIPE_BODY), 2), np.nan)
                if len(result.pose_landmarks) == 1:
                    aspect = frame.shape[1] / frame.shape[0]
                    for target, index in enumerate(MEDIAPIPE_BODY):
                        point = result.pose_landmarks[0][index]
                        if min(point.visibility, point.presence) >= 0.5 and 0 <= point.x <= 1 and 0 <= point.y <= 1:
                            points[target] = (point.x * aspect, point.y)
                yield points
    finally:
        stream.release()


def read_clips(manifest, model, featurize=sequence_features):
    model_bytes = model.read_bytes()
    features, labels, groups = [], [], []
    seen = set()
    excluded = 0
    with manifest.open(encoding="utf-8-sig", newline="") as document:
        rows = csv.DictReader(document)
        if set(rows.fieldnames or []) != {"video", "participant", "label"}:
            raise ValueError("CSV requires columns video,participant,label")
        for line, row in enumerate(rows, start=2):
            name, group, label = ((row[key] or "").strip() for key in ("video", "participant", "label"))
            if not name or not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", group) or label not in ("0", "1"):
                raise ValueError(f"Invalid video, participant code or label on line {line}")
            video = (manifest.parent / name).resolve()
            if not video.is_file():
                raise ValueError(f"Missing local clip on line {line}")
            with video.open("rb") as clip:
                digest = hashlib.file_digest(clip, "sha256").digest()
            if digest in seen:
                raise ValueError(f"Repeated clip content on line {line}")
            seen.add(digest)
            try:
                points = list(video_points(video, model_bytes))
            except ValueError as error:
                raise ValueError(f"Clip on line {line}: {error}") from error
            row_features = featurize(points) if points else []
            if not len(row_features) or not np.isfinite(row_features[1]):
                excluded += 1
                continue
            features.append(row_features)
            labels.append(int(label))
            groups.append(group)
    return np.asarray(features), np.asarray(labels), np.asarray(groups), excluded


def scores(labels, predictions):
    tn, fp, fn, tp = confusion_matrix(labels, predictions, labels=[0, 1]).ravel()
    return {
        "balanced_accuracy": round(float(balanced_accuracy_score(labels, predictions)), 4),
        "correctly_rejected": int(tn), "incorrectly_accepted": int(fp),
        "missed_standard": int(fn), "correctly_accepted": int(tp),
    }


def fit_and_evaluate(factory, features, labels, groups):
    predicted = np.empty_like(labels)
    held_out = {}
    for train, test in LeaveOneGroupOut().split(features, labels, groups):
        if np.unique(labels[train]).size != 2 or np.unique(labels[test]).size != 2:
            raise ValueError("Each split needs both standard and non-standard sequences")
        model = factory().fit(features[train], labels[train])
        predicted[test] = model.predict(features[test])
        held_out[groups[test][0]] = scores(labels[test], predicted[test])
    return scores(labels, predicted) | {"held_out": held_out}


ESTIMATORS = {
    "majority": lambda: DummyClassifier(strategy="most_frequent"),
    "logistic": lambda: make_pipeline(
        SimpleImputer(strategy="median", keep_empty_features=True),
        StandardScaler(), LogisticRegression(class_weight="balanced", max_iter=1000, random_state=0),
    ),
    "boosted_trees": lambda: HistGradientBoostingClassifier(
        max_iter=150, max_leaf_nodes=15, l2_regularization=2, class_weight="balanced", random_state=0,
    ),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="HSiPu2.zip or a CSV manifest of local labeled clips")
    parser.add_argument("output", type=Path, help="New directory for local research artifacts")
    parser.add_argument("--pose-model", type=Path, default=DEFAULT_POSE_MODEL, help="Pose Landmarker .task for local clips")
    parser.add_argument("--temporal", action="store_true", help="Also train a temporal neural network (requires PyTorch)")
    args = parser.parse_args()

    if args.output.exists():
        parser.error("output directory already exists")
    featurize = sequence_features
    if args.temporal:
        from pullup_temporal import evaluate_temporal, temporal_features

        def featurize(points):
            return temporal_features(points, sequence_features(points), frame_signals)

    source_type = args.source.suffix.lower()
    if source_type == ".zip":
        features, labels, groups = read_archive(args.source, featurize)
        source = {
            "source": "https://github.com/mindayao/HSiPu2",
            "archive_sha256": hashlib.sha256(args.source.read_bytes()).hexdigest(),
            "validation": "leave-one-recording-id-out",
        }
    elif source_type == ".csv":
        features, labels, groups, excluded = read_clips(args.source, args.pose_model, featurize)
        source = {
            "source": "local-manually-labeled-clips",
            "excluded_without_elbow_geometry": excluded,
            "validation": "leave-one-participant-out",
        }
    else:
        parser.error("source must be a .zip or .csv")
    if not len(labels) or len(set(groups)) < 3:
        parser.error("at least three groups with usable data are required")
    summary = features[:, :len(FEATURES)]
    report = {
        **source,
        "sklearn": sklearn.__version__, "numpy": np.__version__,
        "sequences": len(labels), "standard": int(labels.sum()),
        "groups": {group: int(np.sum(groups == group)) for group in sorted(set(groups))},
        "with_elbow_geometry": int(np.isfinite(summary[:, 1]).sum()),
        "features": FEATURES,
    }
    with threadpool_limits(limits=1):
        report["models"] = {
            name: fit_and_evaluate(factory, summary, labels, groups) for name, factory in ESTIMATORS.items()
        }
        args.output.mkdir(parents=True)
        for name in ("logistic", "boosted_trees"):
            model = ESTIMATORS[name]().fit(summary, labels)
            joblib.dump({"feature_names": FEATURES, "estimator": model}, args.output / f"{name}.joblib")
        if args.temporal:
            report["temporal"] = evaluate_temporal(features[:, len(FEATURES):], labels, groups, scores, args.output)
    document = json.dumps(report, indent=2) + "\n"
    (args.output / "metrics.json").write_text(document, encoding="utf-8")
    print(document, end="")


if __name__ == "__main__":
    main()
