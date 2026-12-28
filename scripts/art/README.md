# Фотографии и рисунки DAISAR

Всё в `public/img/art`, `public/img/award`, `public/img/scene`, а также `brand.webp`, `favicon.png`, `app-192.png` и `app-512.png` собирается отсюда.

| Файл | Что внутри |
|---|---|
| `kit.py` | студия для Blender: материалы, формы, свет, три фона |
| `objects.py`, `objects2.py` | предметы разделов: гантели, документы, весы, мишень и другие |
| `objects3.py` | служебные предметы (наручники, фуражка, рация, аптечка, молоток, штатив) и обложки кодексов |
| `emblem.py` | служебный знак из металла и эмали, 24 кадра поворота |
| `awards.py` | медаль и кубок, 24 кадра поворота с прозрачным фоном |
| `photos/` | исходные фотографии ролей, упражнений и степи, маски для движения |
| `masks.py` | маски: где небо, где трава или вода, что ближе к камере |
| `joints.py` | суставы на снимках упражнений; из них составлен `public/js/photo-poses.js` |
| `publish.py` | обрезает, уменьшает и кладёт готовые файлы в `public/img` |

Люди на фотографиях созданы нейросетью: таких сотрудников не существует. Предметы и награды построены в Blender. Снимки «Подтягивания», «Город» и здание взяты из прежних картинок проекта.

Нужны Blender 5.2, Python с пакетами `opencv-python`, `numpy`, `Pillow`, для `joints.py` ещё `mediapipe`. Команды выполняются из этой папки, папка `fin` в git не попадает.

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b -P objects.py -- fin\objects 1200 96
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b -P objects2.py -- fin\objects 1200 96
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b -P objects3.py -- fin\objects 1200 96
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b -P emblem.py -- fin\emblem\e 24 560 96
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b -P awards.py -- fin\awards 520 64 24
```

```powershell
python publish.py
```

Один предмет: добавьте его имя в конец, например `... objects.py -- fin\objects 1200 96 law`.

Новое упражнение с человеком: положите снимок 3:2 в `photos`, добавьте его в `publish.py` и `joints.py`, затем внесите точки в `photo-poses.js` и имя в `EX_ART` (`public/js/ui.js`).
