# ONNX-модели DAISAR

Веса загружаются по тому же адресу, что и DAISAR. Дополнительные модели выполняются в браузере с ONNX Runtime Web. Фото и видео остаются на устройстве при обработке. Лицензии моделей и условия использования приведены у поставщиков по ссылкам ниже.

| Файл | Источник | SHA-256 |
| --- | --- | --- |
| `rf-detr-large-2026.onnx` | [Roboflow RF-DETR Large](https://rfdetr.roboflow.com/latest/learn/run/detection/), [ONNX-экспорт, ревизия 94f9197](https://huggingface.co/PierreMarieCurie/rf-detr-onnx/blob/94f9197/rf-detr-large-2026.onnx) | `a6ed7ddbec25bf448f72fe545b32c3c133ad6972fc4c106156b58522ffa83a9a` |
| `rtmw-x.onnx` | [OpenMMLab MMPose](https://github.com/open-mmlab/mmpose/tree/main/projects/rtmpose), [официальный архив ONNX SDK](https://download.openmmlab.com/mmpose/v1/projects/rtmw/onnx_sdk/rtmw-x_simcc-cocktail13_pt-ucoco_270e-384x288-0949e3a9_20230925.zip) | `b2dd00cce207d3c1503e35cc77a82ecd7092dcbdfe4a3c692ec4cdc3cf40c804` |
| `pp-ocrv6-medium-det.onnx` | [PaddlePaddle PP-OCRv6 Medium Det](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_det_onnx) | `eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1` |
| `pp-ocrv6-small-det.onnx` | [PaddlePaddle PP-OCRv6 Small Det](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx) | `d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e` |
| `pp-ocrv5-cyrillic-rec.onnx` | [PaddlePaddle PP-OCRv5 Cyrillic, ревизия 2cef881](https://huggingface.co/PaddlePaddle/cyrillic_PP-OCRv5_mobile_rec_onnx/tree/2cef881). Словарь извлечён из `inference.yml` той же ревизии. | `5371ee1ddaa7983cc62d0818d99e982b6804638c85e4f960d59a574094e172e5` |
| `../face/sface-fp32.onnx` | [OpenCV Zoo SFace](https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface) | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` |
