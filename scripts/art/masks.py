# Маски «живых снимков»: красный — небо, зелёный — трава или вода, синий — близость к камере. python masks.py
import cv2, os, numpy as np
H0=os.path.dirname(os.path.abspath(__file__)); os.chdir(os.path.join(H0,'photos'))
W,H=1024,512
def ridge(pts,w=1800,h=900):
    p=np.array(pts,float); return np.interp(np.arange(W)*w/W,p[:,0],p[:,1])*H/h
x=cv2.imread('steppe.jpg'); s=cv2.resize(x,(W,H),interpolation=cv2.INTER_AREA)
r=ridge([(0,335),(60,350),(140,375),(190,385),(240,355),(290,365),(340,380),(400,385),(500,350),(560,355),(600,340),(660,345),(700,340),(750,325),(800,335),(860,325),(900,340),(940,335),(1000,295),(1060,260),(1110,225),(1180,180),(1230,215),(1290,255),(1360,272),(1440,285),(1490,295),(1530,290),(1590,265),(1665,255),(1740,290),(1800,265)])
g=np.full((H,W),cv2.GC_PR_BGD,np.uint8); yy=np.arange(H)[:,None]
g[yy<r-16]=cv2.GC_FGD; g[yy>r+16]=cv2.GC_BGD; m=(yy>=r-16)&(yy<r); g[m]=cv2.GC_PR_FGD
cv2.grabCut(s,g,None,np.zeros((1,65)),np.zeros((1,65)),4,cv2.GC_INIT_WITH_MASK); sky=np.isin(g,(1,3)).astype(np.float32); sky=cv2.medianBlur((sky*255).astype(np.uint8),5)/255.
dist=cv2.distanceTransform((sky>.5).astype(np.uint8),cv2.DIST_L2,5); soft=np.clip(dist/46,0,1)          # clouds slow down near the ridge
y=np.linspace(0,1,H)[:,None]*np.ones((1,W)); grass=np.clip((y-.605)/.36,0,1)**1.15
near=np.where(sky>.5,.0,np.where(y<.50,.14,.0)); near=np.maximum(near,np.clip((y-.50)/.5,0,1)*.86+.14*(y>=.50)); near=cv2.GaussianBlur(near.astype(np.float32),(0,0),7)
cv2.imencode('.png',np.dstack([near*255,grass*255,(sky*.35+soft*.65)*sky*255]).astype(np.uint8))[1].tofile('steppe_mask.png')

# город: вода и огни на набережной, человек остаётся неподвижным
x=cv2.imdecode(np.fromfile(os.path.join(H0,'../../public/img/arlan-city-editorial.webp'),np.uint8),1); H0,W0=x.shape[:2]; W,H=1024,576; k=W/W0; s=cv2.resize(x,(W,H),interpolation=cv2.INTER_AREA)
P=lambda p: (np.array(p,float)*[k,H/H0]).astype(np.int32)
water=np.zeros((H,W),np.uint8); cv2.fillPoly(water,[P([(0,594),(300,600),(520,604),(720,614),(868,628),(856,716),(735,720),(722,764),(652,810),(0,810)])],255)
g=np.full((H,W),cv2.GC_BGD,np.uint8); cv2.fillPoly(g,[P([(1010,60),(1130,30),(1270,60),(1290,260),(1360,330),(1420,600),(1420,810),(850,810),(850,560),(930,340),(1060,290)])],cv2.GC_PR_FGD); cv2.fillPoly(g,[P([(1070,90),(1200,90),(1220,260),(1330,400),(1370,760),(920,760),(930,560),(990,380),(1090,300)])],cv2.GC_FGD)
cv2.grabCut(s,g,None,np.zeros((1,65)),np.zeros((1,65)),4,cv2.GC_INIT_WITH_MASK); w=np.isin(g,(1,3)).astype(np.float32); w=cv2.GaussianBlur(w,(0,0),3)
wv=cv2.GaussianBlur(water.astype(np.float32)/255,(0,0),4)*(1-w); y=np.linspace(0,1,H)[:,None]*np.ones((1,W)); wv*=np.clip((y-.72)/.22,.18,1)
near=np.maximum(w*.9,np.clip((y-.74)/.26,0,1)*.5+.12); near=cv2.GaussianBlur(near.astype(np.float32),(0,0),5)
cv2.imencode('.png',np.dstack([near*255,wv*255,np.zeros_like(near)]).astype(np.uint8))[1].tofile('city_mask.png')
