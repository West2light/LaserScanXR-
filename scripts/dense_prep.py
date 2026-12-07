# Step 2 of the v3 pipeline: dense_1cm.npz (from extract_dense.py) -> prep.npz in the demo frame, ceiling flag + reveal time.
# Paths are hard-coded for the cloud workspace; adjust before reuse.
import sys, json, os, numpy as np
sys.path.insert(0,'./scripts')
D=np.load('data/dense_1cm.npz')
x,y,z=D['x'].astype(np.float64),D['y'].astype(np.float64),D['z'].astype(np.float64)
rgb=np.stack([D['r'],D['g'],D['b']],1)
scene=json.load(open('./src/scene.json'))
o=scene['offset'];cx,cy,fz=o['sourceCx'],o['sourceCy'],o['sourceFloorZ']
pos=np.stack([x-cx,z-fz,-(y-cy)],1)
n=len(x);print('points',n)
# ceiling flag (same rule as make_data.py)
cell=0.25;ix=np.floor((x-x.min())/cell).astype(np.int64);iy=np.floor((y-y.min())/cell).astype(np.int64)
uk,inv=np.unique(ix*100000+iy,return_inverse=True);cmax=np.full(len(uk),-1e9);np.maximum.at(cmax,inv,z)
cm=cmax[inv];ceil=(cm>0.6)&(z>cm-0.08);print('ceiling frac',round(ceil.mean(),3))
st=np.array([[q['x'],q['z']] for q in scene['stations']]);order=np.array([q['order'] for q in scene['stations']])
N=len(st);R=scene['story']['revealRadius']
near=np.empty(n,np.int64);dist=np.empty(n)
for a in range(0,n,1_000_000):
    p=pos[a:a+1_000_000];d2=(p[:,None,0]-st[None,:,0])**2+(p[:,None,2]-st[None,:,1])**2
    k=d2.argmin(1);near[a:a+len(p)]=k;dist[a:a+len(p)]=np.sqrt(d2[np.arange(len(p)),k])
t=(order[near]+np.minimum(dist/R,1.0))/N
tq=np.minimum((t*127.999).astype(np.int32),127).astype(np.uint8)
cls=(ceil.astype(np.uint8)<<7)|tq
np.savez('prep.npz',pos=pos.astype(np.float32),rgb=rgb,cls=cls)
# voxel stats
for v in (0.01,0.012,0.015,0.02,0.025,0.03):
    for name,m in (('wall/floor/furn',~ceil),('ceiling',ceil)):
        q=np.floor((pos[m]-pos.min(0))/v).astype(np.int64);k=(q[:,0]*4096+q[:,1])*4096+q[:,2]
        print(v,name,len(np.unique(k)))
