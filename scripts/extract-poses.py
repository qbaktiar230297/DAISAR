"""Turn videos into the skeletons the trainer sees: the same MediaPipe model file and options as on the site.

    python scripts/extract-poses.py --out poses video1.mp4 video2.mp4 ...

Writes poses/<video name>.json: {"aspect": width/height, "frames": [{"t": ms, "people": n, "lm": [x, y, z, v] * 33, "world": [...],
"others": [{"lm": [...], "world": [...]}]}]}. Used by scripts/evaluate-squats.mjs and scripts/evaluate-exercise.mjs. Needs: pip install mediapipe opencv-python numpy
"""

import argparse
import json
from pathlib import Path

import cv2
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision

MODEL = Path(__file__).resolve().parents[1] / "public/vendor/mediapipe/models/pose_landmarker_full.task"
LONG_SIDE = 640


def flat(points):
    return [round(value, 4) for p in points for value in (p.x, p.y, p.z, min(p.visibility, p.presence))]


def extract(video, model, fps):
    options = vision.PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_buffer=model), running_mode=vision.RunningMode.VIDEO, num_poses=2,
        min_pose_detection_confidence=0.5, min_pose_presence_confidence=0.5, min_tracking_confidence=0.5)
    capture = cv2.VideoCapture(str(video))
    source = capture.get(cv2.CAP_PROP_FPS) or 30
    step, index, aspect, frames = max(1, round(source / fps)), 0, None, []
    with vision.PoseLandmarker.create_from_options(options) as landmarker:
        while capture.grab():
            if index % step == 0:
                found, image = capture.retrieve()
                if not found:
                    break
                height, width = image.shape[:2]
                aspect, scale = width / height, LONG_SIDE / max(width, height)
                if scale < 1:
                    image = cv2.resize(image, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_AREA)
                time = round(index / source * 1000)
                result = landmarker.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(image, cv2.COLOR_BGR2RGB)), time)
                found = [dict(lm=flat(points), world=flat(world)) for points, world in zip(result.pose_landmarks, result.pose_world_landmarks)]
                frames.append(dict(t=time, people=len(found), **(found[0] if found else dict(lm=None, world=None)), **(dict(others=found[1:]) if found[1:] else {})))
            index += 1
    capture.release()
    return dict(aspect=aspect, frames=frames)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("videos", nargs="+", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--fps", type=float, default=15)
    parser.add_argument("--model", type=Path, default=MODEL)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    model = args.model.read_bytes()  # MediaPipe cannot open paths with Cyrillic letters on Windows
    for video in args.videos:
        target = args.out / f"{video.stem}.json"
        if target.exists():
            continue
        poses = extract(video, model, args.fps)
        target.write_text(json.dumps(poses, separators=(",", ":")), encoding="utf-8")
        print(video.name, len(poses["frames"]), "frames, without one clear person:", sum(frame["people"] != 1 for frame in poses["frames"]), flush=True)


if __name__ == "__main__":
    main()
