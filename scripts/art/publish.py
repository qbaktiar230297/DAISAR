# Снимки и рендеры → public/img: картинки разделов, пейзажи, награды, значок в меню и иконки приложения.
# python publish.py
import cv2, glob, os, numpy as np
from PIL import Image, ImageFilter
H=os.path.dirname(os.path.abspath(__file__)).replace(os.sep,'/')+'/'; D=os.path.normpath(H+'../../public/img').replace(os.sep,'/')+'/'
rd=lambda p,f=1: cv2.imdecode(np.fromfile(p,np.uint8),f); tot=0
def save(x,name,q=80):
    global tot; p=D+name; os.makedirs(os.path.dirname(p),exist_ok=True); im=Image.fromarray(cv2.cvtColor(x,cv2.COLOR_BGRA2RGBA if x.shape[2]==4 else cv2.COLOR_BGR2RGB)); im.save(p,'WEBP',quality=q,method=6); tot+=os.path.getsize(p)
def fit(x,w,h,fx=.5,fy=.5):  # cover crop
    H,W=x.shape[:2]; k=max(w/W,h/H); y=cv2.resize(x,(round(W*k),round(H*k)),interpolation=cv2.INTER_AREA if k<1 else cv2.INTER_CUBIC); X=int((y.shape[1]-w)*fx); Y=int((y.shape[0]-h)*fy); return y[Y:Y+h,X:X+w]
for f in glob.glob(H+'fin/objects/*.png'):
    n=os.path.basename(f)[:-4]; save(fit(rd(f),480,640) if n.startswith('cover_') else fit(rd(f),960,720),f'art/{n}.webp',84 if n.startswith('cover_') else 80)
P=H+'photos/'; R={'candidate':P+'candidate.jpg','employee':P+'employee.jpg','leader':P+'leader.jpg','veteran':P+'veteran.jpg'}
em=rd(R['employee']); h,w=em.shape[:2]; f=em[int(h*.12):int(h*.29),int(w*.40):int(w*.61)]; f[:]=cv2.addWeighted(f,.45,cv2.bilateralFilter(cv2.medianBlur(f,9),15,34,15),.55,0)  # softer studio make-up
for n,p in R.items(): save(fit(em if n=='employee' else rd(p),900,1125,.5,.0),f'art/{n}.webp',84)
people=np.hstack([fit(em if n=='employee' else rd(R[n]),240,720,{'candidate':.44,'employee':.52,'leader':.60,'veteran':.52}[n],0) for n in ('employee','candidate','leader','veteran')]); save(people,'art/people.webp',84)
# лицо под проверкой камеры (сетка в photo-poses.js снята с этого кадра) и группа с закрытыми лицами
save(cv2.resize(em[96:846,223:1348],(1200,800),interpolation=cv2.INTER_CUBIC),'art/faceid.webp',84)
hid=people.copy()
for x0,y0,x1,y1 in ((69,88,163,196),(311,91,428,224),(537,66,626,168),(746,85,885,229)):
    a,b=int((x1-x0)*.10),int((y1-y0)*.14); q=hid[y0-b:y1+b,x0-a:x1+a]; q[:]=cv2.resize(cv2.resize(q,(9,11),interpolation=cv2.INTER_AREA),(q.shape[1],q.shape[0]),interpolation=cv2.INTER_NEAREST)
save(hid,'art/blur.webp',84)
for n,p in {'pushup':P+'pushup.jpg','plank':P+'plank.jpg','squat':P+'squat.jpg','pushup_up':P+'pushup_up.jpg'}.items(): save(fit(rd(p),1200,800),f'art/{n}.webp',82)
old=D+'arlan-training-editorial.webp'; x=rd(old); save(x[:, 480:480+int(810*1.5)] if x.shape[1]>=480+1215 else fit(x[:,225:],1200,800,.5,.4),'art/pullup.webp',84)
v=rd(D+'photo-veteran.webp'); save(fit(v[70:700,560:1400],960,720),'art/building.webp',82)
save(fit(rd(P+'steppe.jpg'),2200,1100),'scene/steppe.webp',78); save(rd(D+'arlan-city-editorial.webp'),'scene/city.webp',86)
for n in ('steppe_mask','city_mask'): m=rd(P+n+'.png'); cv2.imencode('.png',m,[cv2.IMWRITE_PNG_COMPRESSION,9])[1].tofile(D+f'scene/{n}.png'); tot+=os.path.getsize(D+f'scene/{n}.png')
def frames(pattern,name,size):
    F=sorted(glob.glob(pattern)); 
    if len(F)<2: return print('кадров мало',name,len(F))
    X=[rd(f,-1) for f in F]; a=np.max([x[...,3] for x in X],0); ys,xs=np.where(a>8); cy,cx=(ys.min()+ys.max())//2,(xs.min()+xs.max())//2; r=int(max(np.ptp(ys),np.ptp(xs))/2*1.03); Y=[]
    for x in X:
        x=cv2.copyMakeBorder(x,r,r,r,r,cv2.BORDER_CONSTANT,value=(0,0,0,0))[cy:cy+2*r,cx:cx+2*r].astype(np.float32); x[...,:3]*=x[...,3:]/255; x=cv2.resize(x,(size,size),interpolation=cv2.INTER_AREA); k=x[...,3:]; x[...,:3]=np.where(k>.5,x[...,:3]*255/np.maximum(k,.5),0); Y.append(x.clip(0,255).astype(np.uint8))
    save(Y[0],f'award/{name}.webp',88); I=[Image.fromarray(cv2.cvtColor(y,cv2.COLOR_BGRA2RGBA)) for y in Y]; p=D+f'award/{name}-turn.webp'; I[0].save(p,'WEBP',save_all=True,append_images=I[1:],duration=80,loop=0,quality=70,method=4); print(name,os.path.getsize(p)//1024,'КБ')
frames(H+'fin/emblem/e*.png','badge',400); frames(H+'fin/awards/medal_*.png','medal',400); frames(H+'fin/awards/trophy_*.png','trophy',400)
# иконки приложения: знак на кобальтовом фоне; вкладка и меню — знак без фона
Image.open(D+'award/badge.webp').convert('RGBA').resize((126,126),Image.LANCZOS).save(D+'brand.webp','WEBP',quality=90)
e=Image.open(H+'fin/emblem/e000.png').convert('RGBA'); e=e.crop(e.getbbox())
def back(s):
    y,x=np.mgrid[0:s,0:s]/(s-1); d=np.clip(np.hypot(x-.5,y-.32)/.86,0,1)[...,None]; a,b,c=[np.array(v,float) for v in ((58,108,172),(31,75,128),(15,40,76))]
    m=np.where(d<.5,a+(b-a)*d*2,b+(c-b)*(d-.5)*2); return Image.fromarray(m.astype('uint8')).convert('RGBA')
def app(s,name):
    k=4 if s<300 else 2; S=s*k; im=back(S); h=int(S*.66); w=int(e.width*h/e.height); q=e.resize((w,h),Image.LANCZOS); x,y=(S-w)//2,(S-h)//2
    sh=Image.new('RGBA',(S,S)); sh.paste((4,12,28,150),(x,y+int(S*.03)),q.getchannel('A')); im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(S*.025))); im.alpha_composite(q,(x,y))
    im.resize((s,s),Image.LANCZOS).convert('RGB').save(D+name,optimize=True)
app(192,'app-192.png'); app(512,'app-512.png')
f=Image.new('RGBA',(256,256)); h=250; w=int(e.width*h/e.height); f.alpha_composite(e.resize((w,h),Image.LANCZOS),((256-w)//2,3)); f.resize((64,64),Image.LANCZOS).save(D+'favicon.png',optimize=True)
print('всего КБ',tot//1024,len(os.listdir(D+'art')))
