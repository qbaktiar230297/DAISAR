# Суставы на снимках упражнений той же моделью, что считает повторы на сайте. python joints.py (нужен mediapipe)
import cv2, json, os, numpy as np, mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision
H=os.path.dirname(os.path.abspath(__file__)); R=os.path.join(H,'../../'); os.makedirs(os.path.join(H,'fin/joints'),exist_ok=True); os.chdir(os.path.join(H,'fin/joints')); P=os.path.join(H,'photos/')
buf=open(R+'public/vendor/mediapipe/models/pose_landmarker_heavy.task','rb').read()
L=vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(base_options=BaseOptions(model_asset_buffer=buf),running_mode=vision.RunningMode.IMAGE,min_pose_detection_confidence=.3))
rd=lambda p: cv2.imdecode(np.fromfile(p,np.uint8),1)
F={'pushup':P+'pushup.jpg','plank':P+'plank.jpg','squat':P+'squat.jpg','pushup_up':P+'pushup_up.jpg','pullup':R+'public/img/arlan-training-editorial.webp'}
J={}
for n,p in F.items():
    x=rd(p); r=L.detect(mp.Image(image_format=mp.ImageFormat.SRGB,data=cv2.cvtColor(x,cv2.COLOR_BGR2RGB)))
    if not r.pose_landmarks: print(n,'не найден'); continue
    q=r.pose_landmarks[0]; J[n]=[[round(a.x,4),round(a.y,4),round(a.visibility,2)] for a in q]
    h,w=x.shape[:2]; y=x.copy()
    for a,b in ((11,12),(11,13),(13,15),(12,14),(14,16),(11,23),(12,24),(23,24),(23,25),(25,27),(24,26),(26,28),(27,31),(28,32),(7,11),(8,12)): cv2.line(y,(int(q[a].x*w),int(q[a].y*h)),(int(q[b].x*w),int(q[b].y*h)),(255,255,255),max(2,w//400),cv2.LINE_AA)
    cv2.imwrite(f'j_{n}.jpg',cv2.resize(y,(720,int(720*h/w)))); print(n,x.shape)
json.dump(J,open('joints.json','w'))
