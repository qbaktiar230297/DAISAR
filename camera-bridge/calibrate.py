"""Калибровка IP-камер для 3D-модели тренера DAISAR (OpenCV, доска ChArUco).

  python calibrate.py --board          создаёт board.png для печати
  python calibrate.py                  снимает доску всеми камерами и сохраняет calibration.json
  python calibrate.py --images ПАПКА   считает по готовым снимкам ПАПКА/<номер>/<камера>.png

Мост go2rtc должен быть запущен. Пароль камер не нужен: кадры отдаёт мост.
"""

import argparse
import concurrent.futures
import json
import re
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

import cv2
import numpy as np

BRIDGE = "http://127.0.0.1:1984/api/frame.mp4?src="
COLUMNS, ROWS = 6, 4          # клеток на доске: крупные видны и за 3–4 метра
MARKER_SHARE = 0.75           # метка занимает 75 % клетки
MIN_CORNERS = 6
MIN_SHOTS = 10                # снимков на камеру
MIN_SHARED = 4                # снимков, где доску видят обе камеры пары
FLOOR = "floor"
ROOT = Path(__file__).resolve().parent


def make_board(square):
    dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    return cv2.aruco.CharucoBoard((COLUMNS, ROWS), square, square * MARKER_SHARE, dictionary)


def stream_names():
    text = (ROOT / "go2rtc.yaml").read_text(encoding="utf-8")
    return re.findall(r"^\s+([\w-]+):\s*(?:onvif|rtsp)://", text, re.M)


def read_image(path):
    return cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_COLOR)  # imread не открывает пути с кириллицей


def grab(name):
    """Один кадр камеры через мост. None, если камера недоступна."""
    try:
        with urllib.request.urlopen(BRIDGE + urllib.parse.quote(name), timeout=12) as response:
            data = response.read()
    except OSError:
        return None
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "frame.mp4"
        path.write_bytes(data)
        video = cv2.VideoCapture(str(path))
        ok, image = video.read()
        video.release()
    return image if ok else None


def find_board(image, board):
    """Номера углов доски и их координаты в кадре."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    corners, ids, _, _ = cv2.aruco.CharucoDetector(board).detectBoard(gray)
    if ids is None or len(ids) < MIN_CORNERS:
        return None
    return {int(i): point for i, point in zip(ids.ravel(), corners.reshape(-1, 2))}


def matrix(rotation, translation):
    result = np.eye(4)
    result[:3, :3] = cv2.Rodrigues(np.asarray(rotation, float))[0] if np.size(rotation) == 3 else rotation
    result[:3, 3] = np.ravel(translation)
    return result


def calibrate(shots, board, sizes):
    """shots: {снимок: {камера: углы}}. Снимок «floor» — доска лежит на полу и задаёт начало координат."""
    grid = np.asarray(board.getChessboardCorners(), np.float32)
    names = sorted(sizes)
    lens = {}
    for name in names:
        views = [seen[name] for seen in shots.values() if name in seen]
        if len(views) < MIN_SHOTS:
            raise ValueError(f"{name}: доска видна на {len(views)} снимках, нужно не меньше {MIN_SHOTS}.")
        world = [grid[list(view)] for view in views]
        image = [np.array(list(view.values()), np.float32) for view in views]
        error, K, dist, _, _ = cv2.calibrateCamera(world, image, sizes[name], None, None, flags=cv2.CALIB_FIX_K3)
        if error > 2:
            raise ValueError(f"{name}: погрешность объектива {error:.1f} пикс. Переснимите: доска должна быть ровной и неподвижной.")
        lens[name] = K, dist.ravel()[:5], error

    links = {}
    for i, first in enumerate(names):
        for second in names[i + 1:]:
            world, a, b = [], [], []
            for seen in shots.values():
                common = sorted(set(seen.get(first, ())) & set(seen.get(second, ())))
                if len(common) >= MIN_CORNERS:
                    world.append(grid[common])
                    a.append(np.array([seen[first][k] for k in common], np.float32))
                    b.append(np.array([seen[second][k] for k in common], np.float32))
            if len(world) < MIN_SHARED:
                continue
            result = cv2.stereoCalibrate(world, a, b, *lens[first][:2], *lens[second][:2], sizes[first], flags=cv2.CALIB_FIX_INTRINSIC)
            links[first, second] = result[0], matrix(result[5], result[6])

    # Самые точные пары связывают все камеры с первой.
    pose = {names[0]: np.eye(4)}
    while len(pose) < len(names):
        ready = [(error, a, b, move) for (a, b), (error, move) in links.items() if (a in pose) != (b in pose)]
        if not ready:
            missing = ", ".join(name for name in names if name not in pose)
            raise ValueError(f"Нет общих снимков доски с другими камерами: {missing}. Держите доску там, где её видят две камеры сразу.")
        _, a, b, move = min(ready, key=lambda item: item[0])
        if a in pose:
            pose[b] = move @ pose[a]
        else:
            pose[a] = np.linalg.inv(move) @ pose[b]

    seen = shots.get(FLOOR, {})
    if not seen:
        raise ValueError("Ни одна камера не увидела доску на полу.")
    name = max(seen, key=lambda key: len(seen[key]))
    K, dist, _ = lens[name]
    _, rotation, translation = cv2.solvePnP(grid[list(seen[name])], np.array(list(seen[name].values()), np.float32), K, dist)
    floor = np.linalg.inv(pose[name]) @ matrix(rotation, translation)  # доска → первая камера
    centre = floor[:3, :3] @ grid.mean(axis=0) + floor[:3, 3]
    up = floor[:3, 2]
    cameras = np.array([np.linalg.inv(pose[key])[:3, 3] for key in names])
    if np.dot(cameras.mean(axis=0) - centre, up) < 0:  # камеры висят над полом
        up = -up
    x = floor[:3, 0]
    world = np.eye(4)  # общие координаты (Y вверх) → первая камера
    world[:3, :3] = np.column_stack([x, up, np.cross(x, up)])
    world[:3, 3] = centre

    result = {}
    for name in names:
        K, dist, error = lens[name]
        final = pose[name] @ world
        width, height = sizes[name]
        result[name] = {"width": width, "height": height, "K": K.tolist(), "dist": dist.tolist(),
                        "R": final[:3, :3].tolist(), "t": final[:3, 3].tolist(), "errorPx": round(float(error), 3)}
    return {"version": 1, "cameras": result, "pairErrorPx": {f"{a} + {b}": round(float(e), 3) for (a, b), (e, _) in links.items()}}


def collect(names, board):
    shots, sizes = {}, {}

    def take(key):
        print("  Снимаю, не двигайте доску…")
        with concurrent.futures.ThreadPoolExecutor() as pool:
            images = dict(zip(names, pool.map(grab, names)))
        seen = {}
        for name, image in images.items():
            if image is None:
                print(f"  {name}: нет кадра")
                continue
            sizes[name] = image.shape[1], image.shape[0]
            view = find_board(image, board)
            print(f"  {name}: " + (f"доска найдена, углов {len(view)}" if view else "доску не видно"))
            if view:
                seen[name] = view
        if seen:
            shots[key] = seen
        return seen

    print("Закрепите камеры: после калибровки их нельзя двигать.\n"
          "Держите доску неподвижно в разных местах, на разной высоте и под разными углами.\n"
          "Каждый раз её должны видеть хотя бы две камеры. Для каждой камеры снимите доску\n"
          "несколько раз вблизи, чтобы она занимала половину кадра: так точнее.")
    while True:
        counts = {name: sum(name in seen for seen in shots.values()) for name in names}
        print("\nСнимков: " + ", ".join(f"{name} {count}/{MIN_SHOTS}" for name, count in counts.items()))
        if input("Enter: снять, «г»: закончить съёмку > ").strip().lower() in ("г", "u"):
            break
        take(len(shots))
    while True:
        input("\nПоложите доску на пол, где будет заниматься спортсмен, и нажмите Enter > ")
        if take(FLOOR):
            return shots, sizes


def load(folder, board):
    shots, sizes = {}, {}
    for shot in sorted(path for path in Path(folder).iterdir() if path.is_dir()):
        for path in shot.glob("*.png"):
            image = read_image(path)
            sizes[path.stem] = image.shape[1], image.shape[0]
            view = find_board(image, board)
            if view:
                shots.setdefault(shot.name, {})[path.stem] = view
    return shots, sizes


def main():
    parser = argparse.ArgumentParser(description="Калибровка камер тренера DAISAR")
    parser.add_argument("--square", type=float, default=60, help="сторона клетки на распечатке, мм (измерьте линейкой)")
    parser.add_argument("--board", action="store_true", help="создать board.png для печати")
    parser.add_argument("--images", help="папка с готовыми снимками")
    parser.add_argument("--out", default=str(ROOT / "calibration.json"))
    args = parser.parse_args()
    board = make_board(args.square / 1000)
    if args.board:
        cell = round(args.square / 25.4 * 300)  # 300 точек на дюйм
        image = board.generateImage((COLUMNS * cell, ROWS * cell), marginSize=0)
        image = cv2.copyMakeBorder(image, cell // 4, cell // 4, cell // 4, cell // 4, cv2.BORDER_CONSTANT, value=255)
        cv2.imencode(".png", image)[1].tofile(str(ROOT / "board.png"))
        print(f"Готово: {ROOT / 'board.png'}. Печатайте в масштабе 100 % (300 dpi) на A3; для A4 добавьте --square 40. Наклейте на ровный картон.")
        return 0
    try:
        shots, sizes = load(args.images, board) if args.images else collect(stream_names(), board)
        result = calibrate(shots, board, sizes)
    except ValueError as error:
        print(f"\nНе получилось. {error}")
        return 1
    Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    for name, camera in result["cameras"].items():
        print(f"{name}: погрешность объектива {camera['errorPx']} пикс.")
    for pair, error in result["pairErrorPx"].items():
        print(f"{pair}: погрешность пары {error} пикс." + ("  Много, лучше переснять." if error > 3 else ""))
    print(f"\nСохранено: {args.out}. В тренере нажмите «Загрузить калибровку» и выберите этот файл.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
